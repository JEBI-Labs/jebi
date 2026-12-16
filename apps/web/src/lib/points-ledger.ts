/**
 * The MOI ledger write for a verified claim (web audit M-1, M-4, self-dealing limits). Everything
 * happens in ONE transaction under the advisory lock "points": the PointClaim row (primary key =
 * txHash, so one transaction credits exactly one card) is written first, then the credits that fit
 * the daily limits, then — once per card — the creation bonus.
 *
 * Limits (rolling 24 h, lib/config.ts PointsLimits), counted in "units" = credited stages:
 *  - executor: at most perAccountDaily units, perAccountPerCardDaily units on one card, and
 *    freePerAccountDaily units of steps that move no value (free mints, faucets, sponsored steps),
 *    counted per step: in a batch each free step counts, whatever the other steps paid;
 *  - creator: at most perCardDaily units per card and perCreatorDaily units over all their cards;
 *  - creation bonus: once per card, at most cardCreatePerCreatorDaily per creator, and only for the
 *    first of a creator's identical cards (same template, blocks and params: lib/card-signature.ts)
 *    to be paid. JEBI-verified creators (JEBI_VERIFIED_CREATORS) have neither limit. A bonus held
 *    back by the daily limit is paid on a later run once the limit allows; a duplicate's never is.
 * So a creator running their own card through many fresh wallets earns at most perCardDaily × 5 per
 * card per day, and the leaderboard cannot be filled by free actions.
 */
import type { PrismaClient } from '@prisma/client';
import { MOI_POINTS, POINT_REASONS } from '@jebi/core';
import type { PointsLimits } from './config';
import { cardCreateCredit, type Credit } from './points';
import { addressVariants } from './cards';
import { cardSignature } from './card-signature';
import { withLock, type Tx } from './reservation';
import { qualifyReferral } from './referrals';
import { HttpError } from './http';
import { earnsFrom, linkedAt, pointsRequireX, X_LINK_REQUIRED, xTooNew } from './x-identity';

export interface ClaimInput {
  txHash: string;
  shortId: string;
  creator: string;
  executor: string;
  chainId: number;
  stage: number;
  /** Credited stages in this claim (1 for a single step). */
  units: number;
  /** Every step moved no value. */
  free: boolean;
  /**
   * How many of `units` moved no value (a batch may mix paid and free steps). Defaults to `units`
   * when `free`, else 0, which is exactly the single-step rule.
   */
  freeUnits?: number;
  /** Verified block time. A receipt mined before an invite was accepted cannot qualify it. */
  minedAt?: Date;
  /** Legacy cards were paid their creation bonus at creation time already. */
  legacyCard: boolean;
  /** The creator is JEBI-verified: no daily limit on creation bonuses, duplicates included. */
  verifiedCreator?: boolean;
}

export interface Usage {
  executorUnits: number;
  executorCardUnits: number;
  executorFreeUnits: number;
  cardCreatorUnits: number;
  creatorUnits: number;
  cardBonusPaid: boolean;
  /** Creation bonuses (points > 0) paid to the creator in the last 24 h. */
  creatorBonusesToday?: number;
  /** Another card of the same creator, identical to this one, was already paid a creation bonus. */
  duplicateBonusPaid?: boolean;
}

export interface Decided {
  credits: Credit[];
  capped: string[];
  /** Free steps credited to the executor (counted against the free cap from now on). */
  freeUnits: number;
}

/** Pure: which credits fit the limits, given today's usage. */
export function decideCredits(c: ClaimInput, u: Usage, l: PointsLimits, creditCreator = true): Decided {
  const capped: string[] = [];
  const exec = c.executor.toLowerCase();
  const creator = c.creator.toLowerCase();
  // Free steps first meet their own cap, step by step; paid steps are never held back by it.
  const freeUnits = Math.min(c.units, Math.max(0, c.freeUnits ?? (c.free ? c.units : 0)));
  const paidUnits = c.units - freeUnits;
  const freeAllowed = Math.max(0, Math.min(freeUnits, l.freePerAccountDaily - u.executorFreeUnits));
  let execUnits = Math.min(paidUnits + freeAllowed, l.perAccountDaily - u.executorUnits, l.perAccountPerCardDaily - u.executorCardUnits);
  execUnits = Math.max(0, execUnits);
  // Paid steps are credited first, so the free steps credited are what is left.
  const freeCredited = Math.max(0, execUnits - paidUnits);
  if (execUnits < c.units) capped.push('executor daily limit reached');
  const credits: Credit[] = [];
  if (execUnits > 0) credits.push({ account: exec, reason: POINT_REASONS.execute, points: MOI_POINTS.execute * execUnits });
  if (creditCreator && creator !== exec) {
    // The creator earns only for runs that earned their executor something (no farming through capped wallets).
    let cu = Math.min(execUnits, l.perCardDaily - u.cardCreatorUnits, l.perCreatorDaily - u.creatorUnits);
    cu = Math.max(0, cu);
    if (cu < execUnits) capped.push('creator daily limit reached');
    if (cu > 0) credits.push({ account: creator, reason: POINT_REASONS.creatorExecute, points: MOI_POINTS.creatorExecute * cu });
    // M-1: the creation bonus, once per card, on its first verified run by someone else.
    if (!c.legacyCard && !u.cardBonusPaid && execUnits > 0) {
      if (!c.verifiedCreator && u.duplicateBonusPaid) capped.push('creation bonus already paid for an identical card');
      else if (!c.verifiedCreator && (u.creatorBonusesToday ?? 0) >= l.cardCreatePerCreatorDaily) capped.push('creator daily creation bonus limit reached');
      else credits.push(cardCreateCredit(creator));
    }
  }
  return { credits, capped, freeUnits: freeCredited };
}

