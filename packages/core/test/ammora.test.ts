import { describe, it, expect } from 'vitest';
import { decodeFunctionData, encodeFunctionData, getAddress, parseAbi, toFunctionSelector } from 'viem';
import { blockQuoteCalls, NO_QUOTE, runnerInputsText, blockTarget, blockTargetOptions, hasRunnerTarget, blockCreatorParams, blockUserParams, buildBlockApprovals, buildBlockTx, initialParamValue, pickerOptions, validateBlockDef, type BlockDef } from '../src/blocks';
import { blockRegistry, resolveChainCard } from '../src/registry';
import { AMMORA_CURVES, KNOWN_TOKEN_SYMBOLS, PARTNER_ADDRESSES } from '../src/blocks.seed';
import { AMMORA_MESSAGES, ammoraPrecheck, curveStatusMessage, hasAmmoraPrecheck, type PrecheckClient } from '../src/ammora';
import { isRouted, isTokenRouted } from '../src/router';
import { registryEntryOf } from '../src/onchain';

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const CREATOR = '0x2222222222222222222222222222222222222222' as const;
const get = (id: string) => blockRegistry.get(id)!;
const ctx = (over: Partial<Parameters<typeof buildBlockTx>[1]> = {}) => ({
  creatorParams: {}, userParams: {}, account: ACCOUNT, creator: CREATOR, now: 1_700_000_000n, ...over,
});
const DEXGATE = '0x28ba204D436bEd962c97a14688137DA04d5451dE';
const NEXIUM = '0x3A0d0B799B36aD548C806a27230E17a76489ea00';
const OSHI = '0xB3B39F604E94269A9c07CfBf3FdeD59507288bfb';
const ZECMORA = '0x4B08Ef6356Bf5E2a7913732eb8Ea4dF1C14E4d67';

describe('AMMORA_CURVES', () => {
  it('lists the ten checked curves, checksummed and unique, the graduated ones retired', () => {
    expect(AMMORA_CURVES).toHaveLength(10);
    for (const c of AMMORA_CURVES) expect(getAddress(c.value)).toBe(c.value);
    expect(new Set(AMMORA_CURVES.map((c) => c.value.toLowerCase())).size).toBe(10);
    expect(AMMORA_CURVES.filter((c) => 'retired' in c && c.retired).map((c) => c.value)).toEqual([NEXIUM, ZECMORA, DEXGATE]);
    expect(AMMORA_CURVES[0]).toEqual({ value: OSHI, label: 'Oshi (OSHI)' });
    expect(AMMORA_CURVES.map((c) => c.label)).toEqual([
      'Oshi (OSHI)', 'Numencash (NUMEN)', 'Static Cobalt (STACOBA)', 'Onyx Orbit (ONYORBI)', 'Pabal 2.0 (PABAL)',
      'Golden Cobalt (GOLCOBA)', 'Soul (SOUL)', 'NEXIUM (NXM)', 'ZeCash on Moralume (ZECMORA)', 'DexGate (DXGT)',
    ]);
  });

  it('every curve, the retired one included, builds a buy and is token-routed (old cards keep working)', () => {
    const b = get('ammora.curve.buy');
    const tr = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65', feeBps: 100 } as const;
    for (const c of AMMORA_CURVES) {
      expect(buildBlockTx(b, { ...ctx({ creatorParams: { curve: c.value }, userParams: { amount: '0.01' } }), quotes: { minimumAmountOut: 1n } }).to).toBe(c.value);
      expect(isTokenRouted(b, tr as never, { curve: c.value })).toBe(true);
    }
    expect(() => resolveChainCard({ stages: [{ blockId: 'ammora.curve.buy', params: { curve: DEXGATE } }] })).not.toThrow();
  });
});

