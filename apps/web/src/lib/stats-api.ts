/**
 * Response shapes of GET /api/stats, /api/stats/blocks, /api/stats/blocks/{id},
 * /api/stats/creators/{account} and /api/stats/creators/{account}/cards, built from a stats
 * snapshot (lib/stats-source.ts).
 */
import { blockRegistry, blockSelector, onchainInfo, type BlockDef, type OnchainBlockInfo } from '@jebi/core';
import { blockIndex, creatorCards, creatorEarnings, type BlockDetail, type BlockStats } from './stats';
import { sourceOf, type Snapshot } from './stats-source';
import { router } from './server-config';
import { registryRecords } from './onchain-registry';
import { requiresDojang } from '../app/_lib/blocks';

/** The fixed facts of a block, next to its figures. */
export interface BlockFacts {
  id: string;
  name: string;
  project: { id: string; name: string; url?: string; verified: boolean };
  category: string;
  chainId: number;
  /** The contract called; null when the card creator picks it (e.g. a tip recipient). */
  target: string | null;
  /** The creator's choices for a creator-picked target, when the block lists them. */
  targetOptions?: { value: string; label: string }[];
  /** e.g. "mint(address to)"; null for a plain ETH send. */
  function: string | null;
  selector: string | null;
  /** True when runs go through JebiRouter on this server (1% commission, amounts measured). */
  commission: boolean;
  needsDojang: boolean;
  /** JebiRegistry record; absent when the server does not read the registry. */
  onchain?: OnchainBlockInfo;
}

const routedIds = blockIndex(blockRegistry.blocks).routed;

function signatureOf(b: BlockDef): string | null {
  if (!b.abi) return null;
  return b.abi.replace(/^function\s+/, '').replace(/\s+(payable|view|nonpayable)\b.*$/, '').replace(/\s+returns\s*\(.*$/, '');
}

export function blockFacts(b: BlockDef, onchain?: OnchainBlockInfo): BlockFacts {
  const t = b.target;
  return {
    id: b.id,
    name: b.name,
    project: { id: b.project.id, name: b.project.name, ...(b.project.url ? { url: b.project.url } : {}), verified: b.project.verified },
    category: b.category,
    chainId: b.chainId,
    target: typeof t === 'string' ? t : null,
    ...(typeof t !== 'string' && t.options ? { targetOptions: t.options.map((o) => ({ value: o.value, label: o.label })) } : {}),
    function: signatureOf(b),
    selector: b.abi ? blockSelector(b) : null,
    commission: !!router && routedIds.has(b.id),
    needsDojang: requiresDojang(b),
    ...(onchain ? { onchain } : {}),
  };
}

async function onchainOf(): Promise<Map<string, OnchainBlockInfo> | undefined> {
  const records = await registryRecords();
  if (!records) return undefined;
  return new Map(blockRegistry.blocks.map((b) => [b.id, onchainInfo(b, records.get(b.id))]));
}

export function overallBody(s: Snapshot) {
  const a = s.agg;
  return {
    source: sourceOf(s),
    totals: a.totals,
    amounts: a.amounts,
    trend: a.trend,
    unmappedRouterRuns: a.unmapped,
  };
}

export type BlockRow = BlockFacts & BlockStats;

export async function blocksBody(s: Snapshot) {
  const onchain = await onchainOf();
  const blocks: BlockRow[] = s.agg.blocks.map((st) => ({ ...blockFacts(blockRegistry.get(st.id)!, onchain?.get(st.id)), ...st }));
  return { source: sourceOf(s), totals: s.agg.totals, amounts: s.agg.amounts, blocks };
}

export async function blockBody(s: Snapshot, id: string) {
  const def = blockRegistry.get(id);
  const st = s.agg.blocks.find((b) => b.id === id);
  if (!def || !st) return null;
  const onchain = await onchainOf();
  const block: BlockFacts & BlockDetail = {
    ...blockFacts(def, onchain?.get(id)), ...st,
    recent: s.agg.recent.get(id) ?? [],
    allCards: s.agg.allCards.get(id) ?? [],
  };
  return { source: sourceOf(s), block };
}

/** Lifetime creator share of `account`, per card, plus the tokens to check for a claimable balance. */
export function creatorBody(s: Snapshot, account: string) {
  const earnings = creatorEarnings(account, s.routerRuns, s.cards, s.assetMeta, s.creatorShareBps);
  // Every token the router ever took a commission in, plus the seed's routed tokens.
  const tokens = new Set<string>();
  for (const b of blockRegistry.blocks) if (b.tokenRoute) tokens.add(b.tokenRoute.tokenIn.toLowerCase());
  for (const r of s.routerRuns) if (r.asset !== 'eth') tokens.add(r.asset);
  return {
    source: sourceOf(s),
    ...earnings,
    tokens: [...tokens].map((t) => ({ address: t, ...s.assetMeta(t) })).sort((a, b) => a.symbol.localeCompare(b.symbol)),
  };
}

/**
 * How the cards `account` published are doing (the creator dashboard): runs, runners, creator MOI
 * and commission share, per card and in total. `moi` is the account's creator MOI per card, read
 * from the points ledger by the route.
 */
export function creatorCardsBody(s: Snapshot, account: string, moi: readonly { shortId: string | null; points: number }[], now = Date.now()) {
  const earnings = creatorEarnings(account, s.routerRuns, s.cards, s.assetMeta, s.creatorShareBps);
  return { source: sourceOf(s), ...creatorCards({ account, agg: s.agg, cards: s.cards, earnings, moi, now }) };
}

/** Browsers and proxies may reuse an answer briefly; the server rebuilds its snapshot every 30 s. */
export const STATS_CACHE = { 'Cache-Control': 'public, max-age=10, stale-while-revalidate=20' };
