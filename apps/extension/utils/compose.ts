import { getTypesForEIP712Domain, isAddress, serializeTypedData } from 'viem';
import { cardDeleteTypedData, cardPublishTypedData, pickerOptions, type ArgSpec, type BlockInfo, type CardContent, type OnchainBlockInfo, type ParamField, type StageSummary } from '@jebi/core';
import { GIWA_ID } from './chains';

/**
 * Pure composer logic for the panel's Compose tab: block facts, field validation (a mirror of
 * the site's composer, which mirrors the API's param coercion), quick starts, earnings copy and
 * the POST /api/blinks body. No DOM, no network — unit-tested in test/compose.test.ts.
 */

export const MAX_STAGES = 5;
export const MAX_LABEL = 40;
export const MAX_TITLE = 80;

/** MOI point values, mirrored from @jebi/core MOI_POINTS (the API is the source of truth). */
export const POINTS = { create: 20, execute: 10, creatorExecute: 5 } as const;

/**
 * Commission terms of the production router (JebiRouter, JEBI_FEE_BPS=100, creatorShareBps 7000).
 * The registry API does not say whether the server routes; these are only used for the
 * "what you earn" copy, and a published card's own metadata carries the real terms.
 */
export const COMMISSION = { feeBps: 100, creatorShareBps: 7000 } as const;

/** A registry block plus the facts the composer derives from it. */
export interface ComposerBlock extends BlockInfo {
  /** JEBI_REGISTRY on the server: the block's JebiRegistry record (absent when the flag is off). */
  onchain?: OnchainBlockInfo;
  routed: boolean;
  referral: boolean;
  gated: boolean;
  needsApproval: boolean;
}

function passesCreatorAddress(args: ArgSpec[]): boolean {
  return args.some(
    (a) =>
      a.source === 'creatorAddress' ||
      (a.source === 'tuple' && passesCreatorAddress(a.components)) ||
      (a.source === 'array' && passesCreatorAddress(a.items)),
  );
}

export function toComposerBlock(info: BlockInfo & { onchain?: OnchainBlockInfo }): ComposerBlock {
  return {
    ...info,
    // Mirrors @jebi/core isRouted() for a configured router.
    routed: info.routable && info.chainId === GIWA_ID && !info.builtin,
    referral:
      passesCreatorAddress(info.args ?? []) || /creator (is|is set as) the referrer|referrer/i.test(info.description),
    gated: info.builtin === 'name' || /DOJANG[- ]verified (first|wallets only)|must be DOJANG/i.test(info.description),
    needsApproval: (info.approvals?.length ?? 0) > 0,
  };
}

/**
 * The block's on-chain registry record in words, as the site's registry page says it; null when
 * the API sent no record (JEBI_REGISTRY unset or the chain unreadable).
 */
export function onchainText(info: OnchainBlockInfo | undefined): { text: string; good: boolean } | null {
  if (!info || typeof info.registered !== 'boolean') return null;
  const text = !info.registered ? 'Not on chain'
    : info.status !== 'verified' ? `On chain: ${info.status}`
      : info.specHashMatches ? 'Verified on chain' : 'On chain, definition differs';
  return { text, good: info.registered && info.status === 'verified' && info.specHashMatches };
}

const DECIMAL_RE = /^\d+(\.\d+)?$/;
const HEX_RE = /^0x(?:[0-9a-fA-F]{2})*$/;

/** Same rules and messages as the site's composer. Returns null when the value is acceptable. */
export function validateField(f: ParamField, input: string): string | null {
  const raw = input.trim() === '' && f.default !== undefined ? f.default : input.trim();
  if (raw === '') return `${f.label} is required.`;
  const picks = pickerOptions(f);
  if (picks && !picks.some((o) => (f.kind === 'address' ? o.value.toLowerCase() === raw.toLowerCase() : o.value === raw))) {
    return 'Choose one of the listed options.';
  }
  switch (f.kind) {
    case 'address':
      return isAddress(raw) ? null : 'Enter a valid 0x address (40 hex characters).';
    case 'string': {
      const min = f.minLength ?? 1;
      const max = f.maxLength ?? 256;
      if (raw.length < min || raw.length > max) return `Must be ${min}–${max} characters.`;
      if (f.pattern && !new RegExp(`^(?:${f.pattern})$`).test(raw)) return 'This value is not in the required format.';
      return null;
    }
    case 'bool':
      return raw === 'true' || raw === 'false' ? null : 'Choose yes or no.';
    case 'hex':
      return HEX_RE.test(raw) ? null : 'Enter 0x-prefixed hex bytes.';
    case 'integer':
      if (!/^\d+$/.test(raw)) return 'Enter a whole number.';
      if (BigInt(raw) === 0n && !f.allowZero) return 'Must be greater than zero.';
      return null;
    case 'amount': {
      if (!DECIMAL_RE.test(raw)) return 'Enter a number such as 0.01.';
      const decimals = f.decimals ?? 18;
      if ((raw.split('.')[1] ?? '').length > decimals) return `At most ${decimals} decimal places.`;
      if (!f.allowZero && Number(raw) === 0) return 'Must be greater than zero.';
      return null;
    }
  }
  return null;
}

