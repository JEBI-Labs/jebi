import { describe, it, expect } from 'vitest';
import {
  decodeFunctionData, encodeAbiParameters, encodeFunctionData, encodeFunctionResult, keccak256, parseAbi, parseAbiParameters,
  parseEther, type Hex,
} from 'viem';
import {
  blockCreatorParams, blockQuoteCalls, blockUserParams, buildBlockTx, hasEncodedArgs, quoteBlock, quotedArgs,
  validateBlockDef, BlockError, QuoteError, type ArgSpec, type BlockDef, type QuoteClient,
} from '../src/blocks';
import { blockRegistry } from '../src/registry';
import {
  GIWATER_ETH_POOLS, INFINITY_CONTRACT_BALANCE, KNOWN_TOKEN_DECIMALS, KNOWN_TOKEN_SYMBOLS, PARTNER_ADDRESSES, SEED_BLOCKS,
} from '../src/blocks.seed';
import { blockSpecHash } from '../src/onchain';
import { isRouted, routeTx, routerCallsFor } from '../src/router';

const ACCOUNT = '0x1234500000000000000000000000000000c0ffee';
const CREATOR = '0x000000000000000000000000000000000000beef';
const ZERO = '0x0000000000000000000000000000000000000000';
const PM = '0x1b24bde0c2b7fd77450a48c4f4b5db0ea4ad6bdc';
const UR = '0xe958049fee2a61f1e96243239c4d76f91b9b19b5';
const QUOTER = '0xf93cefbd66ab53de1c02fbec3b7a7b7a85743c0b';
const USDC = '0xc7aa29e2fcb71c6396650f8cc76dda20714a5814';
const BTC = '0x1f6e6ffb0fc879cec28830531c6ec710f6110a7e';
const NOW = 1_764_800_000n;
const block = () => blockRegistry.get('giwater.swap.eth-buy')!;
const ctx = (token: string, amount: string, quotes?: Record<string, bigint>) =>
  ({ creatorParams: { token }, userParams: { amount }, account: ACCOUNT, creator: CREATOR, now: NOW, ...(quotes ? { quotes } : {}) });

// ---------------------------------------------------------------------------------------------
// The research scripts' hand-built calldata (scratchpad giwater/scripts/sim.cjs, `buildUR2`), copied
// as is apart from the fixed deadline: SETTLE(native, CONTRACT_BALANCE, false),
// CL_SWAP_EXACT_IN_SINGLE(amountIn 0), TAKE(token, recipient, 0). It was proven by eth_simulateV1.
// ---------------------------------------------------------------------------------------------
const urAbi = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable']);
const quoterAbi = parseAbi(['function quoteExactInputSingle(((address currency0, address currency1, address hooks, address poolManager, uint24 fee, bytes32 parameters) poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)']);
function researchPoolKey(token: string) {
  const p = GIWATER_ETH_POOLS.find((x) => x.token.toLowerCase() === token)!;
  return { currency0: ZERO, currency1: token, hooks: p.hooks.toLowerCase(), poolManager: PM, fee: 2011, parameters: p.parameters } as const;
}
function buildUR2(poolKey: ReturnType<typeof researchPoolKey>, minOut: bigint, recipient: string, deadline: bigint): Hex {
  const CB = 1n << 255n;
  const p0 = encodeAbiParameters(parseAbiParameters('address, uint256, bool'), [ZERO, CB, false]);
  const p1 = encodeAbiParameters(parseAbiParameters('((address currency0, address currency1, address hooks, address poolManager, uint24 fee, bytes32 parameters) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)'), [{ poolKey: poolKey as never, zeroForOne: true, amountIn: 0n, amountOutMinimum: minOut, hookData: '0x' }]);
  const p2 = encodeAbiParameters(parseAbiParameters('address, address, uint256'), [poolKey.currency1 as Hex, recipient as Hex, 0n]);
  const input = encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), ['0x0b060e', [p0, p1, p2]]);
  return encodeFunctionData({ abi: urAbi, functionName: 'execute', args: ['0x10', [input], deadline] });
}

