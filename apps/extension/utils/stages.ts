import type { CallGetResponse, CallPostResponse, StageSummary, TxPayload } from '@jebi/core';
import { GIWA_ID } from './chains';

/**
 * Pure stage-sequencing logic for running a card: which chain a stage runs on, the order of
 * wallet sends, cross-chain waits, what to claim points for, and error classification.
 * The React runner (entrypoints/x.content/runner.tsx) only wires these to the wallet and the API.
 */

export const stageChainOf = (meta: Pick<CallGetResponse, 'chainId'>): number => meta.chainId ?? GIWA_ID;

/** Approvals first (in order), then the call itself; each gets the chain it must be sent on. */
export function plannedSends(res: Pick<CallPostResponse, 'transaction' | 'approvals'>, stageChain: number) {
  return [
    ...(res.approvals ?? []).map((tx) => ({ kind: 'approval' as const, tx, chainId: tx.chainId ?? stageChain })),
    { kind: 'call' as const, tx: res.transaction, chainId: res.transaction.chainId ?? stageChain },
  ];
}

/** Total wei the stage spends in value (gas excluded), for the up-front balance check. */
export function totalValue(txs: Array<Pick<TxPayload, 'value'>>): bigint {
  return txs.reduce((sum, t) => sum + BigInt(t.value || '0'), 0n);
}

/** Whether the stage after the current one runs on another chain — i.e. bridged funds will be in flight. */
export function upcomingCrossChain(meta: Pick<CallGetResponse, 'stages' | 'stage'>): { from: number; to: number } | null {
  const stages = meta.stages ?? [];
  const i = meta.stage ?? 0;
  const cur = stages[i];
  const nxt = stages[i + 1];
  return cur && nxt && cur.chainId !== nxt.chainId ? { from: cur.chainId, to: nxt.chainId } : null;
}

/** On advancing: the previous stage's chain when it differs from the new one (show the 1–3 minute notice). */
export function arrivingFrom(prev: Pick<CallGetResponse, 'chainId'>, next: Pick<CallGetResponse, 'chainId'>): number | null {
  const a = stageChainOf(prev);
  return stageChainOf(next) !== a ? a : null;
}

/** POST /api/points/claim names the stage only for multi-stage cards. */
export function claimStage(meta: Pick<CallGetResponse, 'stages' | 'stage'>): number | undefined {
  return (meta.stages?.length ?? 1) > 1 ? meta.stage ?? 0 : undefined;
}

/** Exponential-ish backoff for a 409 (receipt not yet indexed by the server's RPC). */
export const claimBackoffMs = (attempt: number) => 2000 * (attempt + 1);
export const CLAIM_ATTEMPTS = 6;

/** "Bridge → Wrap → Buy" for a card row; legacy single stages collapse to their label. */
export function stageSummaryText(stages: StageSummary[]): string {
  if (!stages.length) return 'Single call';
  if (stages.length === 1) return `${stages[0].label} · ${stages[0].projectName}`;
  return `${stages.length} stages · ${stages.map((s) => s.label).join(' → ')}`;
}

export const allBlocksVerified = (stages: StageSummary[]) => stages.length > 0 && stages.every((s) => s.projectVerified);

/** Fill `{param}` placeholders in a call href with the collected form values. */
export function fillHref(href: string, values: Record<string, string>): string {
  return href.replace(/\{(\w+)\}/g, (_m, name: string) => encodeURIComponent(values[name] ?? ''));
}

/** The background rebuilds the URL from its API base, so only the query string travels. */
export function searchOf(href: string): string {
  try {
    return new URL(href).search;
  } catch {
    const i = href.indexOf('?');
    return i === -1 ? '' : href.slice(i);
  }
}

// ---- error classification (mirrors apps/web _lib/errors.ts) ----------------------------

function errorText(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; cur && i < 8; i++) {
    const o = cur as { message?: string; shortMessage?: string; details?: string; name?: string };
    parts.push([o?.name, o?.shortMessage, o?.message, o?.details].filter(Boolean).join(' '));
    cur = (cur as { cause?: unknown }).cause;
  }
  return parts.join(' ') || String(err);
}

export const isInsufficientFunds = (err: unknown) =>
  /insufficient funds|exceeds the balance|InsufficientFundsError|gas required exceeds/i.test(errorText(err));

export const isChainMismatch = (err: unknown) =>
  /ChainMismatchError|does not match the target chain|chain mismatch|unrecognized chain|SwitchChainError|wrong network/i.test(errorText(err));

export const isNoWallet = (err: unknown) =>
  (err as { code?: number })?.code === -32050 || /No wallet found|MetaMask not found/i.test(errorText(err));

export function shortMessage(err: unknown): string {
  const first = err as { shortMessage?: string; message?: string } | undefined;
  const msg = first?.shortMessage ?? first?.message ?? String(err);
  return msg.split('\n')[0].slice(0, 240);
}

// ---- Send tab recipient parsing --------------------------------------------------------

export type RecipientInput =
  | { kind: 'address'; address: `0x${string}` }
  | { kind: 'name'; name: string; display: string }
  | { kind: 'invalid'; reason: string };

const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;

/**
 * An address, a `.jebi` name or an @handle. Handles map onto names the same way the tip
 * button does (lowercase, `_` → `-`); both then resolve through JebiNames.
 */
export function parseRecipient(input: string): RecipientInput {
  const raw = input.trim();
  if (!raw) return { kind: 'invalid', reason: 'Enter an address, a .jebi name or an @handle.' };
  if (/^0x[0-9a-fA-F]{40}$/.test(raw)) return { kind: 'address', address: raw as `0x${string}` };
  if (/^0x/i.test(raw)) return { kind: 'invalid', reason: 'That address is not 40 hex characters.' };
  if (raw.startsWith('@')) {
    const name = raw.slice(1).toLowerCase().replace(/_/g, '-');
    if (!/^[A-Za-z0-9_]{1,15}$/.test(raw.slice(1)) || !NAME_RE.test(name)) {
      return { kind: 'invalid', reason: 'That handle cannot map to a .jebi name.' };
    }
    return { kind: 'name', name, display: raw };
  }
  const name = raw.toLowerCase().replace(/\.jebi$/, '');
  if (!NAME_RE.test(name)) return { kind: 'invalid', reason: 'Names are 3–32 characters of a–z, 0–9 and hyphens.' };
  return { kind: 'name', name, display: `${name}.jebi` };
}

export const SEND_PRESETS = ['0.001', '0.005', '0.01', '0.05'] as const;
