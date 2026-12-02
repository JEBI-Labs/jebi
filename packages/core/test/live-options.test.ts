import { afterEach, describe, it, expect } from 'vitest';
import {
  blockCreatorParams, blockTargetOptions, buildBlockTx, offeredTargetOptions, pickerOptions, setLiveOptions, validateBlockDef,
  type BlockDef,
} from '../src/blocks';
import { isTokenRouted } from '../src/router';
import { blockRegistry, resolveChainCard } from '../src/registry';
import { blockSpecHash, registryEntryOf } from '../src/onchain';
import { AMMORA_CURVES, AMMORA_LIVE_CURVES } from '../src/blocks.seed';

const get = (id: string) => blockRegistry.get(id)!;
const NEW_CURVE = '0x1234567890AbcdEF1234567890aBcdef12345678';
const QUIET_CURVE = '0x9999999999999999999999999999999999999999';
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65', feeBps: 100 } as const;
const ctx = (curve: string) => ({ creatorParams: { curve }, userParams: { amount: '0.01' }, account: '0x1111111111111111111111111111111111111111', creator: '0x2222222222222222222222222222222222222222', now: 1n, quotes: { minimumAmountOut: 1n } });

afterEach(() => setLiveOptions(AMMORA_LIVE_CURVES, []));