describe('giwater.swap.eth-buy: definition', () => {
  it('validates, buys from a closed list of four ETH pools and takes only the ETH amount from the runner', () => {
    const b = block();
    expect(() => validateBlockDef(b)).not.toThrow();
    expect(b.routable).toBe(true);
    expect(b.target).toBe(PARTNER_ADDRESSES.giwaterUniversalRouter);
    expect(hasEncodedArgs(b)).toBe(true);
    const [token] = blockCreatorParams(b);
    expect(blockCreatorParams(b)).toHaveLength(1);
    expect(token).toMatchObject({ name: 'token', kind: 'address', required: true });
    expect(token.options!.map((o) => o.label)).toEqual(['USDC', 'tAMM', 'AAPL', 'BTC']);
    expect(blockUserParams(b).map((f) => [f.name, f.kind, f.decimals])).toEqual([['amount', 'amount', 18]]);
    expect(quotedArgs(b).map((q) => q.arg)).toEqual(['amountOutMinimum']);
    expect(INFINITY_CONTRACT_BALANCE).toBe((1n << 255n).toString());
    for (const p of GIWATER_ETH_POOLS) {
      expect(KNOWN_TOKEN_SYMBOLS[p.token.toLowerCase()]).toBe(p.symbol);
      expect(KNOWN_TOKEN_DECIMALS[p.token.toLowerCase()]).toBe(p.decimals);
      // The poolId each pool key hashes to (read back from the CLPoolManager at listing).
      const key = researchPoolKey(p.token.toLowerCase());
      expect(keccak256(encodeAbiParameters(parseAbiParameters('(address,address,address,address,uint24,bytes32)'), [[key.currency0, key.currency1 as Hex, key.hooks as Hex, key.poolManager, key.fee, key.parameters]]))).toBe(p.poolId);
    }
  });

  it('the router allowlist gains exactly (UniversalRouter, execute)', () => {
    const calls = routerCallsFor([block()]);
    expect(calls).toEqual([{ target: PARTNER_ADDRESSES.giwaterUniversalRouter, selector: '0x3593564c', blocks: ['giwater.swap.eth-buy'] }]);
  });
});

describe('giwater.swap.eth-buy: encoding', () => {
  it('builds the research calldata byte for byte (ETH/USDC, hookless)', () => {
    const minOut = 11_632_365n;
    const tx = buildBlockTx(block(), ctx(USDC, '0.001', { amountOutMinimum: minOut }));
    expect(tx.to).toBe(PARTNER_ADDRESSES.giwaterUniversalRouter);
    expect(tx.value).toBe(parseEther('0.001').toString());
    expect(tx.data).toBe(buildUR2(researchPoolKey(USDC), minOut, ACCOUNT, NOW + 1200n));
    // Pinned, so a change in the encoder (not only in the reference) shows up here too.
    expect(keccak256(tx.data)).toBe(GOLDEN_USDC_HASH);
  });

  it('builds the ETH/BTC pool with its hook and hook bitmap', () => {
    const tx = buildBlockTx(block(), ctx(BTC, '0.002', { amountOutMinimum: 5n }));
    expect(tx.data).toBe(buildUR2(researchPoolKey(BTC), 5n, ACCOUNT, NOW + 1200n));
  });

  it('accepts the pick lowercase or checksummed and refuses a token outside the list', () => {
    expect(buildBlockTx(block(), ctx(PARTNER_ADDRESSES.giwaterMockUsdc, '0.001', { amountOutMinimum: 1n })).data)
      .toBe(buildUR2(researchPoolKey(USDC), 1n, ACCOUNT, NOW + 1200n));
    expect(() => buildBlockTx(block(), ctx('0x3333333333333333333333333333333333333333', '0.001', { amountOutMinimum: 1n }))).toThrow('not one of the allowed values');
  });

  it('never builds without a quoted minimum', () => {
    expect(() => buildBlockTx(block(), ctx(USDC, '0.001'))).toThrow(QuoteError);
    expect(() => buildBlockTx(block(), ctx(USDC, '0.001', { amountOutMinimum: 0n }))).toThrow(QuoteError);
  });

  it('routed: JebiRouter.route forwards the amount and carries the same program', () => {
    const tx = buildBlockTx(block(), ctx(USDC, '0.0099', { amountOutMinimum: 7n }));
    const router = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
    expect(isRouted(block(), router)).toBe(true);
    const r = routeTx(tx, { router, creator: CREATOR, cardId: keccak256('0x01') });
    expect(r.amount).toBe(parseEther('0.0099'));
    expect(r.transaction.value).toBe((parseEther('0.0099') + parseEther('0.000099')).toString());
    const d = decodeFunctionData({ abi: parseAbi(['function route(address target, bytes data, address creator, bytes32 cardId, uint16 maxFeeBps) payable returns (bytes)']), data: r.transaction.data });
    expect(d.args[0]).toBe(PARTNER_ADDRESSES.giwaterUniversalRouter);
    expect(d.args[1]).toBe(tx.data);
  });
});

