/**
 * The Ammora live catalog in the running server: the chain (viem, Multicall3), the database
 * (Prisma: AmmoraCurve, KvState) and the schedule. Started from instrumentation.ts.
 *
 * State lives on globalThis: Next.js bundles this module separately for instrumentation and for
 * each route, and they must share one snapshot, one timer and one refresh in flight.
 */
import { blockRegistry, blockSelector, JEBI_DEPLOYMENTS } from '@jebi/core';
import {
  AMMORA_FACTORY, LAUNCH_CREATED_EVENT, MULTICALL3, KV_CURSOR, KV_SNAPSHOT, catalogSettings, parseSnapshot,
  refreshAmmoraCatalog, loadSavedCatalog, type CatalogChain, type CatalogStore, type CatalogSnapshot, type CurveRow,
  type RefreshResult,
} from './ammora-catalog';
import { prisma } from './db';
import { CONFIG, giwaClient } from './server-config';
import { logError, logEvent } from './log';

type RuntimeState = {
  started: boolean;
  snapshot: CatalogSnapshot | null;
  running: Promise<RefreshResult | null> | null;
  timer: ReturnType<typeof setInterval> | null;
  lastError: string | null;
};
const g = globalThis as { __jebiAmmoraCatalog?: RuntimeState };
const state: RuntimeState = (g.__jebiAmmoraCatalog ??= { started: false, snapshot: null, running: null, timer: null, lastError: null });

export const viemCatalogChain: CatalogChain = {
  head: () => giwaClient.getBlockNumber({ cacheTime: 0 }),
  async launches(from, to) {
    const logs = await giwaClient.getLogs({ address: AMMORA_FACTORY, event: LAUNCH_CREATED_EVENT, fromBlock: from, toBlock: to, strict: true });
    return logs.map((l) => ({ token: l.args.token, curve: l.args.curve, block: l.blockNumber }));
  },
  async read(calls, blockNumber) {
    const res = await giwaClient.multicall({
      contracts: calls as never, allowFailure: true, blockNumber, multicallAddress: MULTICALL3, batchSize: 0,
    });
    return (res as { status: string; result?: unknown }[]).map((r) => (r.status === 'success' ? r.result : undefined));
  },
};

export const prismaCatalogStore: CatalogStore = {
  async cursor() {
    const row = await prisma.kvState.findUnique({ where: { key: KV_CURSOR } });
    return row && /^\d+$/.test(row.value) ? BigInt(row.value) : null;
  },
  async saveDiscovered(curves, cursor) {
    await prisma.$transaction([
      prisma.ammoraCurve.createMany({ data: curves.map((c) => ({ ...c })), skipDuplicates: true }),
      prisma.kvState.upsert({ where: { key: KV_CURSOR }, create: { key: KV_CURSOR, value: cursor.toString() }, update: { value: cursor.toString() } }),
    ]);
  },
  async curves(): Promise<CurveRow[]> {
    return prisma.ammoraCurve.findMany({ select: { curve: true, token: true, name: true, symbol: true, createdBlock: true, status: true, routed: true } });
  },
  async updateCurves(changes) {
    await prisma.$transaction(changes.map(({ curve, ...data }) => prisma.ammoraCurve.update({ where: { curve }, data })));
  },
  async saveSnapshot(s) {
    const value = JSON.stringify(s);
    await prisma.kvState.upsert({ where: { key: KV_SNAPSHOT }, create: { key: KV_SNAPSHOT, value }, update: { value } });
  },
  async snapshot() {
    const row = await prisma.kvState.findUnique({ where: { key: KV_SNAPSHOT } });
    return parseSnapshot(row?.value);
  },
};

const curveBuy = blockRegistry.get('ammora.curve.buy');

function settings() {
  const { settings: s, problems } = catalogSettings(process.env);
  for (const p of problems) logEvent('config_problem', { feature: 'ammora-catalog', message: p }, 'error');
  return s;
}

/**
 * Runs one refresh unless one is already running (then that one's promise). Never throws: a
 * failed refresh is logged and the catalog already loaded stays as it is.
 */
export function refreshCatalog(): Promise<RefreshResult | null> {
  if (state.running) return state.running;
  const run = (async () => {
    try {
      if (!curveBuy) throw new Error('ammora.curve.buy is not in the registry');
      const res = await refreshAmmoraCatalog({
        chain: viemCatalogChain, store: prismaCatalogStore, settings: settings(),
        router: { address: (CONFIG.router?.address ?? JEBI_DEPLOYMENTS.router) as `0x${string}`, selector: blockSelector(curveBuy) },
        log: (event, fields) => logEvent(event, fields),
      });
      state.snapshot = res.snapshot;
      state.lastError = null;
      return res;
    } catch (e) {
      state.lastError = String((e as Error)?.message ?? e).split('\n')[0].slice(0, 200);
      logError('ammora_catalog_refresh', e);
      return null;
    } finally {
      state.running = null;
    }
  })();
  state.running = run;
  return run;
}

/** The snapshot the catalog was last loaded from (null: static seed options only). */
export function currentSnapshot(): CatalogSnapshot | null {
  return state.snapshot;
}

/**
 * Server start: loads the saved snapshot (bounded wait, so a slow database cannot hold the
 * server), then refreshes in the background and every AMMORA_REFRESH_MINUTES. Idempotent.
 */
export async function startAmmoraCatalog(): Promise<void> {
  if (state.started) return;
  state.started = true;
  const s = settings();
  if (s.refreshMinutes === 0) { logEvent('ammora_catalog_off', {}); return; }
  const load = loadSavedCatalog(prismaCatalogStore).then((snap) => {
    if (snap) state.snapshot ??= snap;
    logEvent('ammora_catalog_loaded', { offered: snap?.offered.length ?? 0, refreshedAt: snap?.refreshedAt ?? null });
  }).catch((e) => logError('ammora_catalog_load', e));
  await Promise.race([load, new Promise((r) => setTimeout(r, 3000).unref?.())]);
  // After the load (or its timeout): the first refresh, then on schedule.
  void load.finally(() => { void refreshCatalog(); });
  state.timer = setInterval(() => { void refreshCatalog(); }, s.refreshMinutes * 60_000);
  state.timer.unref?.();
}
