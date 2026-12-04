import { CHAIN_ID } from '@jebi/core';

export const INVITE_CODE_RE = /^[0-9a-f]{16}$/;
export const SIGNATURE_MAX_AGE_SECONDS = 300;
export type ReferralAction = 'create-code' | 'accept-code';

export function referralMessage(origin: string, account: string, action: ReferralAction, code: string, issuedAt: number) {
  return [
    'JEBI MOI referral',
    `Site: ${origin}`,
    `Wallet: ${account.toLowerCase()}`,
    `Network: GIWA Sepolia (${CHAIN_ID})`,
    action === 'create-code' ? 'Action: Create my invite code' : `Action: Accept invite code ${code}`,
    `Issued at: ${new Date(issuedAt * 1000).toISOString()}`,
  ].join('\n');
}

export function missionPeriods(now: Date) {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  const week = new Date(day);
  week.setUTCDate(week.getUTCDate() - (week.getUTCDay() + 6) % 7);
  const nextDay = new Date(day);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const nextWeek = new Date(week);
  nextWeek.setUTCDate(nextWeek.getUTCDate() + 7);
  return { day, week, nextDay, nextWeek };
}

export type ReferralStatus = 'available' | 'pending' | 'qualified' | 'ineligible';

/** Keep one achieved milestone in view and always offer further goals. */
export function referralGoals(rewarded: number): number[] {
  const initial = [1, 3, 5, 10, 25, 50, 100];
  const next = initial.findIndex((goal) => goal > rewarded);
  if (next < 0) {
    const recent = Math.floor(rewarded / 50) * 50;
    return [recent, recent + 50, recent + 100, recent + 150];
  }
  const first = Math.max(0, next - 1);
  return [...initial, 150, 200].slice(first, first + 4);
}

/** A linked X account earns MOI only once the X account itself is this old. */
export const X_MIN_ACCOUNT_AGE_DAYS = 30;

export interface MoiProgramState {
  xLinked: boolean;
  /** Set while the linked X account is too new to earn: the moment it starts earning (ISO). */
  xEarnsFrom?: string | null;
  milestones: { firstRun: boolean; firstCreatorRun: boolean };
  daily: { runs: number; resetsAt: string };
  weekly: { runs: number; resetsAt: string };
  referral: { code: string | null; status: ReferralStatus; pending: number; qualified: number; rewarded: number; earned: number };
}