describe('giwater.swap.eth-buy: quoting', () => {
  const fake = (amountOut: bigint): QuoteClient & { calls: Array<{ to: string; data: Hex }> } => {
    const calls: Array<{ to: string; data: Hex }> = [];
    return {
      calls,
      async call({ to, data }) {
        calls.push({ to, data });
        if (to.toLowerCase() === QUOTER) return { data: encodeFunctionResult({ abi: quoterAbi, functionName: 'quoteExactInputSingle', result: [amountOut, 90_000n] }) };
        const erc = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
        return { data: decodeFunctionData({ abi: erc, data }).functionName === 'symbol'
          ? encodeFunctionResult({ abi: erc, functionName: 'symbol', result: 'USDC' })
          : encodeFunctionResult({ abi: erc, functionName: 'decimals', result: 6 }) };
      },
    };
  };

  it('eth_calls the CLQuoter (not the target) with the pool and the exact amount the router receives', async () => {
    const [q] = blockQuoteCalls(block(), ctx(USDC, '0.00099'));
    expect(q.call.to).toBe(PARTNER_ADDRESSES.giwaterClQuoter);
    expect(q.call.data).toBe(encodeFunctionData({
      abi: quoterAbi, functionName: 'quoteExactInputSingle',
      args: [{ poolKey: researchPoolKey(USDC) as never, zeroForOne: true, exactAmount: parseEther('0.00099'), hookData: '0x' }],
    }));
    expect(q.outToken).toBe(USDC);
  });

  it('applies the same 1% slippage as the Ammora swap, rounded down', async () => {
    const client = fake(11_749_864n);
    const [m] = await quoteBlock(client, block(), ctx(USDC, '0.001'));
    expect(m).toMatchObject({ arg: 'amountOutMinimum', expected: 11_749_864n, minimum: 11_632_365n, slippageBps: 100, symbol: 'USDC', decimals: 6 });
    expect(client.calls[0].to).toBe(PARTNER_ADDRESSES.giwaterClQuoter);
  });

  it('a zero quote or a failed call stops the build', async () => {
    await expect(quoteBlock(fake(0n), block(), ctx(USDC, '0.001'))).rejects.toThrow(QuoteError);
    const failing: QuoteClient = { call: async () => { throw new Error('execution reverted'); } };
    await expect(quoteBlock(failing, block(), ctx(USDC, '0.001'))).rejects.toThrow(QuoteError);
  });
});