describe('live options (Ammora curves found on chain)', () => {
  it('until the catalog loads, the static list is the whole story', () => {
    const [curve] = blockCreatorParams(get('ammora.curve.buy'));
    expect(pickerOptions(curve)!.map((o) => o.value)).toEqual(AMMORA_CURVES.filter((c) => !('retired' in c)).map((c) => c.value));
    expect(() => resolveChainCard({ stages: [{ blockId: 'ammora.curve.buy', params: { curve: NEW_CURVE } }] })).toThrow('not one of the allowed values');
  });

  it('a loaded catalog decides what is offered; its retired values and every static one stay accepted', () => {
    setLiveOptions(AMMORA_LIVE_CURVES, [
      { value: NEW_CURVE, label: 'New (NEW)', routed: false },
      { value: AMMORA_CURVES[0].value, label: 'Oshi (OSHI)', routed: true },
      { value: QUIET_CURVE, label: 'Quiet (QT)', retired: true },
    ]);
    const b = get('ammora.curve.buy');
    const [curve] = blockCreatorParams(b);
    expect(pickerOptions(curve)!.map((o) => o.value)).toEqual([NEW_CURVE, AMMORA_CURVES[0].value]);
    expect(offeredTargetOptions(b)).toEqual([NEW_CURVE, AMMORA_CURVES[0].value]);
    // Accepted: offered, live-but-retired, and every static curve (old cards keep building).
    for (const c of [NEW_CURVE, QUIET_CURVE, AMMORA_CURVES[3].value, AMMORA_CURVES.at(-1)!.value]) {
      expect(() => resolveChainCard({ stages: [{ blockId: 'ammora.curve.buy', params: { curve: c } }] })).not.toThrow();
      expect(buildBlockTx(b, ctx(c)).to.toLowerCase()).toBe(c.toLowerCase());
    }
    expect(blockTargetOptions(b)).toHaveLength(2 + 1 + AMMORA_CURVES.length - 1);
    // Anything else is still refused.
    expect(() => buildBlockTx(b, ctx('0x4444444444444444444444444444444444444444'))).toThrow('not one of the allowed values');
  });

  it('routing follows the router: a live curve the router was opened for is routed, a new one is built direct', () => {
    setLiveOptions(AMMORA_LIVE_CURVES, [
      { value: NEW_CURVE, label: 'New (NEW)', routed: false },
      { value: QUIET_CURVE, label: 'Opened (OPN)', routed: true },
    ]);
    const b = get('ammora.curve.buy');
    expect(isTokenRouted(b, ROUTER, { curve: NEW_CURVE })).toBe(false);
    expect(isTokenRouted(b, ROUTER, { curve: QUIET_CURVE })).toBe(true);
    expect(isTokenRouted(b, ROUTER, { curve: AMMORA_CURVES[0].value })).toBe(true); // static: opened by configure
    // The runner-picked block before the pick: routed only if every offered curve is.
    const swap = get('ammora.swap.buy');
    expect(isTokenRouted(swap, ROUTER, {}, {})).toBe(false);
    setLiveOptions(AMMORA_LIVE_CURVES, [{ value: QUIET_CURVE, label: 'Opened (OPN)', routed: true }]);
    expect(isTokenRouted(swap, ROUTER, {}, {})).toBe(true);
  });

  it('thousands of accepted values stay out of the fields: only the offered ones are listed', () => {
    const many = Array.from({ length: 3000 }, (_, i) => ({ value: `0x${(i + 1).toString(16).padStart(40, '0')}`, label: '', retired: true }));
    setLiveOptions(AMMORA_LIVE_CURVES, [{ value: NEW_CURVE, label: 'New (NEW)' }, ...many]);
    const b = get('ammora.curve.buy');
    const [curve] = blockCreatorParams(b);
    // Listed: the offered one, then the static curves (retired); none of the 3000.
    expect(curve.options).toHaveLength(1 + AMMORA_CURVES.length);
    expect(JSON.stringify(curve).length).toBeLessThan(3000);
    // ...but any of them resolves, builds and validates on a card.
    const old = many[1234].value;
    expect(() => resolveChainCard({ stages: [{ blockId: 'ammora.curve.buy', params: { curve: old } }] })).not.toThrow();
    expect(buildBlockTx(b, ctx(old)).to).toBe(old);
    const swap = get('ammora.swap.buy');
    expect(buildBlockTx(swap, { ...ctx(''), creatorParams: {}, userParams: { curve: old, amount: '0.01' } }).to).toBe(old);
    expect(blockTargetOptions(swap)).toHaveLength(1 + AMMORA_CURVES.length + 3000);
    expect(() => buildBlockTx(b, ctx('0x4444444444444444444444444444444444444444'))).toThrow('not one of the allowed values');
  });

  it('a catalog that offers nothing leaves the static list offered (its values still accepted)', () => {
    setLiveOptions(AMMORA_LIVE_CURVES, [{ value: QUIET_CURVE, label: '', retired: true }]);
    const b = get('ammora.curve.buy');
    expect(offeredTargetOptions(b)).toEqual(AMMORA_CURVES.filter((c) => !('retired' in c)).map((c) => c.value));
    expect(buildBlockTx(b, ctx(QUIET_CURVE)).to).toBe(QUIET_CURVE);
    // An empty list unloads the catalog.
    setLiveOptions(AMMORA_LIVE_CURVES, []);
    expect(() => buildBlockTx(b, ctx(QUIET_CURVE))).toThrow('not one of the allowed values');
  });

  it('the spec hash (registered on chain) does not depend on the live catalog', () => {
    const ids = ['ammora.curve.buy', 'ammora.swap.buy'];
    const before = ids.map((id) => [blockSpecHash(get(id)), registryEntryOf(get(id), 'https://x.test').specHash]);
    setLiveOptions(AMMORA_LIVE_CURVES, [
      { value: NEW_CURVE, label: 'New (NEW)', routed: true },
      { value: QUIET_CURVE, label: '', retired: true },
    ]);
    const after = ids.map((id) => [blockSpecHash(get(id)), registryEntryOf(get(id), 'https://x.test').specHash]);
    expect(after).toEqual(before);
  });

  it('validation: optionsFrom needs a catalog name and static options', () => {
    const base = get('ammora.curve.buy');
    const t = base.target as Exclude<BlockDef['target'], string>;
    expect(() => validateBlockDef({ ...base, id: 'x.y', target: { ...t, optionsFrom: 'Bad Name' } })).toThrow('invalid optionsFrom');
    expect(() => validateBlockDef({ ...base, id: 'x.y', target: { ...t, options: undefined } })).toThrow();
  });
});
