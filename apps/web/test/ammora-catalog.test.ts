/**
 * The live Ammora curve catalog (lib/ammora-catalog.ts): scanning and its cursor, ranking, the
 * refresh against a fake chain and database, the fallback to the static seed list, and old cards
 * whose curve is no longer offered.
 */
import { afterEach, describe, it, expect } from 'vitest';
import { decodeFunctionData, getAddress, parseEther } from 'viem';
import {
  AMMORA_CURVES, AMMORA_LIVE_CURVES, JEBI_ROUTER_V2_ABI, blockCreatorParams, blockRegistry, liveOption, pickerOptions,
  setLiveOptions,
} from '@jebi/core';
import {
  AMMORA_FACTORY_START_BLOCK, DEFAULT_SETTINGS, advanceCursor, catalogSettings, chunkRanges, curveLabel, curvesBody,
  MAX_STALLED_WAVES, QUICK_REFRESH_MS, loadSavedCatalog, needsStartReserve, nextRefreshDelay, parseSnapshot, rankCurves,
  refreshAmmoraCatalog, scanStart,
  type CatalogChain, type CatalogSnapshot, type CatalogStore, type CurveRow, type Launch, type ReadCall,
} from '../src/lib/ammora-catalog';
import { toGetResponse, toPostResponse, stageTargets, isStageTarget } from '../src/lib/call-logic';

const WETH = '0x4200000000000000000000000000000000000006';
const OTHER_QUOTE = '0x5555555555555555555555555555555555555555';
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const SELECTOR = '0x12345678' as const;
const S = { ...DEFAULT_SETTINGS, topN: 3 };
const addr = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const e = (x: string) => parseEther(x);

afterEach(() => setLiveOptions(AMMORA_LIVE_CURVES, []));

describe('scan chunks and cursor', () => {
  it('chunks of at most N blocks, contiguous, ending at the head', () => {
    expect(chunkRanges(10n, 30n, 9)).toEqual([{ from: 10n, to: 18n }, { from: 19n, to: 27n }, { from: 28n, to: 30n }]);
    expect(chunkRanges(5n, 5n, 9000)).toEqual([{ from: 5n, to: 5n }]);
    expect(chunkRanges(6n, 5n, 9000)).toEqual([]);
  });
  it('starts at the factory deployment, then after the cursor', () => {
    expect(scanStart(null)).toBe(AMMORA_FACTORY_START_BLOCK);
    expect(scanStart(AMMORA_FACTORY_START_BLOCK + 100n)).toBe(AMMORA_FACTORY_START_BLOCK + 101n);
  });
  it('never moves past a failed chunk, even when later ones succeeded', () => {
    const c = [{ from: 1n, to: 9n, ok: true }, { from: 10n, to: 18n, ok: false }, { from: 19n, to: 27n, ok: true }];
    expect(advanceCursor(0n, c)).toBe(9n);
    expect(advanceCursor(0n, [{ ...c[1] }, c[2]])).toBe(0n);
    expect(advanceCursor(null, [{ ...c[1] }])).toBeNull();
    expect(advanceCursor(0n, [c[0], c[2]])).toBe(27n);
  });
});

describe('settings', () => {
  it('defaults: 15 minutes, top 20, 0.01 WETH, 90%', () => {
    const { settings, problems } = catalogSettings({});
    expect(settings).toMatchObject({ refreshMinutes: 15, topN: 20, minNetBuyWei: e('0.01'), maxProgressBps: 9000, windowBlocks: 604_800, chunkBlocks: 9000 });
    expect(problems).toEqual([]);
  });
  it('env overrides; a bad value keeps its default and is reported', () => {
    const { settings, problems } = catalogSettings({
      AMMORA_REFRESH_MINUTES: '5', AMMORA_TOP_N: '10', AMMORA_MIN_NET_BUY_WETH: '0.002', AMMORA_MAX_PROGRESS_PERCENT: '80',
      AMMORA_SCAN_CHUNK_BLOCKS: '20000', AMMORA_SCAN_PARALLEL: 'x',
    });
    expect(settings).toMatchObject({ refreshMinutes: 5, topN: 10, minNetBuyWei: e('0.002'), maxProgressBps: 8000, chunkBlocks: 9000, parallel: 4 });
    expect(problems).toHaveLength(2);
  });
});

