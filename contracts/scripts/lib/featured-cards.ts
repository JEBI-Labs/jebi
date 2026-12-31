/**
 * The featured-card set (contracts/featured-cards.json) turned into what POST /api/blinks accepts:
 * the card content exactly as the compose page builds it (apps/web/src/app/compose/ComposeClient.tsx)
 * and the creator's EIP-712 PublishCard signature over it (@jebi/core card-proof). Pure, so the
 * payload is unit-tested against the API's own validation (apps/web/test/publish-featured.test.ts).
 */
import { getAddress, type Hex, type LocalAccount } from '../../../packages/core/node_modules/viem';
import { BlockError, blockRegistry, cardPublishTypedData, resolveChainCard, type CardContent } from '../../../packages/core/src/index';

/** The wallet JEBI publishes its featured cards from (the owner's decision, 2026-12-03). */
export const OFFICIAL_PUBLISHER = '0x18c9bC617aE03be5D877e49598c1485AE28EaC18';
/** The house photographs a card may use (@jebi/ui PRESETS). */
export const PICTURES = ['chain', 'mint', 'name', 'stamp', 'tip', 'seed', 'krw', 'airdrop', 'crew', 'meetup', 'whisky'] as const;
/** Replaced in a stage param by the publishing wallet's address. */
export const PUBLISHER_PLACEHOLDER = '$publisher';

export interface FeaturedCard {
  title: string;
  description: string;
  picture: (typeof PICTURES)[number];
  stages: { blockId: string; params?: Record<string, string>; label?: string }[];
}

/** The site's origin, without a trailing slash; http only for localhost. */
export function siteOrigin(raw: string | undefined): string {
  const u = new URL(raw?.trim() || 'https://jebi.app');
  const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('JEBI_SITE_URL must be https (http only for localhost)');
  return u.origin;
}

/** Shape and registry checks of the data file; throws with the card's position on the first problem. */
export function parseFeaturedCards(json: unknown): FeaturedCard[] {
  const cards = (json as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards) || !cards.length) throw new Error('featured-cards.json: "cards" must be a non-empty list');
  return cards.map((c, i) => {
    const at = `card ${i + 1}`;
    const card = c as FeaturedCard;
    if (typeof card.title !== 'string' || !card.title.trim() || card.title.trim().length > 80) throw new Error(`${at}: title must be 1-80 characters`);
    if (typeof card.description !== 'string' || !card.description.trim() || card.description.trim().length > 280) throw new Error(`${at}: description must be 1-280 characters`);
    if (!PICTURES.includes(card.picture)) throw new Error(`${at}: picture must be one of ${PICTURES.join(', ')}`);
    if (!Array.isArray(card.stages) || !card.stages.length) throw new Error(`${at}: stages must be a non-empty list`);
    for (const s of card.stages) {
      if (!blockRegistry.get(s.blockId)) throw new Error(`${at}: unknown block ${s.blockId}`);
    }
    return { title: card.title.trim(), description: card.description.trim(), picture: card.picture, stages: card.stages };
  });
}

/**
 * The content the creator signs, as the compose page sends it: trimmed text, the preset picture
 * on the site's origin, `params.stages` with only the block's creator params (placeholder filled).
 * Throws when the registry refuses the stages (the same resolveChainCard the API runs).
 */
export function buildContent(card: FeaturedCard, creator: string, origin: string, issuedAt: number): CardContent {
  const address = getAddress(creator);
  const stages = card.stages.map((s) => {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(s.params ?? {})) params[k] = v === PUBLISHER_PLACEHOLDER ? address : v;
    return { blockId: s.blockId, params, ...(s.label?.trim() ? { label: s.label.trim() } : {}) };
  });
  try {
    resolveChainCard({ stages });
  } catch (e) {
    if (e instanceof BlockError) throw new Error(`"${card.title}": ${e.message}`);
    throw e;
  }
  return {
    template: 'chain', creator: address, title: card.title.trim(), description: card.description.trim(),
    icon: `${origin}/img/cards/${card.picture}.jpg`, params: { stages }, issuedAt,
  };
}

/** The POST /api/blinks body: the content plus the creator's PublishCard signature (signed locally). */
export async function signedBody(content: CardContent, account: Pick<LocalAccount, 'signTypedData'>): Promise<CardContent & { signature: Hex }> {
  const signature = await account.signTypedData(cardPublishTypedData(content));
  return { ...content, signature };
}

/** "Already published": same title and the same blocks in the same order (GET /api/cards item). */
export function sameCard(item: { title: string; stages: { blockId?: string | null }[] }, card: FeaturedCard): boolean {
  return item.title.trim() === card.title.trim()
    && item.stages.map((s) => s.blockId ?? '').join(',') === card.stages.map((s) => s.blockId).join(',');
}

/** The env line for the hero, in fan order (ids that could not be published are left out). */
export function envLine(ids: (string | null)[]): string {
  return `JEBI_FEATURED_CARDS=${ids.filter((x): x is string => !!x).join(',')}`;
}
