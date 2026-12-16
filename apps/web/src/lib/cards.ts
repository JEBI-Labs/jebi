import { getAddress, isAddress, recoverTypedDataAddress } from 'viem';
import {
  BlockError, CARD_PUBLISH_WINDOW, cardDeleteTypedData, cardPublishTypedData, resolveChainCard,
  type CardDeletion,
  type BlockRegistry, type CardContent, type RouterConfig, type StageSummary, type RegistryRecord,
} from '@jebi/core';
import { safeStageSummaries, FLOW_MAX_STAGES, FLOW_MIN_STAGES, TEMPLATES, type BlinkRow } from './call-logic';

export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** One entry of GET /api/cards. */
export interface CardListItem {
  shortId: string;
  url: string;
  title: string;
  description: string;
  icon: string;
  creator: string;
  /** The creator is a JEBI Partner (JEBI_VERIFIED_CREATORS). Absent = not a partner. */
  creatorPartner?: boolean;
  template: string;
  stages: StageSummary[];
  createdAt: string;
  /** Runs of the card, as every surface counts them (lib/card-runs.ts). */
  executions: number;
}

export function toCardListItem(
  blink: BlinkRow & { createdAt: Date }, executions: number,
  opts: { baseUrl: string; router?: RouterConfig; routerV2?: RouterConfig; registry?: BlockRegistry; onchain?: Map<string, RegistryRecord>; partners?: ReadonlySet<string> },
): CardListItem {
  return {
    shortId: blink.shortId,
    url: `${opts.baseUrl}/b/${blink.shortId}`,
    title: blink.title,
    description: blink.description,
    icon: blink.icon,
    creator: blink.creator,
    ...(opts.partners?.has(blink.creator.toLowerCase()) ? { creatorPartner: true } : {}),
    template: blink.template,
    stages: safeStageSummaries(blink, opts),
    createdAt: blink.createdAt.toISOString(),
    executions,
  };
}

/** Parses a `limit` query param: default, clamped to [1, max]; non-numbers → error. */
export function parseLimit(raw: string | null, def: number, max: number): number {
  if (raw === null || raw === '') return def;
  if (!/^\d+$/.test(raw)) throw new Error('invalid limit');
  return Math.min(Math.max(Number(raw), 1), max);
}

/** All spellings a stored creator address may have (rows store whatever was posted). */
export function addressVariants(address: string): string[] {
  const lower = address.toLowerCase();
  const out = new Set([address, lower]);
  if (isAddress(lower)) out.add(getAddress(lower));
  return [...out];
}

/**
 * Shape-checks a legacy 'flow' definition, so a card that could never render is refused at
 * creation. The POST path re-validates every value through the builders.
 */
