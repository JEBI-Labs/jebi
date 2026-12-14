/**
 * Card publishing proof (web audit C-2): a card's `creator` must have signed the card. The
 * Compose flows (site and extension) ask the connected wallet for an EIP-712 `PublishCard`
 * signature ("Sign to publish. No gas.") over the card's canonical content hash; POST /api/blinks
 * recomputes the hash from the body it received, checks the signature and stores both. Unsigned
 * creation is refused. Pure and shared by the browser and the server.
 */
import { getAddress, keccak256, stringToBytes } from 'viem';
import { CHAIN_ID } from './chain';
import { canonicalJson } from './onchain';

/** Exactly what is hashed: the fields of the POST /api/blinks body, as sent. */
export interface CardContent {
  template: string;
  creator: string;
  title: string;
  description: string;
  /** Absent = the site's default icon. */
  icon?: string;
  params: unknown;
  /** Unix seconds when the creator signed; the server accepts a short window around now. */
  issuedAt: number;
}

/** keccak256 of the canonical JSON of the content (keys sorted, creator lowercased, no icon = null). */
export function cardContentHash(c: CardContent): `0x${string}` {
  return keccak256(stringToBytes(canonicalJson({
    template: c.template,
    creator: c.creator.toLowerCase(),
    title: c.title,
    description: c.description,
    icon: c.icon ?? null,
    params: c.params ?? null,
    issuedAt: c.issuedAt,
  })));
}

export const CARD_PUBLISH_NOTICE = 'Sign to publish. No gas.';

export const CARD_PUBLISH_DOMAIN = { name: 'JEBI cards', version: '1', chainId: CHAIN_ID } as const;

export const CARD_PUBLISH_TYPES = {
  PublishCard: [
    { name: 'notice', type: 'string' },
    { name: 'title', type: 'string' },
    { name: 'creator', type: 'address' },
    { name: 'contentHash', type: 'bytes32' },
    { name: 'issuedAt', type: 'uint256' },
  ],
} as const;

/** The eth_signTypedData_v4 payload the creator signs to publish `content`. */
export function cardPublishTypedData(content: CardContent) {
  return {
    domain: CARD_PUBLISH_DOMAIN,
    types: CARD_PUBLISH_TYPES,
    primaryType: 'PublishCard' as const,
    message: {
      notice: CARD_PUBLISH_NOTICE,
      title: content.title,
      creator: getAddress(content.creator),
      contentHash: cardContentHash(content),
      issuedAt: BigInt(content.issuedAt),
    },
  };
}

/** How far `issuedAt` may lie from the server's clock (seconds): 15 minutes back, 5 ahead. */
export const CARD_PUBLISH_WINDOW = { past: 900, future: 300 } as const;

/**
 * Deleting a card: the creator signs an EIP-712 `DeleteCard` (same domain as publishing) naming
 * the card's short id. DELETE /api/blinks/{shortId} accepts it only from the stored creator,
 * within CARD_PUBLISH_WINDOW of `issuedAt`. Deleting is a one-way hide: the card stops listing and
 * running, its link explains it was deleted, and its creation bonus is withdrawn.
 */
export const CARD_DELETE_NOTICE = 'Sign to delete this card. No gas.';

export const CARD_DELETE_TYPES = {
  DeleteCard: [
    { name: 'notice', type: 'string' },
    { name: 'shortId', type: 'string' },
    { name: 'creator', type: 'address' },
    { name: 'issuedAt', type: 'uint256' },
  ],
} as const;

export interface CardDeletion {
  shortId: string;
  creator: string;
  /** Unix seconds when the creator signed. */
  issuedAt: number;
}

/** The eth_signTypedData_v4 payload the creator signs to delete a card. */
export function cardDeleteTypedData(d: CardDeletion) {
  return {
    domain: CARD_PUBLISH_DOMAIN,
    types: CARD_DELETE_TYPES,
    primaryType: 'DeleteCard' as const,
    message: {
      notice: CARD_DELETE_NOTICE,
      shortId: d.shortId,
      creator: getAddress(d.creator),
      issuedAt: BigInt(d.issuedAt),
    },
  };
}
