/**
 * REGRESSION — giwater.swap.eth-buy points hardening. The block calls the Universal Router's
 * generic `execute(commands, inputs, deadline)`, so a (target, selector) match proves nothing: any
 * program can be sent there, and through JebiRouter.route the router's CallRouted event names only
 * (UniversalRouter, execute). Points must therefore check the program itself:
 *  - direct run and routed run: the calldata (the `data` inside route() when routed) is decoded and
 *    must be this card's program — command INFINITY_SWAP, actions SETTLE/CL_SWAP_EXACT_IN_SINGLE/TAKE,
 *    the card's pool, recipient = the executor;
 *  - batch run (calldata is the wallet's own): the receipt must show the card's pool swapped for the
 *    Universal Router and the card's token sent from the Infinity Vault to the executor.
 */
import { describe, it, expect } from 'vitest';
import {
  decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionData, parseAbi, parseAbiParameters, parseEther, type Hex,
} from 'viem';
import { GIWATER_ETH_POOLS, PARTNER_ADDRESSES, cardIdOf, type QuotedMinimum } from '@jebi/core';
import { verifyExecution, verifyBatchExecution, type ReceiptClient } from '../../src/lib/points';
import { toPostResponse, stageTargets } from '../../src/lib/call-logic';
import { routerLog } from './fixtures';

const CREATOR = '0x1111111111111111111111111111111111111111';
const USER = '0x2222222222222222222222222222222222222222' as const;
const OTHER = '0x5555555555555555555555555555555555555555' as const;
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const UR = PARTNER_ADDRESSES.giwaterUniversalRouter;
const TX = `0x${'ab'.repeat(32)}`;
const CREATED = new Date('2026-12-01T00:00:00Z');
const AFTER = BigInt(Math.floor(CREATED.getTime() / 1000) + 3600);
type Pool = (typeof GIWATER_ETH_POOLS)[number];
const [USDC_POOL, , , BTC_POOL]: readonly Pool[] = GIWATER_ETH_POOLS;
const SHORT = 'gweth001';
const postOpts = (over: Record<string, unknown> = {}) => ({ baseUrl: 'https://j.test', stampSchemaUid: `0x${'1'.repeat(64)}` as const, demoAttestations: {}, now: 1000n, ...over });
const quote = (token: string): QuotedMinimum[] => [{ arg: 'amountOutMinimum', expected: 1000n, minimum: 990n, slippageBps: 100, token: token as Hex, symbol: 'USDC', decimals: 6 }];

const card = (token: string) => ({
  shortId: SHORT, template: 'chain', creator: CREATOR, title: 't', description: 'd', icon: 'https://j.test/card-icon.png',
  params: JSON.stringify({ stages: [{ blockId: 'giwater.swap.eth-buy', params: { token } }] }), createdAt: CREATED,
});
const usdcCard = card(USDC_POOL.token);

type Log = { address: string; topics: string[]; data: string };
const client = (r: { from: string; to: string | null; input?: Hex; value?: bigint; logs?: Log[] }): ReceiptClient => ({
  getTransactionReceipt: async () => ({ status: 'success', from: r.from, to: r.to, blockNumber: 1n, logs: r.logs ?? [] }),
  getTransaction: async () => ({ input: r.input ?? '0x', to: r.to, from: r.from, value: r.value ?? 0n }),
  getBlock: async () => ({ timestamp: AFTER }),
});