describe('ranking', () => {
  const row = (n: number, createdBlock = 1000): CurveRow => ({ curve: addr(n), token: addr(n + 1000), name: '', symbol: '', createdBlock, status: 1, routed: false });
  const reading = (reserve: string, status = 1, threshold = '0.05') => ({ status, quoteReserve: e(reserve), threshold: e(threshold) });

  it('trading, under 90%, net buy ≥ 0.01, by net buy, top N', () => {
    const { offered, counts } = rankCurves([
      { row: row(1), reading: reading('0.03'), startReserve: 0n }, // 0.03
      { row: row(2), reading: reading('0.044'), startReserve: 0n }, // 88%: 0.044
      { row: row(3), reading: reading('0.046'), startReserve: 0n }, // 92%: over the cap
      { row: row(4), reading: reading('0.04', 3), startReserve: 0n }, // graduated
      { row: row(5), reading: reading('0.03'), startReserve: e('0.025') }, // 0.005: under the minimum
      { row: row(6), reading: reading('0.02'), startReserve: undefined }, // start unknown
      { row: row(7), reading: reading('0.012'), startReserve: 0n }, // 0.012
      { row: row(8), reading: reading('0.02'), startReserve: e('0.005') }, // 0.015
      { row: row(9), reading: reading('0.01'), startReserve: 0n }, // exactly the minimum
    ], S);
    expect(offered.map((o) => o.curve)).toEqual([addr(2), addr(1), addr(8)]);
    expect(offered[0]).toMatchObject({ progressBps: 8800, netBuy: e('0.044') });
    expect(counts).toEqual({ read: 9, trading: 8, underProgressCap: 7, unknownStart: 1, overMinNetBuy: 5, offered: 3 });
  });
  it('equal net buys: the newer curve first', () => {
    const { offered } = rankCurves([
      { row: row(1, 100), reading: reading('0.02'), startReserve: 0n },
      { row: row(2, 200), reading: reading('0.02'), startReserve: 0n },
    ], S);
    expect(offered.map((o) => o.curve)).toEqual([addr(2), addr(1)]);
  });
  it('archive reads only where they can matter', () => {
    const start = 5000n;
    expect(needsStartReserve({ createdBlock: 4000 }, reading('0.02'), start, S)).toBe(true);
    expect(needsStartReserve({ createdBlock: 6000 }, reading('0.02'), start, S)).toBe(false); // made in the window: 0
    expect(needsStartReserve({ createdBlock: 4000 }, reading('0.005'), start, S)).toBe(false); // cannot reach 0.01
    expect(needsStartReserve({ createdBlock: 4000 }, reading('0.046'), start, S)).toBe(false); // over the cap
    expect(needsStartReserve({ createdBlock: 4000 }, reading('0.02', 3), start, S)).toBe(false);
  });
  it('labels from token metadata are cleaned and capped', () => {
    expect(curveLabel('Oshi', 'OSHI', addr(1))).toBe('Oshi (OSHI)');
    expect(curveLabel('Ev‮il\n  Name', 'X\u0000Y', addr(1))).toBe('Evil Name (XY)');
    expect(curveLabel('A'.repeat(100), 'S', addr(1))).toBe(`${'A'.repeat(40)} (S)`);
    expect(curveLabel('', '', addr(0xabc))).toBe('Token 0x0000…0abc');
  });
});

// ---------------------------------------------------------------------------
// The refresh against a fake chain and database
// ---------------------------------------------------------------------------

interface FakeCurve { curve: string; token: string; block: bigint; quote: string; status: number; reserve: bigint; threshold: bigint; startReserve?: bigint; name: string; symbol: string; routed?: boolean }