export function fieldHint(f: ParamField): string | undefined {
  const parts: string[] = [];
  if (f.kind === 'amount') parts.push(`Up to ${f.decimals ?? 18} decimals.`);
  if (f.kind === 'string' && f.pattern) parts.push(`${f.minLength ?? 1}–${f.maxLength ?? 256} characters.`);
  if (f.default !== undefined) parts.push(`Leave empty for ${f.default}.`);
  return parts.join(' ') || undefined;
}

export interface StageDraft {
  uid: number;
  blockId: string;
  label: string;
  params: Record<string, string>;
}

export interface CardDraft {
  title: string;
  description: string;
  icon: string;
  stages: StageDraft[];
}

export type DraftErrors = Record<string, string>;

/** Field-keyed errors: `stages`, `title`, `description`, `icon`, `s{uid}.{param}`, `s{uid}.label`. */
export function validateDraft(draft: CardDraft, byId: Map<string, ComposerBlock>): DraftErrors {
  const e: DraftErrors = {};
  if (draft.stages.length === 0) e.stages = 'Add at least one block.';
  if (draft.stages.length > MAX_STAGES) e.stages = `A card has at most ${MAX_STAGES} stages.`;
  for (const s of draft.stages) {
    const b = byId.get(s.blockId);
    if (!b) {
      e[`s${s.uid}.block`] = `Unknown block ${s.blockId}.`;
      continue;
    }
    for (const f of b.creatorParams) {
      const msg = validateField(f, s.params[f.name] ?? '');
      if (msg) e[`s${s.uid}.${f.name}`] = msg;
    }
    if (s.label.trim().length > MAX_LABEL) e[`s${s.uid}.label`] = `At most ${MAX_LABEL} characters.`;
  }
  const title = draft.title.trim();
  if (!title) e.title = 'Give your card a title.';
  else if (title.length > MAX_TITLE) e.title = `Keep the title under ${MAX_TITLE} characters.`;
  if (!draft.description.trim()) e.description = 'Add a one-line description of what the card does.';
  const icon = draft.icon.trim();
  if (icon && !/^https:\/\/\S+$|^http:\/\/localhost\S*$/.test(icon)) {
    e.icon = 'Use an https:// image URL, or leave it empty for the default icon.';
  }
  return e;
}

/** POST /api/blinks body for a chain card. Empty optional params are left out (the API applies defaults). */
export function buildCreateBody(draft: CardDraft, byId: Map<string, ComposerBlock>, creator: string, defaultIcon: string) {
  return {
    template: 'chain' as const,
    creator,
    title: draft.title.trim(),
    description: draft.description.trim(),
    icon: draft.icon.trim() || defaultIcon,
    params: {
      stages: draft.stages.map((s) => {
        const b = byId.get(s.blockId);
        const params: Record<string, string> = {};
        for (const f of b?.creatorParams ?? []) {
          const v = (s.params[f.name] ?? '').trim();
          if (v !== '') params[f.name] = v;
        }
        return { blockId: s.blockId, params, ...(s.label.trim() ? { label: s.label.trim() } : {}) };
      }),
    },
  };
}

/** Maps the API's `stage N: message` error back onto that stage. */
export function stageErrorOf(message: string): { stage: number; message: string } | null {
  const m = /^stage (\d+): (.*)$/.exec(message);
  return m ? { stage: Number(m[1]) - 1, message: m[2] } : null;
}

export interface Preset {
  name: string;
  body: string;
  ids: string[];
}

/** The site's three quick starts, built from whichever blocks the registry has. */
export function quickStarts(blocks: ComposerBlock[]): Preset[] {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const has = (id: string) => byId.has(id);
  const list: Preset[] = [];
  if (has('jebi.eth.transfer')) list.push({ name: 'Tip jar', body: 'Followers send you ETH.', ids: ['jebi.eth.transfer'] });
  if (has('jebi.nft.mint')) list.push({ name: 'Free mint', body: 'One-tap GOURD NFT mint.', ids: ['jebi.nft.mint'] });
  const bridge = blocks.find((b) => b.category === 'bridge');
  const wrap = byId.get('giwa.weth.wrap');
  const buy = blocks.find((b) => b.category === 'swap' && b.referral);
  if (bridge && wrap && buy) {
    list.push({ name: 'Bridge, wrap, buy', body: `${bridge.project.name} bridge → WETH → ${buy.project.name}`, ids: [bridge.id, wrap.id, buy.id] });
  } else if (has('jebi.nft.mint') && has('jebi.eth.transfer')) {
    list.push({ name: 'Mint, then tip', body: 'A two-stage chain call.', ids: ['jebi.nft.mint', 'jebi.eth.transfer'] });
  }
  return list;
}