// A hand-written Universal Router program, so each part can be changed on its own.
const ZERO = '0x0000000000000000000000000000000000000000';
const UR_ABI = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable']);
const ROUTE_ABI = parseAbi(['function route(address target, bytes data, address creator, bytes32 cardId, uint16 maxFeeBps) payable returns (bytes)']);
function program(o: { pool?: Pool; recipient?: Hex; command?: Hex; actions?: Hex; takeToken?: Hex; deadline?: bigint } = {}): Hex {
  const pool = o.pool ?? USDC_POOL;
  const key = { currency0: ZERO, currency1: pool.token, hooks: pool.hooks, poolManager: PARTNER_ADDRESSES.giwaterClPoolManager, fee: 2011, parameters: pool.parameters } as const;
  const settle = encodeAbiParameters(parseAbiParameters('address, uint256, bool'), [ZERO, 1n << 255n, false]);
  const swap = encodeAbiParameters(parseAbiParameters('((address currency0, address currency1, address hooks, address poolManager, uint24 fee, bytes32 parameters) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)'),
    [{ poolKey: key as never, zeroForOne: true, amountIn: 0n, amountOutMinimum: 990n, hookData: '0x' }]);
  const take = encodeAbiParameters(parseAbiParameters('address, address, uint256'), [o.takeToken ?? pool.token, o.recipient ?? USER, 0n]);
  const input = encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), [o.actions ?? '0x0b060e', [settle, swap, take]]);
  return encodeFunctionData({ abi: UR_ABI, functionName: 'execute', args: [o.command ?? '0x10', [input], o.deadline ?? 2200n] });
}
const routed = (data: Hex) => encodeFunctionData({ abi: ROUTE_ABI, functionName: 'route', args: [UR, data, CREATOR, cardIdOf(SHORT), 100] });
const callRouted = (over: Record<string, unknown> = {}) => routerLog(ROUTER.address, 'CallRouted', {
  sender: USER, target: UR, creator: CREATOR, cardId: cardIdOf(SHORT), selector: '0x3593564c',
  spent: parseEther('0.00099'), fee: parseEther('0.0000099'), creatorCut: 1n, ...over,
}) as Log;

// The receipt logs the swap leaves (shape as observed with eth_simulateV1, see giwater-eth-buy.e2e.ts).
const SWAP_EVENT = parseAbi(['event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee, uint16 protocolFee)']);
const TRANSFER_EVENT = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);
const swapLog = (pool: Pool = USDC_POOL, sender: Hex = UR): Log => ({
  address: PARTNER_ADDRESSES.giwaterClPoolManager,
  topics: encodeEventTopics({ abi: SWAP_EVENT, eventName: 'Swap', args: { id: pool.poolId, sender } }) as string[],
  data: encodeAbiParameters(parseAbiParameters('int128, int128, uint160, uint128, int24, uint24, uint16'), [-990n, 1000n, 1n, 1n, 0, 2011, 0]),
});
const takeLog = (token: string = USDC_POOL.token, to: Hex = USER, value = 1000n, from: Hex = PARTNER_ADDRESSES.giwaterVault): Log => ({
  address: token,
  topics: encodeEventTopics({ abi: TRANSFER_EVENT, eventName: 'Transfer', args: { from, to } }) as string[],
  data: encodeAbiParameters(parseAbiParameters('uint256'), [value]),
});

describe('REGRESSION giwater.swap.eth-buy: build', () => {
  it('POST builds execute on the Universal Router directly, or route() through JebiRouter with the same program', () => {
    const direct = toPostResponse(usdcCard, { amount: '0.001' }, USER, postOpts({ quotes: quote(USDC_POOL.token) }));
    expect(direct.transaction.to).toBe(UR);
    expect(direct.transaction.data).toBe(program()); // now 1000 + 1200 s deadline, quoted minimum 990
    const on = toPostResponse(usdcCard, { amount: '0.001' }, USER, postOpts({ router: ROUTER, quotes: quote(USDC_POOL.token) }));
    expect(on.transaction.to).toBe(ROUTER.address);
    expect(on.transaction.value).toBe(parseEther('0.001').toString());
    expect(on.commission).toMatchObject({ bps: 100, amount: '990099009900991', fee: '9900990099009', total: '1000000000000000', inclusive: true });
    const inner = decodeFunctionData({ abi: ROUTE_ABI, data: on.transaction.data as Hex }).args;
    expect(inner[0]).toBe(UR);
    expect(inner[1]).toBe(program()); // the same program: SETTLE spends what route() forwards
    expect(on.review!.summary).toMatch(/^You receive at least 0\.0009 USDC \(quoted now, less 1% slippage\)\./);
    expect(stageTargets(usdcCard, { router: ROUTER })).toEqual([{ index: 0, chainId: 91342, target: UR.toLowerCase(), routed: true }]);
  });
});