function fakeChain(head: bigint, curves: FakeCurve[], opts: { failChunk?: (from: bigint) => boolean; failReads?: boolean } = {}) {
  const calls = { logs: [] as [bigint, bigint][], reads: [] as { fns: string[]; block: bigint }[], head };
  // Looked up on each call: a test may add curves between refreshes.
  const by = { get: (a: string) => curves.find((c) => c.curve.toLowerCase() === a) };
  const byToken = { get: (a: string) => curves.find((c) => c.token.toLowerCase() === a) };
  const chain: CatalogChain = {
    head: async () => calls.head,
    async launches(from, to) {
      calls.logs.push([from, to]);
      if (to - from + 1n > 9000n) throw new Error('block range greater than 10000 max');
      if (opts.failChunk?.(from)) throw new Error('rpc down');
      return curves.filter((c) => c.block >= from && c.block <= to).map((c): Launch => ({ curve: getAddress(c.curve), token: getAddress(c.token), block: c.block }));
    },
    async read(list: readonly ReadCall[], block) {
      calls.reads.push({ fns: list.map((c) => c.functionName), block });
      if (opts.failReads) throw new Error('rpc down');
      return list.map((c) => {
        if (c.functionName === 'allowedCall') return !!by.get(String(c.args![0]).toLowerCase())?.routed;
        if (c.functionName === 'name' || c.functionName === 'symbol') return byToken.get(c.address.toLowerCase())?.[c.functionName];
        const k = by.get(c.address.toLowerCase());
        if (!k || block < k.block) return undefined;
        switch (c.functionName) {
          case 'quoteToken': return k.quote;
          case 'status': return k.status;
          case 'quoteReserve': return block < calls.head ? (k.startReserve ?? 0n) : k.reserve;
          case 'migrationQuoteThreshold': return k.threshold;
        }
        return undefined;
      });
    },
  };
  return { chain, calls };
}

function memoryStore() {
  const db = { cursor: null as bigint | null, rows: new Map<string, CurveRow>(), snapshot: null as CatalogSnapshot | null, saves: 0 };
  const store: CatalogStore = {
    cursor: async () => db.cursor,
    async saveDiscovered(curves, cursor) {
      db.saves++;
      for (const c of curves) if (!db.rows.has(c.curve)) db.rows.set(c.curve, { ...c, name: '', symbol: '', routed: false });
      db.cursor = cursor;
    },
    curves: async () => [...db.rows.values()].map((r) => ({ ...r })),
    async updateCurves(changes) { for (const { curve, ...rest } of changes) db.rows.set(curve, { ...db.rows.get(curve)!, ...rest }); },
    async saveSnapshot(s) { db.snapshot = JSON.parse(JSON.stringify(s)); },
    // Read back through parseSnapshot, as the Prisma store does.
    snapshot: async () => parseSnapshot(db.snapshot ? JSON.stringify(db.snapshot) : null),
  };
  return { db, store };
}

const START = AMMORA_FACTORY_START_BLOCK;
const curve = (n: number, block: bigint, reserve: string, extra: Partial<FakeCurve> = {}): FakeCurve => ({
  curve: addr(0xc000 + n), token: addr(0x7000 + n), block, quote: WETH, status: 1, reserve: e(reserve), threshold: e('0.05'),
  name: `Token ${n}`, symbol: `T${n}`, ...extra,
});
const deps = (chain: CatalogChain, store: CatalogStore, settings = S, sleep: (ms: number) => Promise<void> = async () => {}) => ({
  chain, store, settings, router: { address: ROUTER.address, selector: SELECTOR }, sleep,
});
const staticOffered = () => AMMORA_CURVES.filter((c) => !('retired' in c)).map((c) => c.value);
const offeredNow = () => pickerOptions(blockCreatorParams(blockRegistry.get('ammora.curve.buy')!)[0])!.map((o) => o.value);