describe('encoded / choice args and quoter validation (no global loosening)', () => {
  const clone = (): BlockDef => structuredClone(block());
  const swapTuple = (b: BlockDef) => {
    const inputs = b.args[1] as Extract<ArgSpec, { source: 'array' }>;
    const outer = inputs.items[0] as Extract<ArgSpec, { source: 'encoded' }>;
    const params = outer.args[1] as Extract<ArgSpec, { source: 'array' }>;
    const swap = params.items[1] as Extract<ArgSpec, { source: 'encoded' }>;
    return swap.args[0] as Extract<ArgSpec, { source: 'tuple' }>;
  };
  const quoted = (b: BlockDef) => swapTuple(b).components[3] as Extract<ArgSpec, { source: 'quoted' }>;

  it('a quoted arg still may not hide in a plain tuple or array (outside an encoded arg)', () => {
    const bad: BlockDef = {
      ...clone(), id: 'x.nested', abi: 'function f((uint256 a, uint256 b) p) payable',
      args: [{ source: 'tuple', components: [{ source: 'fixed', value: '1' }, { ...quoted(block()), name: 'b' }] }],
    };
    expect(() => validateBlockDef(bad)).toThrow('top-level arg of the call or inside an encoded arg');
  });
  it('a quote\'s own args never hold a quoted arg, not even inside an encoded arg', () => {
    const b = clone();
    const q = quoted(b).quote;
    const inner = structuredClone(q);
    q.abi = 'function quoteBytes(bytes data) view returns (uint256 amountOut)';
    q.to = undefined; q.simulated = undefined;
    q.args = [{ source: 'encoded', types: 'uint256 x', args: [{ source: 'quoted', name: 'inner', quote: inner }] }];
    expect(() => validateBlockDef(b)).toThrow("a quote's args cannot hold a quoted arg");
  });
  it('a quoted arg inside an encoded arg needs a name', () => {
    const b = clone();
    delete (quoted(b) as { name?: string }).name;
    expect(() => validateBlockDef(b)).toThrow('needs a name');
  });
  it('a nonpayable quote function needs simulated: true on a fixed quote.to; payable never', () => {
    const b1 = clone(); delete quoted(b1).quote.simulated;
    expect(() => validateBlockDef(b1)).toThrow('must be view');
    const b2 = clone(); delete quoted(b2).quote.to;
    expect(() => validateBlockDef(b2)).toThrow('must be view');
    const b3 = clone(); quoted(b3).quote.abi = quoted(b3).quote.abi.replace(') returns', ') payable returns');
    expect(() => validateBlockDef(b3)).toThrow('must be view');
  });
  it('a choice must cover exactly the options of a static closed-list param of the call', () => {
    const b1 = clone();
    const hooks = (swapTuple(b1).components[0] as Extract<ArgSpec, { source: 'tuple' }>).components[2] as Extract<ArgSpec, { source: 'choice' }>;
    delete hooks.values[Object.keys(hooks.values)[0]];
    expect(() => validateBlockDef(b1)).toThrow('exactly one value per option');
    const b2 = clone();
    const hooks2 = (swapTuple(b2).components[0] as Extract<ArgSpec, { source: 'tuple' }>).components[2] as Extract<ArgSpec, { source: 'choice' }>;
    hooks2.param = 'amount';
    expect(() => validateBlockDef(b2)).toThrow('static closed list');
    const b3 = clone();
    const hooks3 = (swapTuple(b3).components[0] as Extract<ArgSpec, { source: 'tuple' }>).components[2] as Extract<ArgSpec, { source: 'choice' }>;
    hooks3.values[Object.keys(hooks3.values)[0]] = 'not an address';
    expect(() => validateBlockDef(b3)).toThrow(BlockError);
  });
  it('an encoded arg must feed bytes and its types must parse', () => {
    const b1 = clone(); b1.abi = 'function execute(bytes commands, bytes32[] inputs, uint256 deadline) payable';
    expect(() => validateBlockDef(b1)).toThrow('encoded needs a bytes arg');
    const b2 = clone(); ((b2.args[1] as Extract<ArgSpec, { source: 'array' }>).items[0] as Extract<ArgSpec, { source: 'encoded' }>).types = 'bytes actions,';
    expect(() => validateBlockDef(b2)).toThrow(BlockError);
  });
});