const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

/** "What you earn" lines beyond MOI points: commission-routed stages and referral blocks. */
export function earningLines(blocks: ComposerBlock[], commission = COMMISSION): string[] {
  const lines: string[] = [];
  const routed = blocks.filter((b) => b.routed);
  if (routed.length) {
    const effective = (commission.feeBps * commission.creatorShareBps) / 10_000;
    lines.push(
      `Commission on ${routed.map((b) => b.name).join(', ')}: a ${pct(commission.feeBps)} commission is included in what runners spend; ${pct(effective)} of the amount is yours through the JebiRouter.`,
    );
  }
  for (const b of blocks.filter((x) => x.referral)) {
    lines.push(`Referral on ${b.name}: your wallet is the referrer, so you earn ${b.project.name}'s referral share.`);
  }
  return [...new Set(lines)];
}

/** Notes shown on a stage while composing (earnings, gating, approvals, chain, bridge wait). */
export function stageNotes(b: ComposerBlock, prev?: ComposerBlock): Array<{ tone: 'earn' | 'info'; text: string }> {
  const notes: Array<{ tone: 'earn' | 'info'; text: string }> = [];
  if (b.routed) notes.push({ tone: 'earn', text: `You earn a share of the ${pct(COMMISSION.feeBps)} commission on ETH sent here.` });
  if (b.referral) notes.push({ tone: 'earn', text: `You are the referrer: ${b.project.name}'s referral share goes to your wallet.` });
  if (b.gated) notes.push({ tone: 'info', text: 'Runners need a Dojang-verified wallet for this block.' });
  if (b.needsApproval) notes.push({ tone: 'info', text: 'Runners approve the token first, then the call runs: two wallet prompts.' });
  if (b.chainId !== GIWA_ID) notes.push({ tone: 'info', text: 'Runs on Ethereum Sepolia: runners need ETH there.' });
  if (prev && prev.chainId !== b.chainId) {
    notes.push({ tone: 'info', text: 'Runners wait about 1–3 minutes for bridged funds before this stage. The card tells them.' });
  }
  return notes;
}

/** Local preview metadata for the composer, shaped like GET /api/calls. */
export function previewSummaries(stages: StageDraft[], byId: Map<string, ComposerBlock>): StageSummary[] {
  const total = stages.length;
  return stages.flatMap((s, index) => {
    const b = byId.get(s.blockId);
    if (!b) return [];
    return [{
      index, total, blockId: b.id, blockName: b.name, projectName: b.project.name,
      projectVerified: b.project.verified, chainId: b.chainId, label: s.label.trim() || b.label, routed: b.routed,
    }];
  });
}

/**
 * The signed publish request (web audit C-2): the body plus `issuedAt`, and the EIP-712 PublishCard
 * typed data the creator signs over its content hash, serialised for eth_signTypedData_v4 (the same
 * builder the site and the server use: @jebi/core cardPublishTypedData). "Sign to publish. No gas."
 */
export function signedCreateRequest(body: ReturnType<typeof buildCreateBody>, issuedAt: number) {
  const content: CardContent = { ...body, issuedAt };
  const typedData = cardPublishTypedData(content);
  const json = serializeTypedData({
    ...typedData,
    types: { EIP712Domain: getTypesForEIP712Domain({ domain: typedData.domain }), ...typedData.types },
  } as unknown as Parameters<typeof serializeTypedData>[0]);
  return { typedData, json, body: (signature: `0x${string}`) => ({ ...content, signature }) };
}

/** The DeleteCard typed data a creator signs to delete `shortId` (DELETE /api/blinks/{shortId}). */
export function signedDeleteRequest(shortId: string, creator: string, issuedAt: number) {
  const typedData = cardDeleteTypedData({ shortId, creator, issuedAt });
  const json = serializeTypedData({
    ...typedData,
    types: { EIP712Domain: getTypesForEIP712Domain({ domain: typedData.domain }), ...typedData.types },
  } as unknown as Parameters<typeof serializeTypedData>[0]);
  return { json, body: (signature: `0x${string}`) => ({ issuedAt, signature }) };
}
