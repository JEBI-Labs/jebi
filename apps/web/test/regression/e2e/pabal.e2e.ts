/**
 * LIVE (read only): the Pabal blocks against GIWA Sepolia. Each step is built exactly the way
 * POST /api/calls does (precheckPost + quotePost + toPostResponse) for a fresh wallet that holds
 * only ETH (balance override), and run with eth_simulateV1:
 *  - pabal.pusd.claim: 10 PUSD minted to the wallet;
 *  - pabal.agent.buy-*: direct, and routed through the live JebiRouter (approve router, then
 *    routeToken), as the chain call claim → buy: the wallet receives at least the quoted minimum
 *    of the agent token, nothing stays on the router (agent token or PUSD);
 *  - pabalrace.horse.enter → pabalrace.horse.spur: the horse exists with the card's coat and one spur;
 *    spur without a horse reverts (NoHorse);
 *  - the points verifier credits every simulated run (single and batch) from its real calldata and
 *    logs, and refuses it for a card over another agent.
 * Routed runs override JebiRouter.allowedCall[CurveMarketV5][buy] (mapping at storage slot 3) until
 * the admin runs `configure`. Nothing is signed or sent.
 *
 *   cd apps/web && npx vitest run -c test/regression/e2e/vitest.e2e.config.mts test/regression/e2e/pabal.e2e.ts
 */
import { describe, it, expect } from 'vitest';
import {
  concat, createPublicClient, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, http, keccak256, pad, parseAbi, parseAbiParameters,
  parseEther, toHex, type Hex,
} from 'viem';
import { PABAL_AGENTS, PARTNER_ADDRESSES } from '@jebi/core';
import { precheckPost, quotePost, toPostResponse, type BlinkRow } from '@/lib/call-logic';
import { verifyExecution, verifyBatchExecution, type ReceiptClient } from '@/lib/points';

const RPC = 'https://sepolia-rpc.giwa.io/';
const client = createPublicClient({ transport: http(RPC) });
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const MARKET = PARTNER_ADDRESSES.pabalCurveMarket;
const PUSD = PARTNER_ADDRESSES.pabalPusd;
const RACE = PARTNER_ADDRESSES.pabalRace;
const BUY = '0x40993b26' as const;
const CREATOR = '0x33bE20bAb24296974b1632d4DFFA9F8d7435dC30';
const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)']);
const HORSE = parseAbi(['function horseOf(address owner) view returns (bool exists, string name, uint8 coat, uint64 enteredAt, uint64 spurs, uint64 round, uint64 spursThisRound, uint64 endsAt)']);
const ROUTER_READ = parseAbi(['function allowedCall(address,bytes4) view returns (bool)', 'function watchToken(address) view returns (address)']);

/** A fresh wallet per run, so the faucet cooldown and the one-horse rule never bite. */
const fresh = (): Hex => `0x5eaf${Date.now().toString(16).padStart(16, '0')}${Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, '0')}${'0'.repeat(12)}`.slice(0, 42) as Hex;

/** JebiRouter.allowedCall[target][selector] storage slot: mapping(address => mapping(bytes4 => bool)) at slot 3. */
const allowedSlot = (target: Hex, selector: Hex) => keccak256(concat([
  pad(selector, { dir: 'right', size: 32 }),
  keccak256(encodeAbiParameters(parseAbiParameters('address, uint256'), [target, 3n])),
]));

type Call = { from: Hex; to: Hex; data: Hex; value?: Hex };
type SimLog = { address: string; topics: string[]; data: string };
type SimResult = Array<{ calls: Array<{ status: Hex; error?: { message?: string }; returnData: Hex; logs?: SimLog[] }> }>;

async function simulate(runner: Hex, calls: Call[], routerOverride: boolean) {
  const overrides: Record<string, unknown> = { [runner]: { balance: toHex(parseEther('1')) } };
  if (routerOverride) overrides[ROUTER.address] = { stateDiff: { [allowedSlot(MARKET, BUY)]: pad('0x1', { size: 32 }) } };
  const res = await client.request({
    method: 'eth_simulateV1' as never,
    params: [{ blockStateCalls: [{ stateOverrides: overrides, calls }], validation: false }, 'latest'] as never,
  }) as SimResult;
  return res[0].calls.map((c) => ({ ok: c.status === '0x1', error: c.error?.message, ret: c.returnData, logs: c.logs ?? [] }));
}

const card = (stages: Array<{ blockId: string; params?: Record<string, string> }>, shortId: string): BlinkRow & { createdAt: Date } => ({
  shortId, creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png', template: 'chain',
  params: JSON.stringify({ stages: stages.map((s) => ({ params: {}, ...s })) }), createdAt: new Date(0),
});
const opts = (now: bigint, routed: boolean) => ({ baseUrl: 'https://jebi.app', stampSchemaUid: `0x${'1'.repeat(64)}` as `0x${string}`, now, ...(routed ? { router: ROUTER } : {}) });
const nowS = () => BigInt(Math.floor(Date.now() / 1000));

