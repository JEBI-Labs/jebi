import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { CHAIN_ID, MOI_PROGRAM, POINT_REASONS } from '@jebi/core';
import { HttpError } from './http';
import { missionPeriods, type MoiProgramState, type ReferralAction } from './moi-program';
import type { Credit } from './points';
import { withLock, type Tx } from './reservation';
import { earnsFrom, linkedAt, pointsRequireX, X_LINK_REQUIRED } from './x-identity';

function earlierPaidRun(store: Pick<Tx, 'pointClaim'>, account: string) {
  return store.pointClaim.findFirst({
    where: { executor: account, chainId: CHAIN_ID, free: false, executorPoints: { gt: 0 } },
    select: { txHash: true },
  });
}

export async function readMoiProgram(db: PrismaClient, account: string, now = new Date()): Promise<MoiProgramState> {
  const { day, week, nextDay, nextWeek } = missionPeriods(now);
  const where = { executor: account, chainId: CHAIN_ID, executorPoints: { gt: 0 } };
  const [daily, weekly, code, accepted, pending, qualified, rewarded, prior, identity, firstRun, firstCreatorRun] = await db.$transaction([
    db.pointClaim.count({ where: { ...where, createdAt: { gte: day, lt: nextDay } } }),
    db.pointClaim.count({ where: { ...where, createdAt: { gte: week, lt: nextWeek } } }),
    db.referralCode.findUnique({ where: { account }, select: { code: true } }),
    db.referral.findUnique({ where: { invitee: account }, select: { qualifiedAt: true } }),
    db.referral.count({ where: { inviter: account, qualifiedAt: null } }),
    db.referral.aggregate({ where: { inviter: account, qualifiedAt: { not: null } }, _count: { _all: true }, _sum: { inviterPoints: true } }),
    db.referral.count({ where: { inviter: account, inviterPoints: { gt: 0 } } }),
    earlierPaidRun(db, account),
    linkedAt(db, account),
    db.pointClaim.findFirst({ where, select: { txHash: true } }),
    db.pointEvent.findFirst({ where: { account, chainId: CHAIN_ID, reason: POINT_REASONS.creatorExecute, points: { gt: 0 } }, select: { id: true } }),
  ], { isolationLevel: 'RepeatableRead' });
  return {
    xLinked: !!identity,
    xEarnsFrom: identity && earnsFrom(identity) > now ? earnsFrom(identity).toISOString() : null,
    milestones: { firstRun: !!firstRun, firstCreatorRun: !!firstCreatorRun },
    daily: { runs: daily, resetsAt: nextDay.toISOString() },
    weekly: { runs: weekly, resetsAt: nextWeek.toISOString() },
    referral: {
      code: code?.code ?? null,
      status: accepted ? (accepted.qualifiedAt ? 'qualified' : 'pending') : prior ? 'ineligible' : 'available',
      pending, qualified: qualified._count._all, rewarded, earned: qualified._sum.inviterPoints ?? 0,
    },
  };
}

/** An accepted invite and an execution claim use the same lock so neither can overtake the other. */
export function applyReferralAction(db: PrismaClient, account: string, action: ReferralAction, code: string) {
  return withLock(db, 'points', async (tx) => {
    const requireX = pointsRequireX();
    if (requireX && !await linkedAt(tx, account)) throw new HttpError(403, X_LINK_REQUIRED);
    if (action === 'create-code') {
      return tx.referralCode.upsert({ where: { account }, create: { account, code: randomBytes(8).toString('hex') }, update: {}, select: { code: true } });
    }
    const owner = await tx.referralCode.findUnique({ where: { code }, select: { account: true } });
    if (!owner) throw new HttpError(404, 'Invite code not found.');
    if (owner.account === account) throw new HttpError(400, 'You cannot use your own invite code.');
    if (requireX && !await linkedAt(tx, owner.account)) throw new HttpError(409, 'The inviter must link X before you can accept this invite.');
    const accepted = await tx.referral.findUnique({ where: { invitee: account }, select: { inviter: true } });
    if (accepted?.inviter === owner.account) return { accepted: true };
    if (accepted) throw new HttpError(409, 'This wallet has already accepted an invite.');
    if (await earlierPaidRun(tx, account)) throw new HttpError(409, 'Accept an invite before your first credited value-moving GIWA run.');
    await tx.referral.create({ data: { invitee: account, inviter: owner.account, createdAt: new Date() } });
    return { accepted: true };
  });
}

/** Called only for a new receipt under the points ledger lock, with the wallet and block time verified. */
export async function qualifyReferral(tx: Tx, claim: {
  executor: string; creator: string; chainId: number; free: boolean;
  minedAt?: Date; txHash: string;
}, executorPoints: number, now: Date, requireX = false): Promise<Credit[]> {
  const invitee = claim.executor.toLowerCase();
  if (claim.chainId !== CHAIN_ID || claim.free || executorPoints <= 0 || !claim.minedAt || claim.creator.toLowerCase() === invitee) return [];
  const referral = await tx.referral.findUnique({ where: { invitee } });
  if (!referral || referral.qualifiedAt || claim.minedAt < referral.createdAt) return [];
  let inviterPoints: number = MOI_PROGRAM.inviterBonus;
  const inviter = await linkedAt(tx, referral.inviter);
  const inviterVerified = !!inviter && earnsFrom(inviter) <= claim.minedAt;
  if (requireX && !inviterVerified) return [];
  if (!requireX) {
    const rewarded = await tx.referral.count({ where: { inviter: referral.inviter, inviterPoints: { gt: 0 } } });
    if (rewarded >= MOI_PROGRAM.walletOnlyReferralLimit) {
      const guest = await linkedAt(tx, invitee);
      if (!inviterVerified || !guest || earnsFrom(guest) > claim.minedAt) inviterPoints = 0;
    }
  }
  await tx.referral.update({ where: { invitee }, data: { qualifiedAt: now, qualifyingTxHash: claim.txHash, inviterPoints } });
  const credits: Credit[] = [{ account: invitee, reason: POINT_REASONS.referralInvitee, points: MOI_PROGRAM.inviteeBonus }];
  if (inviterPoints) credits.push({ account: referral.inviter, reason: POINT_REASONS.referralInviter, points: inviterPoints });
  return credits;
}