export function flowError(params: unknown): string | null {
  const stages = (params as { stages?: unknown } | null)?.stages;
  if (!Array.isArray(stages) || stages.length < FLOW_MIN_STAGES || stages.length > FLOW_MAX_STAGES) {
    return `flow needs ${FLOW_MIN_STAGES}-${FLOW_MAX_STAGES} stages`;
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  for (const [i, entry] of stages.entries()) {
    const at = `stage ${i + 1}`;
    const stage = (entry ?? {}) as { kind?: unknown; params?: Record<string, unknown> };
    const p = stage.params ?? {};
    switch (stage.kind) {
      case 'transfer':
        if (!ADDRESS_RE.test(str(p.recipient))) return `bad recipient in ${at}`;
        if (p.token && !ADDRESS_RE.test(str(p.token))) return `bad token in ${at}`;
        break;
      case 'mint':
        if (!ADDRESS_RE.test(str(p.nftContract))) return `bad nftContract in ${at}`;
        break;
      case 'stamp':
        if (!str(p.eventId) || str(p.eventId).length > 256) return `bad eventId in ${at}`;
        break;
      case 'name':
        if (!ADDRESS_RE.test(str(p.registrar))) return `bad registrar in ${at}`;
        break;
      default:
        return `bad kind in ${at}`;
    }
  }
  return null;
}

export const CARD_LIMITS = { title: 80, description: 280, label: 40 } as const;

/** The fields POST /api/blinks accepts; anything else is refused (web audit C-1). */
const CREATE_FIELDS = new Set(['template', 'creator', 'title', 'description', 'icon', 'params', 'issuedAt', 'signature']);

export type CreateCardResult =
  | { ok: true; data: { template: string; creator: string; title: string; description: string; icon: string; params: unknown }; content: CardContent; signature: `0x${string}` }
  | { ok: false; error: string };

const PRESET_RE = /^\/img\/cards\/[a-z0-9-]{1,40}\.(?:jpg|jpeg|png|webp)$/;
const UPLOAD_RE = /^\/api\/images\/[A-Za-z0-9_-]{16,32}$/;
const DEFAULT_ICONS = new Set(['/card-icon.png', '/card-icon.svg']);
/**
 * The JEBI site's public origins: the site, its API alias, the www redirect and the Render service.
 * The same list the card renderer trusts for pictures (@jebi/ui DEFAULT_IMAGE_ORIGINS; test/images.test.ts).
 */
export const JEBI_ORIGINS = ['https://jebi.app', 'https://www.jebi.app', 'https://api.jebi.app', 'https://jebi-app.onrender.com'];

/**
 * A card icon must be one of this site's pictures (web audit C-1): https (http only when the site
 * itself runs on http://localhost), this site's origin, and a preset (/img/cards/…), an upload
 * (/api/images/<id>, whose existence the route checks) or the default icon. null = refused.
 */
export function normaliseIcon(icon: unknown, baseUrl: string): string | null {
  const site = new URL(baseUrl);
  if (icon === undefined || icon === null || icon === '') return `${site.origin}/card-icon.png`;
  if (typeof icon !== 'string' || icon.length > 300) return null;
  let u: URL;
  try { u = new URL(icon); } catch { return null; }
  const localHttp = site.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(site.hostname);
  if (u.protocol !== 'https:' && !(localHttp && u.protocol === 'http:')) return null;
  if ((u.origin !== site.origin && !JEBI_ORIGINS.includes(u.origin)) || u.search || u.hash || u.username || u.password) return null;
  if (!PRESET_RE.test(u.pathname) && !UPLOAD_RE.test(u.pathname) && !DEFAULT_ICONS.has(u.pathname)) return null;
  // Stored on this site's own origin, so an upload's existence check (ownImageId) always applies.
  return `${site.origin}${u.pathname}`;
}

const text = (v: unknown, max: number, name: string): string | { error: string } => {
  if (typeof v !== 'string') return { error: `${name} must be a string` };
  const t = v.trim();
  if (!t) return { error: `missing ${name}` };
  if (t.length > max) return { error: `${name} must be at most ${max} characters` };
  // No control characters (newlines in a description are fine).
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t)) return { error: `${name} contains control characters` };
  return t;
};

/**
 * Validates a POST /api/blinks body strictly (web audit C-1, C-2, C-4): only registry ('chain')
 * cards can be created through the public endpoint — the legacy templates are read-only now (their
 * parameters were never fully validated, and ERC-20 transfers assumed 18 decimals). Types and
 * lengths are checked, unknown fields refused, the icon must be this site's picture, and the body
 * must carry the creator's `issuedAt` + `signature` (checked by the route: verifyCardSignature).
 */