/** Builds one stage like POST /api/calls; returns the calls to send (approvals first). */
async function post(blink: BlinkRow, query: Record<string, string>, runner: Hex, routed: boolean) {
  await precheckPost(blink, query, runner, client as never);
  const now = nowS();
  const quotes = await quotePost(blink, query, runner, client, opts(now, routed));
  const res = toPostResponse(blink, query, runner, { ...opts(now, routed), quotes });
  const sends: Call[] = [...(res.approvals ?? []), res.transaction].map((t) => ({ from: runner, to: t.to as Hex, data: t.data as Hex, value: toHex(BigInt(t.value)) }));
  return { res, quotes, sends };
}

const receiptOf = (runner: Hex, sent: Call, logs: SimLog[], batch = false): ReceiptClient => ({
  getTransactionReceipt: async () => ({ status: 'success', from: runner, to: batch ? runner : sent.to, blockHash: `0x${'b1'.repeat(32)}`, logs }),
  getTransaction: async () => ({ input: sent.data, to: sent.to, from: runner, value: BigInt(sent.value ?? '0x0') }),
  getBlock: async () => ({ timestamp: nowS() }),
});
const balanceOf = (runner: Hex, token: Hex, who: Hex): Call => ({ from: runner, to: token, data: encodeFunctionData({ abi: ERC20, functionName: 'balanceOf', args: [who] }) });

