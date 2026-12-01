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

export interface MoiProgramState {
  xLinked: boolean;
  milestones: { firstRun: boolean; firstCreatorRun: boolean };
  daily: { runs: number; resetsAt: string };
  weekly: { runs: number; resetsAt: string };
  referral: { code: string | null; status: ReferralStatus; pending: number; qualified: number; rewarded: number; earned: number };
}