describe('REGRESSION giwater.swap.eth-buy: points (single transaction)', () => {
  const direct = (input: Hex, value = parseEther('0.001'), from: Hex = USER) =>
    verifyExecution({ blink: usdcCard, txHash: TX, router: ROUTER, clientFor: () => client({ from, to: UR, input, value }) });
  const viaRouter = (input: Hex, logs: Log[] = [callRouted()]) =>
    verifyExecution({ blink: usdcCard, txHash: TX, router: ROUTER, clientFor: () => client({ from: USER, to: ROUTER.address, input: routed(input), value: parseEther('0.001'), logs }) });

  it('a direct (unrouted) run of the card\'s program is credited', async () => {
    await expect(direct(program())).resolves.toMatchObject({ routed: false, executor: USER.toLowerCase(), stage: 0, free: false });
    // With no router configured at all, too.
    await expect(verifyExecution({ blink: usdcCard, txHash: TX, clientFor: () => client({ from: USER, to: UR, input: program(), value: 1n }) }))
      .resolves.toMatchObject({ routed: false });
  });
  it('a routed run is credited only when the routed calldata is the card\'s program', async () => {
    await expect(viaRouter(program())).resolves.toMatchObject({ routed: true, executor: USER.toLowerCase(), stage: 0 });
    // The router event alone (target + selector) is not enough.
    await expect(viaRouter(program({ recipient: OTHER }))).rejects.toThrow(/does not match the card/);
    await expect(viaRouter(program({ pool: BTC_POOL }))).rejects.toThrow(/does not match the card/);
    await expect(viaRouter(program({ command: '0x00' }))).rejects.toThrow(/does not match the card/);
    await expect(viaRouter(program(), [callRouted({ cardId: cardIdOf('other001') })])).rejects.toThrow(/no JebiRouter event/);
  });
  it('a wrong recipient is refused', async () => {
    await expect(direct(program({ recipient: OTHER }))).rejects.toThrow(/recipient does not match the card/);
  });
  it('a different pool is refused (another listed pool, or the same token paid from another pool)', async () => {
    await expect(direct(program({ pool: BTC_POOL }))).rejects.toThrow(/does not match the card/);
    await expect(direct(program({ takeToken: BTC_POOL.token }))).rejects.toThrow(/does not match the card/);
  });
  it('a different command or action list is refused', async () => {
    await expect(direct(program({ command: '0x00' }))).rejects.toThrow(/commands does not match the card/);
    await expect(direct(program({ command: '0x1010' }))).rejects.toThrow(/commands does not match the card/);
    await expect(direct(program({ actions: '0x060c0e' }))).rejects.toThrow(/actions does not match the card/);
  });
  it('a run with no ETH, or someone else\'s run, is refused', async () => {
    await expect(direct(program(), 0n)).rejects.toThrow(/must send ETH/);
    await expect(direct(program(), parseEther('0.001'), OTHER)).rejects.toThrow(/recipient does not match the card/);
  });
});

describe('REGRESSION giwater.swap.eth-buy: points (one-confirmation batch)', () => {
  const batch = (logs: Log[], blink = usdcCard, router: typeof ROUTER | null = ROUTER) =>
    verifyBatchExecution({ blink, txHash: TX, stages: [0], ...(router ? { router } : {}), clientFor: () => client({ from: USER, to: USER, logs }) });

  it('routed in a batch: the router event AND the swap for the executor', async () => {
    await expect(batch([callRouted(), swapLog(), takeLog()])).resolves.toMatchObject({ stages: [{ stage: 0, credited: true }] });
    // The router event alone is not enough.
    await expect(batch([callRouted()])).rejects.toThrow(/no claimed stage is evidenced/);
  });
  it('direct in a batch (no router): the card\'s pool swapped and its token sent from the Vault to the executor', async () => {
    await expect(batch([swapLog(), takeLog()], usdcCard, null)).resolves.toMatchObject({ stages: [{ stage: 0, credited: true }] });
  });
  it('refuses a wrong recipient, a different pool, another sender of the swap or a zero amount', async () => {
    await expect(batch([callRouted(), swapLog(), takeLog(USDC_POOL.token, OTHER)])).rejects.toThrow(/no claimed stage/);
    await expect(batch([callRouted(), swapLog(BTC_POOL), takeLog()])).rejects.toThrow(/no claimed stage/);
    await expect(batch([callRouted(), swapLog(), takeLog(BTC_POOL.token)])).rejects.toThrow(/no claimed stage/);
    await expect(batch([callRouted(), swapLog(USDC_POOL, OTHER), takeLog()])).rejects.toThrow(/no claimed stage/);
    await expect(batch([callRouted(), swapLog(), takeLog(USDC_POOL.token, USER, 0n)])).rejects.toThrow(/no claimed stage/);
    await expect(batch([callRouted(), swapLog(), takeLog(USDC_POOL.token, USER, 1000n, OTHER)])).rejects.toThrow(/no claimed stage/);
    // A BTC card is not evidenced by a USDC swap.
    await expect(batch([callRouted(), swapLog(), takeLog()], card(BTC_POOL.token))).rejects.toThrow(/no claimed stage/);
  });
});
