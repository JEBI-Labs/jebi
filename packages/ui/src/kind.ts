import { JEBI_DEPLOYMENTS, blockRegistry, blockUserParams, type CallGetResponse } from '@jebi/core';

/** The five photographs of the Rail system (design/img): one object per call type. */
export type CardPicture = 'chain' | 'mint' | 'name' | 'stamp' | 'tip';

export interface CardKind {
  picture: CardPicture;
  /** Sentence-case kind shown next to the tag glyph, e.g. "Chain call". */
  label: string;
}

// Categories without a photograph of their own borrow the closest object (no new art is invented).
const BY_CATEGORY: Record<string, CardKind> = {
  transfer: { picture: 'tip', label: 'Tip' },
  mint: { picture: 'mint', label: 'Mint' },
  identity: { picture: 'name', label: 'Name' },
  attest: { picture: 'stamp', label: 'Stamp' },
  swap: { picture: 'tip', label: 'Swap' },
  stake: { picture: 'tip', label: 'Stake' },
  bridge: { picture: 'chain', label: 'Bridge' },
  other: { picture: 'chain', label: 'Call' },
};

type StageLike = { blockId: string | null; blockName?: string; label?: string };

function kindOfStage(s: StageLike | undefined, fallbackText: string): CardKind {
  const block = s?.blockId ? blockRegistry.get(s.blockId) : undefined;
  if (block) {
    if (block.builtin === 'name') return BY_CATEGORY.identity;
    if (block.builtin === 'stamp') return BY_CATEGORY.attest;
    return BY_CATEGORY[block.category] ?? BY_CATEGORY.other;
  }
  const text = `${s?.blockId ?? ''} ${s?.blockName ?? ''} ${s?.label ?? ''} ${fallbackText}`.toLowerCase();
  if (/mint/.test(text)) return BY_CATEGORY.mint;
  if (/stamp|attest/.test(text)) return BY_CATEGORY.attest;
  if (/\bname\b|identity|\.jebi/.test(text)) return BY_CATEGORY.identity;
  if (/tip|transfer|send/.test(text)) return BY_CATEGORY.transfer;
  if (/swap|buy|sell/.test(text)) return BY_CATEGORY.swap;
  if (/bridge/.test(text)) return BY_CATEGORY.bridge;
  if (/stake|deposit|earn/.test(text)) return BY_CATEGORY.stake;
  return BY_CATEGORY.other;
}

/** Call type of a card from its stages: several stages are a chain call, one stage follows its block. */
export function cardKindOf(stages: readonly StageLike[] | undefined, fallbackText = ''): CardKind {
  if (stages && stages.length > 1) return { picture: 'chain', label: 'Chain call' };
  return kindOfStage(stages?.[0], fallbackText);
}

export function cardKind(meta: Pick<CallGetResponse, 'stages' | 'label' | 'title'>): CardKind {
  return cardKindOf(meta.stages, `${meta.label} ${meta.title}`);
}

function formatWei(wei: string): string {
  const v = BigInt(wei);
  const whole = v / 10n ** 18n;
  const frac = (v % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '').slice(0, 6);
  return frac ? `${whole}.${frac}` : `${whole}`;
}

type Cost = { kind: 'gas' } | { kind: 'any' } | { kind: 'eth' } | { kind: 'fixed'; wei: bigint } | { kind: 'token'; units: bigint };

function costOfBlock(blockId: string | null | undefined, userAmount: boolean): Cost {
  const block = blockId ? blockRegistry.get(blockId) : undefined;
  if (block?.value) {
    const v = block.value;
    if (v.source === 'fixed') return /^\d+$/.test(v.wei) && BigInt(v.wei) > 0n ? { kind: 'fixed', wei: BigInt(v.wei) } : { kind: 'gas' };
    if (v.source === 'user') return { kind: 'any' };
    return { kind: 'eth' };
  }
  // A price in dKRW (18 decimals), the only token a block takes a fixed amount of as its price.
  const price = block?.approvals?.find((a) => a.amount && a.token.toLowerCase() === JEBI_DEPLOYMENTS.demoKrw.toLowerCase());
  if (price) return { kind: 'token', units: BigInt(price.amount!) };
  const asksAmount = userAmount || (block ? blockUserParams(block).some((f) => /amount|value/i.test(f.name)) : false);
  return asksAmount ? { kind: 'any' } : { kind: 'gas' };
}

function costLabel(costs: Cost[]): string {
  if (costs.some((c) => c.kind === 'any')) return 'Any amount';
  if (costs.some((c) => c.kind === 'eth')) return 'ETH';
  const fixed = costs.reduce((sum, c) => (c.kind === 'fixed' ? sum + c.wei : sum), 0n);
  const krw = costs.reduce((sum, c) => (c.kind === 'token' ? sum + c.units : sum), 0n);
  const parts = [fixed > 0n && `${formatWei(fixed.toString())} ETH`, krw > 0n && `${(krw / 10n ** 18n).toLocaleString('en-US')} dKRW`].filter(Boolean);
  return parts.join(' + ') || 'Gas only';
}

/** The figure in the action's capsule: what the current stage asks the runner to send. */
export function cardAmount(meta: CallGetResponse): string {
  const stage = meta.stages?.[meta.stage ?? 0];
  const userAmount = (meta.links.calls[0]?.parameters ?? []).some((p) => /amount|value/i.test(p.name));
  return costLabel([costOfBlock(stage?.blockId, userAmount)]);
}

/** The same figure for several stages run in one confirmation. */
export function batchAmount(meta: CallGetResponse, stages: readonly number[]): string {
  return costLabel(stages.map((i) => costOfBlock(meta.stages?.[i]?.blockId, false)));
}

/** True when the icon is the JEBI mark every card gets by default (so it is not shown again). */
export function isDefaultIcon(icon: string | undefined): boolean {
  if (!icon) return true;
  return /\/card-icon\.(png|svg)(\?.*)?$/.test(icon) || /app-icon-1024\.png$/.test(icon) || icon.startsWith('data:image/svg+xml');
}

export function shortHex(value: string, head = 6, tail = 4): string {
  return value.length > head + tail + 1 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
}