describe('closed-list pickers', () => {
  it('offers the live curves with a short address, the graduated ones left out, the first preselected', () => {
    const [curve] = blockCreatorParams(get('ammora.curve.buy'));
    const picks = pickerOptions(curve)!;
    expect(picks).toHaveLength(7);
    expect(picks[0]).toEqual({ value: OSHI, label: 'Oshi (OSHI) · 0xB3B3…8bfb' });
    expect(picks.some((p) => [DEXGATE, NEXIUM, ZECMORA].includes(p.value))).toBe(false);
    expect(initialParamValue(curve)).toBe(OSHI);
  });
  it('free params have no picker and start empty', () => {
    const [recipient] = blockCreatorParams(get('jebi.eth.transfer'));
    expect(pickerOptions(recipient)).toBeUndefined();
    expect(initialParamValue(recipient)).toBe('');
  });
  it('non-address options keep their own label', () => {
    expect(pickerOptions({ kind: 'string', options: [{ value: 'a', label: 'A' }] })).toEqual([{ value: 'a', label: 'A' }]);
  });
  it('validation: retired must be a boolean, and a list cannot be all retired', () => {
    const base = (options: unknown): BlockDef => ({
      id: 'x.y.z', project: { id: 'x', name: 'X', verified: false }, name: 'X', description: 'X', category: 'other', chainId: 91342,
      target: { source: 'creator', param: 'pick', label: 'Pick', unit: 'address', options: options as never },
      abi: 'function f()', args: [], routable: false, label: 'Go', message: 'Go',
    });
    expect(() => validateBlockDef(base([{ value: NEXIUM, label: 'N' }, { value: DEXGATE, label: 'D', retired: true }]))).not.toThrow();
    expect(() => validateBlockDef(base([{ value: NEXIUM, label: 'N', retired: 'yes' }]))).toThrow('retired must be a boolean');
    expect(() => validateBlockDef(base([{ value: NEXIUM, label: 'N', retired: true }]))).toThrow('all retired');
  });
});

describe('ammora.swap.buy (the runner picks the token)', () => {
  const b = get('ammora.swap.buy');
  const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65', feeBps: 100 } as never;
  it('has nothing for the creator to fill; the runner picks the curve and types the amount', () => {
    expect(hasRunnerTarget(b)).toBe(true);
    expect(blockCreatorParams(b)).toEqual([]);
    const [curve, amount] = blockUserParams(b);
    expect(curve.name).toBe('curve');
    expect(pickerOptions(curve)!.map((o) => o.value)).toEqual(AMMORA_CURVES.filter((c) => !('retired' in c)).map((c) => c.value));
    expect(amount.name).toBe('amount');
    expect(blockTargetOptions(b)).toEqual(AMMORA_CURVES.map((c) => c.value));
  });
  it('builds the same swap as ammora.curve.buy on the picked curve, approval to that curve', () => {
    const picked = AMMORA_CURVES[3].value;
    const c = { ...ctx({ userParams: { curve: picked, amount: '0.01' } }), quotes: { minimumAmountOut: 12n } };
    const tx = buildBlockTx(b, c);
    expect(tx.to).toBe(picked);
    expect(tx.data).toBe(buildBlockTx(get('ammora.curve.buy'), { ...ctx({ creatorParams: { curve: picked }, userParams: { amount: '0.01' } }), quotes: { minimumAmountOut: 12n } }).data);
    // The quote reads the curve the runner picked.
    expect(blockQuoteCalls(b, c)[0].call.to).toBe(picked);
    expect(() => buildBlockTx(b, ctx({ userParams: { curve: picked, amount: '0.01' } }))).toThrow(NO_QUOTE);
    const approve = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);
    expect(decodeFunctionData({ abi: approve, data: buildBlockApprovals(b, c)[0].data }).args![0]).toBe(picked);
  });
  it('refuses a curve that is not listed (the runner cannot type an address)', () => {
    expect(() => buildBlockTx(b, ctx({ userParams: { curve: CREATOR, amount: '0.01' } }))).toThrow('not one of the allowed values');
    expect(() => blockTarget(b, {}, {})).toThrow('missing curve');
  });
  it('is token-routed: before the pick (every option is on the router) and for a picked listed curve', () => {
    expect(isTokenRouted(b, ROUTER, {})).toBe(true);
    expect(isTokenRouted(b, ROUTER, {}, { curve: NEXIUM })).toBe(true);
    expect(isTokenRouted(b, ROUTER, {}, { curve: CREATOR })).toBe(false);
  });
  it('composer copy: the token is picked, the amount typed', () => {
    expect(runnerInputsText(blockUserParams(b))).toBe('pick token and type amount (weth) on the card');
    expect(runnerInputsText(blockUserParams(get('giwa.weth.wrap')))).toBe('type amount (eth) on the card');
    expect(runnerInputsText([])).toBe('just press the button');
  });
  it('validation: a runner-picked target needs options', () => {
    const bad = { ...b, target: { source: 'user', param: 'curve', label: 'Token', unit: 'address' } } as BlockDef;
    expect(() => validateBlockDef(bad)).toThrow('closed list of options');
  });
});