describe('spec hashes of the blocks that were already registered do not change', () => {
  it('matches the hashes registered before encoded/choice args existed', () => {
    const now = Object.fromEntries(SEED_BLOCKS.filter((b) => b.id in REGISTERED_SPEC_HASHES).map((b) => [b.id, blockSpecHash(b)]));
    expect(now).toEqual(REGISTERED_SPEC_HASHES);
  });
});

const GOLDEN_USDC_HASH = '0xe3157e6b74cc242a4ff9817d8f937fb9ca9d65f0f244535ae0b7d6802079d594';

/** blockSpecHash of every seed block on origin/main before this block was added (2026-12-03). */
const REGISTERED_SPEC_HASHES: Record<string, string> = {
  'jebi.eth.transfer': '0x87bbcfb9d2107a7711e3cba315c31343482b6c5ab6843402f6f0d061b66a75f1',
  'jebi.nft.mint': '0x9d00679e0a4014dc18af565f5cec751ae02669ec4e0e3d5fb1febaadab0873c3',
  'jebi.eas.stamp': '0x7fa595bf7eff848740de0d193d877ed695249550f957428d9dcc3d6b84bf2fff',
  'jebi.names.claim': '0xd78914f9eff2b0964fa29ef4d0436c818ed809b8ef7f0d2f14046fd179df4d67',
  'giwa.bridge.deposit-eth': '0xaf81fd871c26114114255ff3266ff70237f3857bd28ed8c68eb0e7d90a98799e',
  'giwa.weth.wrap': '0x2aa3ee5544d73c8dd0326ff11230db4498a03af25d5677490a23b8c306cc0617',
  'giwa.dojang.verify': '0xee93b151f8edc006c56a0b30a4f95cd0f7b302521208587750f66fa5886a880a',
  'giwa.upname.register': '0x4e7c52541a2daa4e4c1a4059ba523691cd58225e7eb749606a03ee969a91e45f',
  'giwa.faucet.test-token': '0xcdc94f31b9b618afab9770d7177fe0feb39e6c40b311a2053afa3c3f271ef244',
  'ammora.curve.buy': '0xe55244a64b8bd44a1e150970352f0850848145ed7998d3c50e009b7af032d17f',
  'ammora.swap.buy': '0xeea9e1d965aaf08d54f2a8f2173e0c7a8f74cc31fcab111fd14e75e95c67025a',
  'ammora.tamm.buy': '0x1fed58d51d5f3ad9dec7a536fb89b1a2bfdf4a2726c187343c802d3bc4f80aea',
  'ammora.tamm.stake': '0x9363e1f774701006e69c6b3048f99ecc56b5b368ddd44af56aff93f97205a96b',
  'sae.teth.claim': '0x26d410edc97d24898a4a4e7aa9e0dbf829a416dd59e561754a8fa29b4d281fe3',
  'sae.launchpad.buy': '0x7e4473b628a87349f7ac99a02271667cf6b45f47f94c29e447bd09f4f1650ff1',
  'giwater.earn.deposit': '0xd14d3ccdbea9ad1d7bd487d0d2867b0e67db57b66acc019f9177bdeff982d9ed',
  'giwater.sentusd.deposit': '0x9638f663d72dd7edc63854d6a7f966d6bf7783bf1dfd87b849d4d64dbe5689b2',
  'giwater.yzsyrup.deposit': '0x1c91ebedbbdbfa95cb88e9218828a45a9b3faf071bc2727daad1d672fefccf9f',
  'quadrix.qduo.faucet': '0xf49c34a106b6a19b763f75242ec23a4d1b629155259d002f3bc7e7e0646dea50',
  'quadrix.qduo.create': '0x168b392e0b8485b468176410ad7aeec1071e4f5b2f30f33905b9065f8a9b46f4',
  'quadrix.qduo.redeem': '0x2758675330b0bee803c7ca67f157bb25a80b1a7ab373d27e83fbc3a62fe1258f',
};