describe('refresh', () => {
  const head = START + 700_000n; // the window starts at head − 604800
  const world = () => [
    curve(1, START + 10n, '0.03', { startReserve: e('0.005') }), // old: net 0.025
    curve(2, head - 1000n, '0.02', { routed: true }), // new: net 0.02
    curve(3, head - 500n, '0.04', { quote: OTHER_QUOTE }), // not WETH: never counts
    curve(4, head - 400n, '0.012', { status: 3 }), // graduated
    curve(5, head - 300n, '0.011'), // net 0.011
    curve(6, head - 200n, '0.005'), // under the minimum
    curve(7, head - 100n, '0.03', { name: 'Seven‮', symbol: 'SVN' }), // net 0.03
  ];

  it('first refresh: backfills in chunks ≤ 9000, keeps WETH curves, ranks, labels and routes the offered ones', async () => {
    const { chain, calls } = fakeChain(head, world());
    const { db, store } = memoryStore();
    const res = await refreshAmmoraCatalog(deps(chain, store));
    expect(calls.logs.length).toBe(Math.ceil(700_001 / 9000));
    expect(calls.logs.every(([a, b]) => b - a < 9000n)).toBe(true);
    expect(res.scan).toMatchObject({ complete: true, failedChunks: 0, launches: 7, weth: 6, cursor: head.toString() });
    expect(db.cursor).toBe(head);
    expect([...db.rows.keys()]).not.toContain(addr(0xc003));
    expect(res.snapshot!.offered.map((o) => o.curve)).toEqual([getAddress(addr(0xc007)), getAddress(addr(0xc001)), getAddress(addr(0xc002))]);
    expect(res.snapshot!.offered.map((o) => o.label)).toEqual(['Seven (SVN)', 'Token 1 (T1)', 'Token 2 (T2)']);
    expect(res.snapshot!.offered.map((o) => o.routed)).toEqual([false, false, true]);
    expect(res.snapshot!.offered[1]).toMatchObject({ createdBlock: Number(START + 10n), progress: 60, netBuy7d: e('0.025').toString(), quoteReserve: e('0.03').toString() });
    // Labels and statuses saved; only the offered curves were labelled.
    expect(db.rows.get(addr(0xc007))!.symbol).toBe('SVN');
    expect(db.rows.get(addr(0xc005))!.symbol).toBe('');
    expect(db.rows.get(addr(0xc004))!.status).toBe(3);
    expect(db.rows.get(addr(0xc002))!.routed).toBe(true);
    // The archive read (window start) only for the old curve that could pass.
    const archive = calls.reads.filter((r) => r.block < head);
    expect(archive).toEqual([{ fns: ['quoteReserve'], block: head - 604_800n }]);
    // Published: the three offered, every other WETH curve accepted but not listed.
    const [field] = blockCreatorParams(blockRegistry.get('ammora.curve.buy')!);
    expect(pickerOptions(field)!.map((o) => o.value)).toEqual(res.snapshot!.offered.map((o) => o.curve));
    expect(liveOption(AMMORA_LIVE_CURVES, addr(0xc006))).toMatchObject({ retired: true });
    expect(liveOption(AMMORA_LIVE_CURVES, addr(0xc003))).toBeUndefined();
    expect(liveOption(AMMORA_LIVE_CURVES, addr(0xc002))?.routed).toBe(true);
  });

  it('second refresh: reads only new blocks, skips final curves, labels from the database', async () => {
    const w = world();
    const { chain, calls } = fakeChain(head, w);
    const { db, store } = memoryStore();
    await refreshAmmoraCatalog(deps(chain, store));
    calls.logs.length = 0;
    calls.reads.length = 0;
    calls.head = head + 50n;
    w.push(curve(8, head + 20n, '0.06', { threshold: e('1') })); // new, net 0.06 (progress 6%)
    const res = await refreshAmmoraCatalog(deps(chain, store));
    expect(calls.logs).toEqual([[head + 1n, head + 50n]]);
    const polled = calls.reads.filter((r) => r.fns.includes('status')).flatMap((r) => r.fns).filter((f) => f === 'status');
    expect(polled).toHaveLength(5 + 1); // 6 WETH curves, minus the graduated one, plus the new one
    const labelled = calls.reads.flatMap((r) => r.fns).filter((f) => f === 'symbol');
    expect(labelled).toHaveLength(1); // only the newly offered curve
    expect(res.snapshot!.offered[0]).toMatchObject({ curve: getAddress(addr(0xc008)), label: 'Token 8 (T8)', progress: 6 });
    expect(db.cursor).toBe(head + 50n);
  });

  it('a chunk that keeps failing: retried with pauses from the cursor, then the backfill stops; nothing is published until it reaches the head', async () => {
    const w = world();
    const failing = START + 9000n * 3n; // the 4th chunk
    let fail = true;
    const { chain, calls } = fakeChain(head, w, { failChunk: (from) => fail && from === failing });
    const { db, store } = memoryStore();
    const pauses: number[] = [];
    const res = await refreshAmmoraCatalog(deps(chain, store, S, async (ms) => { pauses.push(ms); }));
    expect(res.scan.complete).toBe(false);
    expect(db.cursor).toBe(failing - 1n);
    // Retried (scanAttempts each), then waves from the cursor until MAX_STALLED_WAVES in a row made no progress.
    expect(calls.logs.filter(([a]) => a === failing)).toHaveLength(S.scanAttempts * (1 + MAX_STALLED_WAVES));
    // Chunks read after the failed one are kept: none is read twice.
    const others = calls.logs.filter(([a]) => a !== failing).map(([a]) => a);
    expect(new Set(others).size).toBe(others.length);
    // Paused between waves, longer while stalled (jitter: 50–100%).
    const wavePauses = pauses.filter((ms) => ms >= 1000);
    expect(wavePauses.length).toBeGreaterThanOrEqual(MAX_STALLED_WAVES);
    expect(Math.max(...wavePauses)).toBeLessThanOrEqual(30_000);
    // Curve 1 (first chunk) is saved, but the backfill has not reached the head: nothing ranked,
    // saved or published; the static list stays offered.
    expect([...db.rows.keys()]).toEqual([addr(0xc001)]);
    expect(res.snapshot).toBeNull();
    expect(db.snapshot).toBeNull();
    expect(calls.reads.some((r) => r.fns.includes('status'))).toBe(false);
    expect(offeredNow()).toEqual(staticOffered());
    fail = false;
    calls.logs.length = 0;
    const again = await refreshAmmoraCatalog(deps(chain, store));
    expect(calls.logs[0]).toEqual([failing, failing + 8999n]);
    expect(calls.logs.every(([a]) => a >= failing)).toBe(true); // saved chunks are not read again
    expect(again.scan.complete).toBe(true);
    expect(db.rows.size).toBe(6);
    expect(db.cursor).toBe(head);
    expect(again.snapshot!.backfilled).toBe(true);
    expect(offeredNow()).toEqual(again.snapshot!.offered.map((o) => o.curve));
  });

  it('throttling: a quarter of getLogs calls fail, the backfill still completes in one refresh, each chunk read once', async () => {
    const w = world();
    const { chain } = fakeChain(head, w);
    const launches = chain.launches;
    let n = 0;
    let inFlight = 0;
    const flights: number[] = [];
    const okFrom: bigint[] = [];
    chain.launches = async (from, to) => {
      inFlight++;
      flights.push(inFlight);
      try {
        await new Promise((r) => setTimeout(r, 0));
        if (++n % 4 === 0 || (n > 100 && n < 120)) throw new Error('429 too many requests'); // and a burst
        const got = await launches(from, to);
        okFrom.push(from);
        return got;
      } finally { inFlight--; }
    };
    const { db, store } = memoryStore();
    const res = await refreshAmmoraCatalog(deps(chain, store));
    expect(res.scan.complete).toBe(true);
    expect(res.scan.failedChunks).toBeGreaterThan(0);
    expect(db.cursor).toBe(head);
    expect(db.rows.size).toBe(6);
    expect(res.snapshot!.offered.map((o) => o.curve)).toEqual([getAddress(addr(0xc007)), getAddress(addr(0xc001)), getAddress(addr(0xc002))]);
    // Every chunk read successfully exactly once.
    expect(new Set(okFrom).size).toBe(okFrom.length);
    expect(okFrom.length).toBe(Math.ceil(700_001 / 9000));
    expect(Math.max(...flights)).toBeLessThanOrEqual(S.parallel);
    expect(n).toBeGreaterThan(okFrom.length); // the failed calls were retried
  });

  it('an incomplete snapshot an older version saved is not loaded and does not end the backfill', async () => {
    const { db, store } = memoryStore();
    // As production has it: a snapshot (no `backfilled`) and a cursor part-way.
    db.snapshot = { refreshedAt: '2026-12-01T00:00:00.000Z', head: String(head), offered: [], counts: { read: 10, trading: 6, underProgressCap: 6, unknownStart: 0, overMinNetBuy: 0, offered: 0, known: 10 } } as unknown as CatalogSnapshot;
    db.cursor = START + 9000n * 2n - 1n;
    expect(await loadSavedCatalog(store)).toBeNull();
    expect(offeredNow()).toEqual(staticOffered());
    expect(curvesBody(await store.snapshot(), S, AMMORA_CURVES, []).source).toBe('static');
    // Still throttled: no snapshot replaces it, nothing is published.
    const failing = START + 9000n * 5n;
    let fail = true;
    const { chain, calls } = fakeChain(head, world(), { failChunk: (from) => fail && from === failing });
    const res = await refreshAmmoraCatalog(deps(chain, store));
    expect(calls.logs[0][0]).toBe(START + 9000n * 2n); // resumes from the saved cursor
    expect(res.snapshot).toBeNull();
    expect((db.snapshot as unknown as { backfilled?: boolean }).backfilled).toBeUndefined();
    expect(offeredNow()).toEqual(staticOffered());
    fail = false;
    const done = await refreshAmmoraCatalog(deps(chain, store));
    expect(done.scan.complete).toBe(true);
    expect(db.snapshot!.backfilled).toBe(true);
    setLiveOptions(AMMORA_LIVE_CURVES, []); // a restart
    expect((await loadSavedCatalog(store))?.head).toBe(String(head));
    expect(offeredNow()).toEqual(done.snapshot!.offered.map((o) => o.curve));
  });

  it('after the backfill, an incomplete incremental scan still ranks and publishes what is known', async () => {
    const w = world();
    let fail = false;
    const { chain, calls } = fakeChain(head, w, { failChunk: (from) => fail && from > head });
    const { db, store } = memoryStore();
    await refreshAmmoraCatalog(deps(chain, store));
    calls.head = head + 50n;
    w.push(curve(8, head + 20n, '0.06', { threshold: e('1') }));
    w[0].reserve = e('0.04'); // curve 1 bought more (net 0.035, the top)
    fail = true;
    const res = await refreshAmmoraCatalog(deps(chain, store));
    expect(res.scan.complete).toBe(false);
    expect(db.cursor).toBe(head);
    expect(res.snapshot!.offered[0]).toMatchObject({ curve: getAddress(addr(0xc001)), quoteReserve: e('0.04').toString() });
    expect(res.snapshot!.offered.map((o) => o.curve)).not.toContain(getAddress(addr(0xc008)));
    expect(offeredNow()).toEqual(res.snapshot!.offered.map((o) => o.curve));
  });

  it('a curve whose quote token cannot be read is not skipped: the cursor stops before its chunk', async () => {
    const w = world();
    const { chain } = fakeChain(head, w);
    const read = chain.read;
    let broken = true;
    chain.read = async (list, block) => {
      const out = await read(list, block);
      return list.map((c, i) => (broken && c.functionName === 'quoteToken' && c.address.toLowerCase() === addr(0xc005) ? undefined : out[i]));
    };
    const { db, store } = memoryStore();
    await refreshAmmoraCatalog(deps(chain, store));
    const chunkOf5 = START + ((head - 300n - START) / 9000n) * 9000n;
    expect(db.cursor).toBe(chunkOf5 - 1n);
    expect(db.rows.has(addr(0xc005))).toBe(false);
    broken = false;
    await refreshAmmoraCatalog(deps(chain, store));
    expect(db.rows.has(addr(0xc005))).toBe(true);
  });

  it('fail safe: a refresh that cannot read the chain throws and leaves the loaded catalog as it was', async () => {
    const { chain } = fakeChain(head, world());
    const { store } = memoryStore();
    const first = await refreshAmmoraCatalog(deps(chain, store));
    const { chain: down } = fakeChain(head, world(), { failReads: true });
    await expect(refreshAmmoraCatalog(deps(down, store))).rejects.toThrow('rpc down');
    const [field] = blockCreatorParams(blockRegistry.get('ammora.curve.buy')!);
    expect(pickerOptions(field)!.map((o) => o.value)).toEqual(first.snapshot!.offered.map((o) => o.curve));
  });

  it('server start: the saved snapshot loads without the chain; nothing saved leaves the static list', async () => {
    const { store, db } = memoryStore();
    expect(await loadSavedCatalog(store)).toBeNull();
    const [field] = blockCreatorParams(blockRegistry.get('ammora.curve.buy')!);
    const staticOffered = AMMORA_CURVES.filter((c) => !('retired' in c)).map((c) => c.value);
    expect(pickerOptions(field)!.map((o) => o.value)).toEqual(staticOffered);

    const { chain } = fakeChain(head, world());
    const res = await refreshAmmoraCatalog(deps(chain, store));
    setLiveOptions(AMMORA_LIVE_CURVES, []); // a fresh process
    expect(db.snapshot).not.toBeNull();
    await loadSavedCatalog(store);
    const [again] = blockCreatorParams(blockRegistry.get('ammora.curve.buy')!);
    expect(pickerOptions(again)!.map((o) => o.value)).toEqual(res.snapshot!.offered.map((o) => o.curve));
    expect(liveOption(AMMORA_LIVE_CURVES, addr(0xc006))).toBeDefined();
  });

  it('nothing passes the filters: the static list stays offered, every factory curve stays accepted', async () => {
    const { chain } = fakeChain(head, [curve(1, head - 10n, '0.001'), curve(2, head - 5n, '0.002')]);
    const { store } = memoryStore();
    const res = await refreshAmmoraCatalog(deps(chain, store));
    expect(res.snapshot!.offered).toEqual([]);
    const [field] = blockCreatorParams(blockRegistry.get('ammora.curve.buy')!);
    expect(pickerOptions(field)!.map((o) => o.value)).toEqual(AMMORA_CURVES.filter((c) => !('retired' in c)).map((c) => c.value));
    expect(liveOption(AMMORA_LIVE_CURVES, addr(0xc001))).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

describe('cards and the live catalog', () => {
  const CREATOR = '0x1111111111111111111111111111111111111111';
  const ACCT = '0x2222222222222222222222222222222222222222' as const;
  const OFFERED = getAddress(addr(0xc001));
  const OPENED = getAddress(addr(0xc002));
  const DROPPED = getAddress(addr(0xc0de)); // made by the factory, no longer offered
  const load = () => setLiveOptions(AMMORA_LIVE_CURVES, [
    { value: OFFERED, label: 'Fresh (FRSH)', routed: false },
    { value: OPENED, label: 'Opened (OPN)', routed: true },
    { value: DROPPED, label: '', retired: true, routed: false },
  ]);
  const base = { shortId: 'amm12345', creator: CREATOR, title: 'Ammora', description: 'D', icon: 'https://x.test/i.png', template: 'chain' };
  const buyCard = (c: string) => ({ ...base, params: JSON.stringify({ stages: [{ blockId: 'ammora.curve.buy', params: { curve: c } }] }) });
  const swapCard = { ...base, params: JSON.stringify({ stages: [{ blockId: 'ammora.swap.buy', params: {} }] }) };
  const quotes = (token: string) => [{ arg: 'minimumAmountOut', expected: 100n, minimum: 99n, slippageBps: 100, token: token as `0x${string}`, symbol: 'T', decimals: 18 }];
  const postOpts = (token: string) => ({ baseUrl: 'https://jebi.test', stampSchemaUid: ('0x' + '1'.repeat(64)) as `0x${string}`, now: 1000n, demoAttestations: {}, router: ROUTER, quotes: quotes(token) });
  const getOpts = { baseUrl: 'https://jebi.test', dojang: { verified: true, source: 'upbit' as const }, router: ROUTER };

  it('an old card on a curve that is no longer offered still loads and builds (direct), with its quote', () => {
    load();
    expect(() => toGetResponse(buyCard(DROPPED), getOpts)).not.toThrow();
    const res = toPostResponse(buyCard(DROPPED), { amount: '0.01' }, ACCT, postOpts(DROPPED));
    expect(res.transaction.to.toLowerCase()).toBe(DROPPED.toLowerCase());
    expect(stageTargets(buyCard(DROPPED), { router: ROUTER })[0].target).toBe(DROPPED.toLowerCase());
  });

  it('an old card on a static curve the catalog does not offer still builds through the router', () => {
    load();
    const oshi = AMMORA_CURVES[0].value;
    const res = toPostResponse(buyCard(oshi), { amount: '0.01' }, ACCT, postOpts(oshi));
    expect(res.transaction.to).toBe(ROUTER.address);
  });

  it('a card on an offered curve: routed when the router allows it, else built direct', () => {
    load();
    const opened = toPostResponse(buyCard(OPENED), { amount: '0.01' }, ACCT, postOpts(OPENED));
    expect(opened.transaction.to).toBe(ROUTER.address);
    const { args } = decodeFunctionData({ abi: JEBI_ROUTER_V2_ABI, data: opened.transaction.data });
    expect(String(args![0]).toLowerCase()).toBe(OPENED.toLowerCase());
    const fresh = toPostResponse(buyCard(OFFERED), { amount: '0.01' }, ACCT, postOpts(OFFERED));
    expect(fresh.transaction.to.toLowerCase()).toBe(OFFERED.toLowerCase());
  });

  it('the swap picker offers the live curves only; a dropped curve picked earlier still builds', () => {
    load();
    const res = toGetResponse(swapCard, { ...getOpts, stage: 0 });
    const curveParam = res.links.calls[0].parameters!.find((p) => p.name === 'curve')!;
    expect(curveParam.options!.map((o) => o.value)).toEqual([OFFERED, OPENED]);
    const post = toPostResponse(swapCard, { stage: '0', curve: DROPPED, amount: '0.01' }, ACCT, postOpts(DROPPED));
    expect(post.transaction.to.toLowerCase()).toBe(DROPPED.toLowerCase());
    expect(isStageTarget(stageTargets(swapCard, { router: ROUTER })[0], DROPPED.toLowerCase())).toBe(true);
    expect(() => toPostResponse(swapCard, { stage: '0', curve: CREATOR, amount: '0.01' }, ACCT, postOpts(CREATOR))).toThrow('not one of the allowed values');
  });

  it('without a catalog, a factory curve outside the static list is refused, as before', () => {
    expect(() => toPostResponse(buyCard(DROPPED), { amount: '0.01' }, ACCT, postOpts(DROPPED))).toThrow('not one of the allowed values');
  });
});

describe('refresh schedule', () => {
  const interval = 15 * 60_000;
  const scan = (complete: boolean, from: string, cursor: string | null) => ({ complete, from, cursor });
  it('complete or failed outright: the regular interval', () => {
    expect(nextRefreshDelay(interval, scan(true, '10', '20'), 3)).toEqual({ delayMs: interval, streak: 0 });
    expect(nextRefreshDelay(interval, null, 3)).toEqual({ delayMs: interval, streak: 0 });
  });
  it('incomplete with progress: soon; without progress: backing off up to the interval', () => {
    expect(nextRefreshDelay(interval, scan(false, '10', '500'), 4)).toEqual({ delayMs: QUICK_REFRESH_MS, streak: 0 });
    const delays: number[] = [];
    let streak = 0;
    for (let i = 0; i < 8; i++) {
      const next = nextRefreshDelay(interval, scan(false, '10', '9'), streak);
      delays.push(next.delayMs);
      streak = next.streak;
    }
    expect(delays).toEqual([60_000, 120_000, 240_000, 480_000, interval, interval, interval, interval]);
    expect(nextRefreshDelay(interval, scan(false, '10', null), 0).delayMs).toBe(60_000);
    expect(nextRefreshDelay(interval, scan(false, '10', '10'), 9)).toEqual({ delayMs: QUICK_REFRESH_MS, streak: 0 });
  });
});

describe('GET /api/ammora/curves body', () => {
  it('static until a snapshot exists, then the snapshot', () => {
    const body = curvesBody(null, S, AMMORA_CURVES, [AMMORA_CURVES[0].value]);
    expect(body.source).toBe('static');
    expect(body.refreshedAt).toBeNull();
    expect(body.curves[0]).toMatchObject({ curve: AMMORA_CURVES[0].value, name: 'Oshi', symbol: 'OSHI', routed: true, progress: null });
    expect(body.curves).toHaveLength(AMMORA_CURVES.filter((c) => !('retired' in c)).length);
    expect(body.scan).toBeNull();
    const progress = { cursor: '36600000', head: '42900000', complete: false };
    expect(curvesBody(null, S, AMMORA_CURVES, [], progress)).toMatchObject({ source: 'static', scan: progress });
    const snap: CatalogSnapshot = {
      refreshedAt: '2026-12-02T00:00:00.000Z', head: '1', backfilled: true,
      offered: [{ curve: getAddress(addr(1)), token: getAddress(addr(2)), createdBlock: 5, name: 'A', symbol: 'A', label: 'A (A)', progress: 12.5, netBuy7d: '1', quoteReserve: '1', routed: false }],
      counts: { read: 1, trading: 1, underProgressCap: 1, unknownStart: 0, overMinNetBuy: 1, offered: 1, known: 1 },
    };
    expect(curvesBody(snap, S, AMMORA_CURVES, [])).toMatchObject({ source: 'live', refreshedAt: snap.refreshedAt, curves: snap.offered, settings: { topN: 3, maxProgress: 90 } });
  });
});