export function validateCreateCard(body: unknown, opts: { baseUrl: string; registry?: BlockRegistry }): CreateCardResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid body' };
  const b = body as Record<string, unknown>;
  const unknown = Object.keys(b).find((k) => !CREATE_FIELDS.has(k));
  if (unknown) return { ok: false, error: `unknown field ${unknown.slice(0, 40)}` };
  if (!TEMPLATES.includes(b.template as (typeof TEMPLATES)[number])) return { ok: false, error: 'bad template' };
  if (b.template !== 'chain') return { ok: false, error: 'legacy templates can no longer be created: compose a card from registry blocks (template "chain")' };
  if (typeof b.creator !== 'string' || !ADDRESS_RE.test(b.creator)) return { ok: false, error: 'bad creator' };
  const title = text(b.title, CARD_LIMITS.title, 'title');
  if (typeof title !== 'string') return { ok: false, error: title.error };
  const description = text(b.description, CARD_LIMITS.description, 'description');
  if (typeof description !== 'string') return { ok: false, error: description.error };
  if (b.title !== title || b.description !== description) return { ok: false, error: 'title and description must be sent trimmed' };
  const icon = normaliseIcon(b.icon, opts.baseUrl);
  if (!icon) return { ok: false, error: 'icon must be one of this site\'s card pictures (a preset or an upload), or left out' };
  if (!Number.isSafeInteger(b.issuedAt)) return { ok: false, error: 'missing issuedAt: sign the card to publish it' };
  if (typeof b.signature !== 'string' || !/^0x[0-9a-fA-F]{130,2048}$/.test(b.signature)) return { ok: false, error: 'missing signature: sign the card to publish it' };
  const stages = (b.params as { stages?: unknown } | null)?.stages;
  if (!b.params || typeof b.params !== 'object' || Array.isArray(b.params) || Object.keys(b.params).some((k) => k !== 'stages')) {
    return { ok: false, error: 'params must be { stages: [...] }' };
  }
  if (Array.isArray(stages)) {
    for (const [i, s] of stages.entries()) {
      if (!s || typeof s !== 'object' || Array.isArray(s)) return { ok: false, error: `stage ${i + 1}: must be an object` };
      const extra = Object.keys(s).find((k) => !['blockId', 'params', 'label'].includes(k));
      if (extra) return { ok: false, error: `stage ${i + 1}: unknown field ${extra.slice(0, 40)}` };
      const label = (s as { label?: unknown }).label;
      if (label !== undefined && (typeof label !== 'string' || label.trim().length > CARD_LIMITS.label)) {
        return { ok: false, error: `stage ${i + 1}: label must be a string of at most ${CARD_LIMITS.label} characters` };
      }
      const p = (s as { params?: unknown }).params;
      if (p !== undefined && (typeof p !== 'object' || p === null || Array.isArray(p) || Object.values(p).some((v) => typeof v !== 'string' || v.length > 256))) {
        return { ok: false, error: `stage ${i + 1}: params must be strings of at most 256 characters` };
      }
    }
  }
  let stored: unknown;
  try {
    stored = resolveChainCard(b.params, opts.registry);
  } catch (e) {
    if (e instanceof BlockError) return { ok: false, error: e.message };
    throw e;
  }
  const content: CardContent = {
    template: 'chain', creator: b.creator, title, description,
    ...(b.icon === undefined || b.icon === null || b.icon === '' ? {} : { icon: b.icon as string }),
    params: b.params, issuedAt: b.issuedAt as number,
  };
  return {
    ok: true,
    data: { template: 'chain', creator: b.creator.toLowerCase(), title, description, icon, params: stored },
    content, signature: b.signature as `0x${string}`,
  };
}

/**
 * Checks the creator's PublishCard signature over the content hash, and the issue window. EOAs are
 * recovered locally; anything else goes to `verifyOnChain` (ERC-1271 / EIP-7702 accounts).
 */
export async function verifyCardSignature(
  content: CardContent, signature: `0x${string}`, nowSeconds: number,
  verifyOnChain?: (args: ReturnType<typeof cardPublishTypedData> & { address: `0x${string}`; signature: `0x${string}` }) => Promise<boolean>,
): Promise<string | null> {
  if (content.issuedAt < nowSeconds - CARD_PUBLISH_WINDOW.past || content.issuedAt > nowSeconds + CARD_PUBLISH_WINDOW.future) {
    return 'the signature has expired: sign the card again';
  }
  const typed = cardPublishTypedData(content);
  try {
    const signer = await recoverTypedDataAddress({ ...typed, signature });
    if (signer.toLowerCase() === content.creator.toLowerCase()) return null;
  } catch { /* not a plain ECDSA signature: maybe a contract account */ }
  if (verifyOnChain) {
    try {
      if (await verifyOnChain({ ...typed, address: content.creator as `0x${string}`, signature })) return null;
    } catch { /* invalid */ }
  }
  return 'the signature is not the creator\'s: sign the card with the creator wallet';
}

/**
 * Checks a DeleteCard signature: within the publish window of `issuedAt`, by `d.creator` (an EOA,
 * else a contract account through `verifyOnChain`). Returns an error message, or null when valid.
 */
export async function verifyCardDeleteSignature(
  d: CardDeletion, signature: `0x${string}`, nowSeconds: number,
  verifyOnChain?: (args: ReturnType<typeof cardDeleteTypedData> & { address: `0x${string}`; signature: `0x${string}` }) => Promise<boolean>,
): Promise<string | null> {
  if (d.issuedAt < nowSeconds - CARD_PUBLISH_WINDOW.past || d.issuedAt > nowSeconds + CARD_PUBLISH_WINDOW.future) {
    return 'the signature has expired: sign again';
  }
  const typed = cardDeleteTypedData(d);
  try {
    const signer = await recoverTypedDataAddress({ ...typed, signature });
    if (signer.toLowerCase() === d.creator.toLowerCase()) return null;
  } catch { /* not a plain ECDSA signature: maybe a contract account */ }
  if (verifyOnChain) {
    try {
      if (await verifyOnChain({ ...typed, address: d.creator as `0x${string}`, signature })) return null;
    } catch { /* invalid */ }
  }
  return 'only the card\'s creator can delete it: sign with the creator wallet';
}