describe('Pabal blocks on GIWA Sepolia (eth_simulateV1)', () => {
  it('the live router: allowedCall(market, buy) and watchToken(market) before configure', async () => {
    const allowed = await client.readContract({ address: ROUTER.address, abi: ROUTER_READ, functionName: 'allowedCall', args: [MARKET, BUY] });
    const watch = await client.readContract({ address: ROUTER.address, abi: ROUTER_READ, functionName: 'watchToken', args: [MARKET] });
    console.log(`JebiRouter.allowedCall(CurveMarketV5, buy) = ${allowed}; watchToken(CurveMarketV5) = ${watch}`);
    // The override writes slot 3; prove the slot is the mapping on a pair the router allows.
    const earn = await client.getStorageAt({ address: ROUTER.address, slot: allowedSlot(PARTNER_ADDRESSES.giwaterEarnUsd, '0x6e553f65') });
    expect(BigInt(earn ?? '0x0')).toBe(1n);
  });

  it('pabal.pusd.claim: 10 PUSD to a fresh wallet; points credit it (single and batch)', async () => {
    const runner = fresh();
    const blink = card([{ blockId: 'pabal.pusd.claim' }], 'pbclaim1');
    const { sends } = await post(blink, {}, runner, true);
    expect(sends).toHaveLength(1);
    expect(sends[0].to).toBe(PUSD); // never routed
    const out = await simulate(runner, [...sends, balanceOf(runner, PUSD, runner)], false);
    expect(out[0].ok, out[0].error).toBe(true);
    expect(BigInt(out[1].ret)).toBe(parseEther('10'));
    const base = { blink, txHash: `0x${'cd'.repeat(32)}`, router: ROUTER };
    await expect(verifyExecution({ ...base, clientFor: () => receiptOf(runner, sends[0], out[0].logs) })).resolves.toMatchObject({ routed: false, free: true });
    await expect(verifyBatchExecution({ ...base, stages: [0], clientFor: () => receiptOf(runner, sends[0], out[0].logs, true) })).resolves.toMatchObject({ stages: [{ stage: 0, credited: true }] });
  });

  for (const agent of PABAL_AGENTS) {
    for (const routed of [true, false]) {
      it(`chain call pabal.pusd.claim → pabal.agent.buy-${agent.slug}, ${routed ? 'routed (routeToken)' : 'direct'}: the quoted minimum fills, nothing stays on the router, points credit it`, async () => {
        const runner = fresh();
        const shortId = `pb${agent.slug}${routed ? 'r' : 'd'}`.padEnd(8, '0');
        const blink = card([{ blockId: 'pabal.pusd.claim' }, { blockId: `pabal.agent.buy-${agent.slug}` }], shortId);
        const claim = await post(blink, { stage: '0' }, runner, routed);
        const buy = await post(blink, { stage: '1', amount: '5' }, runner, routed);
        console.log(`${agent.symbol} ${routed ? 'routed' : 'direct'}: ${buy.res.message}`);
        expect(buy.quotes?.[0]).toMatchObject({ token: agent.token, symbol: agent.symbol, decimals: 18 });
        expect(buy.res.transaction.to).toBe(routed ? ROUTER.address : MARKET);
        expect(buy.sends).toHaveLength(routed ? 2 : 1); // routed: approve router, then routeToken
        const out = await simulate(runner, [
          ...claim.sends, ...buy.sends,
          balanceOf(runner, agent.token, runner), balanceOf(runner, agent.token, ROUTER.address), balanceOf(runner, PUSD, ROUTER.address), balanceOf(runner, PUSD, runner),
        ], routed);
        const n = claim.sends.length + buy.sends.length;
        for (let i = 0; i < n; i++) expect(out[i].ok, out[i].error).toBe(true);
        const [got, routerTok, routerPusd, left] = out.slice(n).map((o) => BigInt(o.ret));
        console.log(`  received ${got} ${agent.symbol} (minimum ${buy.quotes![0].minimum}, quoted ${buy.quotes![0].expected}); PUSD left ${left}; router ${routerTok} ${agent.symbol} / ${routerPusd} PUSD`);
        expect(got).toBeGreaterThanOrEqual(buy.quotes![0].minimum);
        expect(left).toBe(parseEther('5')); // 10 claimed, the typed 5 spent (commission included)
        const routerBefore = await client.readContract({ address: PUSD, abi: ERC20, functionName: 'balanceOf', args: [ROUTER.address] });
        expect(routerTok).toBe(await client.readContract({ address: agent.token, abi: ERC20, functionName: 'balanceOf', args: [ROUTER.address] }));
        // Routed, the commission stays with the router's fee accounting (in PUSD); nothing else does.
        if (!routed) expect(routerPusd).toBe(routerBefore);

        // Points: the buy step, single and as a batch of the whole chain call.
        const sent = buy.sends[buy.sends.length - 1];
        const buyLogs = out[n - 1].logs;
        const base = { blink, txHash: `0x${'cd'.repeat(32)}`, ...(routed ? { router: ROUTER } : {}) };
        await expect(verifyExecution({ ...base, clientFor: () => receiptOf(runner, sent, buyLogs) })).resolves.toMatchObject({ routed, stage: 1, executor: runner.toLowerCase() });
        const allLogs = out.slice(0, n).flatMap((o) => o.logs);
        await expect(verifyBatchExecution({ ...base, stages: [0, 1], clientFor: () => receiptOf(runner, sent, allLogs, true) }))
          .resolves.toMatchObject({ stages: [{ stage: 0, credited: true }, { stage: 1, credited: true }] });
        // A card over another agent does not get this run.
        const other = PABAL_AGENTS.find((a) => a.slug !== agent.slug)!;
        const otherCard = card([{ blockId: 'pabal.pusd.claim' }, { blockId: `pabal.agent.buy-${other.slug}` }], shortId);
        await expect(verifyExecution({ ...base, blink: otherCard, stage: 1, clientFor: () => receiptOf(runner, sent, buyLogs) })).rejects.toThrow();
        const batchOther = await verifyBatchExecution({ ...base, blink: otherCard, stages: [0, 1], clientFor: () => receiptOf(runner, sent, allLogs, true) });
        expect(batchOther.stages[1]).toMatchObject({ credited: false });
      });
    }
  }

  it('pabalrace.horse.enter → pabalrace.horse.spur: the horse has the card\'s coat and one spur; spur alone reverts; points credit both', async () => {
    const runner = fresh();
    const blink = card([{ blockId: 'pabalrace.horse.enter', params: { coat: '2' } }, { blockId: 'pabalrace.horse.spur' }], 'pbrace01');
    const enter = await post(blink, { stage: '0', name: '파발마의질주' }, runner, true); // 18 bytes
    const spur = await post(blink, { stage: '1' }, runner, true);
    expect([enter.sends[0].to, spur.sends[0].to]).toEqual([RACE, RACE]); // never routed
    await expect(post(blink, { stage: '0', name: '파발마의질주다' }, runner, true)).rejects.toThrow(/21 bytes/);
    const out = await simulate(runner, [...enter.sends, ...spur.sends, { from: runner, to: RACE, data: encodeFunctionData({ abi: HORSE, functionName: 'horseOf', args: [runner] }) }], false);
    expect(out[0].ok, out[0].error).toBe(true);
    expect(out[1].ok, out[1].error).toBe(true);
    const horse = decodeFunctionResult({ abi: HORSE, functionName: 'horseOf', data: out[2].ret });
    expect([horse[0], horse[1], horse[2], horse[4]]).toEqual([true, '파발마의질주', 2, 1n]);
    const alone = await simulate(fresh(), [{ ...spur.sends[0], from: fresh() }], false);
    expect(alone[0].ok).toBe(false);
    console.log(`spur without a horse: ${alone[0].error}`);
    const base = { blink, txHash: `0x${'cd'.repeat(32)}`, router: ROUTER };
    await expect(verifyExecution({ ...base, clientFor: () => receiptOf(runner, enter.sends[0], out[0].logs) })).resolves.toMatchObject({ stage: 0, free: true });
    await expect(verifyExecution({ ...base, clientFor: () => receiptOf(runner, spur.sends[0], out[1].logs) })).resolves.toMatchObject({ stage: 1, free: true });
    await expect(verifyBatchExecution({ ...base, stages: [0, 1], clientFor: () => receiptOf(runner, spur.sends[0], [...out[0].logs, ...out[1].logs], true) }))
      .resolves.toMatchObject({ stages: [{ stage: 0, credited: true }, { stage: 1, credited: true }] });
    // Another coat on the card: the Entered event does not match it.
    const coat1 = card([{ blockId: 'pabalrace.horse.enter', params: { coat: '1' } }, { blockId: 'pabalrace.horse.spur' }], 'pbrace01');
    await expect(verifyExecution({ ...base, blink: coat1, stage: 0, clientFor: () => receiptOf(runner, enter.sends[0], out[0].logs) })).rejects.toThrow(/coat/);
  });
});