describe('ammora.tamm.buy', () => {
  const b = get('ammora.tamm.buy');
  it('swaps WETH for tAMM on the fixed pool: no address for the creator to type, recipient = account, referrer = creator', () => {
    expect(b.target).toBe(PARTNER_ADDRESSES.ammoraTammPool);
    expect(blockCreatorParams(b)).toEqual([]);
    const tx = buildBlockTx(b, ctx({ userParams: { amount: '0.01' } }));
    const abi = parseAbi(['function swapExactIn(address tokenIn, uint256 amountIn, uint256 minimumAmountOut, address recipient, uint256 deadline, address referrer) returns (uint256)']);
    const { args } = decodeFunctionData({ abi, data: tx.data });
    expect(args).toEqual([PARTNER_ADDRESSES.weth, 10n ** 16n, 1n, ACCOUNT, 1_700_000_000n + 1200n, CREATOR]);
    const [ap] = buildBlockApprovals(b, ctx({ userParams: { amount: '0.01' } }));
    expect(ap.to).toBe(PARTNER_ADDRESSES.weth);
  });
  it('is token-routed in WETH (the pool pulls exactly amountIn and pays the recipient)', () => {
    expect(b.tokenRoute).toEqual({ tokenIn: PARTNER_ADDRESSES.weth, symbol: 'WETH', amountParam: 'amount' });
    expect(isTokenRouted(b, { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65', feeBps: 100 } as never, {})).toBe(true);
  });
  it('chains with the stake: wrap → buy tAMM → stake', () => {
    expect(() => resolveChainCard({ stages: [
      { blockId: 'giwa.weth.wrap', params: {} }, { blockId: 'ammora.tamm.buy', params: {} }, { blockId: 'ammora.tamm.stake', params: {} },
    ] })).not.toThrow();
  });
});

describe('ammora.tamm.stake', () => {
  const b = get('ammora.tamm.stake');
  it('approves the exact tAMM amount to the staking contract and calls deposit(amount)', () => {
    expect(b.target).toBe(PARTNER_ADDRESSES.ammoraStaking);
    expect(blockCreatorParams(b)).toEqual([]);
    expect(blockUserParams(b).map((f) => [f.name, f.decimals])).toEqual([['amount', 6]]);
    const tx = buildBlockTx(b, ctx({ userParams: { amount: '2500' } }));
    expect(tx.to).toBe(PARTNER_ADDRESSES.ammoraStaking);
    expect(tx.data.slice(0, 10)).toBe('0xb6b55f25');
    expect(tx.data).toBe(encodeFunctionData({ abi: parseAbi(['function deposit(uint256)']), args: [2_500_000_000n] }));
    expect(BigInt(tx.value)).toBe(0n);
    const [ap] = buildBlockApprovals(b, ctx({ userParams: { amount: '2500' } }));
    expect(ap.to).toBe(PARTNER_ADDRESSES.ammoraTamm);
    const approve = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);
    expect(decodeFunctionData({ abi: approve, data: ap.data }).args).toEqual([PARTNER_ADDRESSES.ammoraStaking, 2_500_000_000n]);
    expect(KNOWN_TOKEN_SYMBOLS[PARTNER_ADDRESSES.ammoraTamm.toLowerCase()]).toBe('tAMM');
  });
  it('is never routed: the stake is credited to msg.sender', () => {
    expect(b.routable).toBe(false);
    expect(b.tokenRoute).toBeUndefined();
    expect(isRouted(b, { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65', feeBps: 100 } as never)).toBe(false);
  });
  it('has a fixed-target registry entry for deposit(uint256)', () => {
    const e = registryEntryOf(b, 'https://jebi.app');
    expect(e).toMatchObject({ slug: 'ammora.tamm.stake', target: PARTNER_ADDRESSES.ammoraStaking, selector: toFunctionSelector('function deposit(uint256)'), ethSend: false });
  });
});

/** A fake chain: answers by function name, or throws. */
function client(answers: Record<string, unknown> | 'down'): PrecheckClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async readContract({ address, functionName }) {
      calls.push(`${address}.${functionName}`);
      if (answers === 'down') throw new Error('rpc down');
      if (!(functionName in answers)) throw new Error(`unexpected ${functionName}`);
      return answers[functionName];
    },
  };
}
const NOW = 1_800_000_000;
const STAKE_OK = { excluded: false, depositsPaused: false, periodEnd: BigInt(NOW + 86_400), revoked: false, eligible: true };

describe('ammoraPrecheck', () => {
  const curve = { id: 'ammora.curve.buy' };
  const stake = { id: 'ammora.tamm.stake' };
  it('curve buy: only status 1 (trading) passes', async () => {
    expect(await ammoraPrecheck(client({ status: 1 }), { block: curve, target: NEXIUM, account: ACCOUNT })).toBeNull();
    for (const s of [2, 3]) {
      const msg = await ammoraPrecheck(client({ status: s }), { block: curve, target: DEXGATE, account: ACCOUNT });
      expect(msg).toBe(AMMORA_MESSAGES.curveLeft);
      expect(msg).toMatch(/^This token has left its launch curve/);
    }
    for (const s of [0, 4]) expect(curveStatusMessage(s)).toBe(AMMORA_MESSAGES.curveNotOpen);
  });
  it('curve buy: reads status() on the picked curve', async () => {
    const c = client({ status: 1 });
    await ammoraPrecheck(c, { block: curve, target: NEXIUM, account: ACCOUNT });
    expect(c.calls).toEqual([`${NEXIUM}.status`]);
  });
  it('stake: an admitted wallet in an open period passes', async () => {
    expect(await ammoraPrecheck(client(STAKE_OK), { block: stake, target: PARTNER_ADDRESSES.ammoraStaking, account: ACCOUNT, now: NOW })).toBeNull();
  });
  it('stake: each admission rule has its own message', async () => {
    const run = (over: Partial<typeof STAKE_OK>) => ammoraPrecheck(client({ ...STAKE_OK, ...over }), { block: stake, target: PARTNER_ADDRESSES.ammoraStaking, account: ACCOUNT, now: NOW });
    expect(await run({ eligible: false })).toBe(AMMORA_MESSAGES.stakeNotAdmitted);
    expect(await run({ excluded: true })).toBe(AMMORA_MESSAGES.stakeExcluded);
    expect(await run({ revoked: true })).toBe(AMMORA_MESSAGES.stakeRevoked);
    expect(await run({ depositsPaused: true })).toBe(AMMORA_MESSAGES.stakePaused);
    expect(await run({ periodEnd: BigInt(NOW) })).toBe(AMMORA_MESSAGES.stakeEnded);
  });
  it('tAMM buy: an inactive pool is refused with a plain message', async () => {
    const pool = { id: 'ammora.tamm.buy' };
    expect(await ammoraPrecheck(client({ isActive: true }), { block: pool, target: PARTNER_ADDRESSES.ammoraTammPool, account: ACCOUNT })).toBeNull();
    expect(await ammoraPrecheck(client({ isActive: false }), { block: pool, target: PARTNER_ADDRESSES.ammoraTammPool, account: ACCOUNT })).toBe(AMMORA_MESSAGES.poolInactive);
  });
  it('fails open when the chain cannot be read, and ignores other blocks', async () => {
    expect(await ammoraPrecheck(client('down'), { block: curve, target: NEXIUM, account: ACCOUNT })).toBeNull();
    expect(await ammoraPrecheck(client('down'), { block: stake, target: PARTNER_ADDRESSES.ammoraStaking, account: ACCOUNT })).toBeNull();
    const c = client({});
    expect(await ammoraPrecheck(c, { block: { id: 'giwa.weth.wrap' }, target: PARTNER_ADDRESSES.weth, account: ACCOUNT })).toBeNull();
    expect(c.calls).toEqual([]);
    expect(hasAmmoraPrecheck({ id: 'giwa.weth.wrap' })).toBe(false);
    expect(hasAmmoraPrecheck(curve) && hasAmmoraPrecheck(stake)).toBe(true);
  });
});