export type LedgerResult =
  | { status: 'credited'; credits: Credit[]; capped: string[] }
  | { status: 'already'; shortId: string; credits: Credit[] };

const DAY_MS = 86_400_000;

async function usage(tx: Tx, c: ClaimInput, now: Date): Promise<Usage> {
  const since = new Date(now.getTime() - DAY_MS);
  const exec = c.executor.toLowerCase();
  const creator = c.creator.toLowerCase();
  const sum = async (where: Parameters<Tx['pointClaim']['aggregate']>[0]['where']) =>
    ((await tx.pointClaim.aggregate({ where, _sum: { executorPoints: true } }))._sum.executorPoints ?? 0) / MOI_POINTS.execute;
  const freeSum = async (where: Parameters<Tx['pointClaim']['aggregate']>[0]['where']) =>
    ((await tx.pointClaim.aggregate({ where, _sum: { freePoints: true } }))._sum.freePoints ?? 0) / MOI_POINTS.execute;
  const creatorSum = async (where: Parameters<Tx['pointEvent']['aggregate']>[0]['where']) =>
    ((await tx.pointEvent.aggregate({ where, _sum: { points: true } }))._sum.points ?? 0) / MOI_POINTS.creatorExecute;
  const [executorUnits, executorCardUnits, executorFreeUnits, cardCreatorUnits, creatorUnits, bonus] = await Promise.all([
    sum({ executor: exec, createdAt: { gte: since } }),
    sum({ executor: exec, shortId: c.shortId, createdAt: { gte: since } }),
    freeSum({ executor: exec, createdAt: { gte: since } }),
    creatorSum({ shortId: c.shortId, reason: POINT_REASONS.creatorExecute, createdAt: { gte: since } }),
    creatorSum({ account: creator, reason: POINT_REASONS.creatorExecute, createdAt: { gte: since } }),
    tx.pointEvent.findFirst({ where: { shortId: c.shortId, reason: POINT_REASONS.cardCreate }, select: { id: true } }),
  ]);
  // Only needed when this card's bonus is still due and the creator is not JEBI-verified.
  let creatorBonusesToday = 0;
  let duplicateBonusPaid = false;
  if (!bonus && !c.legacyCard && !c.verifiedCreator) {
    creatorBonusesToday = await tx.pointEvent.count({
      where: { account: creator, reason: POINT_REASONS.cardCreate, points: { gt: 0 }, createdAt: { gte: since } },
    });
    const rows = await tx.blink.findMany({ where: { creator: { in: addressVariants(c.creator) } }, select: { shortId: true, template: true, params: true } });
    const self = rows.find((r) => r.shortId === c.shortId);
    if (self) {
      const sig = cardSignature(self.template, self.params);
      const twins = rows.filter((r) => r.shortId !== c.shortId && cardSignature(r.template, r.params) === sig).map((r) => r.shortId);
      if (twins.length) {
        duplicateBonusPaid = !!(await tx.pointEvent.findFirst({
          where: { shortId: { in: twins }, reason: POINT_REASONS.cardCreate, points: { gt: 0 } }, select: { id: true },
        }));
      }
    }
  }
  return { executorUnits, executorCardUnits, executorFreeUnits, cardCreatorUnits, creatorUnits, cardBonusPaid: !!bonus, creatorBonusesToday, duplicateBonusPaid };
}

/** Writes the claim and its credits atomically; a transaction already claimed (for any card) is 'already'. */
export async function recordClaim(db: PrismaClient, c: ClaimInput, limits: PointsLimits, now = new Date()): Promise<LedgerResult> {
  const txHash = c.txHash.toLowerCase();
  return withLock(db, 'points', async (tx) => {
    const prior = await tx.pointClaim.findUnique({ where: { txHash } });
    if (prior) {
      const rows = await tx.pointEvent.findMany({ where: { txHash } });
      return { status: 'already' as const, shortId: prior.shortId, credits: rows.map((r) => ({ account: r.account, reason: r.reason as Credit['reason'], points: r.points })) };
    }
    const requireX = pointsRequireX();
    let creditCreator = true;
    if (requireX) {
      const executor = await linkedAt(tx, c.executor.toLowerCase());
      if (!executor) throw new HttpError(403, X_LINK_REQUIRED);
      if (!c.minedAt || c.minedAt < executor.linkedAt) throw new HttpError(422, 'This transaction was mined before your wallet linked X.');
      const from = earnsFrom(executor);
      if (c.minedAt < from) throw new HttpError(403, xTooNew(from));
      const creator = await linkedAt(tx, c.creator.toLowerCase());
      creditCreator = !!creator && earnsFrom(creator) <= c.minedAt;
    }
    const d = decideCredits(c, await usage(tx, c, now), limits, creditCreator);
    const execPoints = d.credits.find((x) => x.reason === POINT_REASONS.execute)?.points ?? 0;
    await tx.pointClaim.create({ data: { txHash, shortId: c.shortId, executor: c.executor.toLowerCase(), chainId: c.chainId, free: c.free, executorPoints: execPoints, freePoints: d.freeUnits * MOI_POINTS.execute, createdAt: now } });
    d.credits.push(...await qualifyReferral(tx, { ...c, txHash }, execPoints, now, requireX));
    for (const cr of d.credits) {
      await tx.pointEvent.create({
        data: { ...cr, txHash: cr.reason === POINT_REASONS.cardCreate ? null : txHash, shortId: c.shortId, stage: c.stage, chainId: c.chainId, createdAt: now },
      });
    }
    return { status: 'credited' as const, credits: d.credits, capped: d.capped };
  });
}
