import { cardHosts, cardLink, DEFAULT_API_BASE, hostOrigins } from '../../utils/hosts';
import { MARK_SVG } from './ui/brand';
import { flashblocksRpc } from '../../utils/flashblocks';

/** Build-time configuration of the content script (all of it baked in by WXT from .env). */

export const API_BASE = (import.meta.env.WXT_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');

/** Every host whose `/b/{id}` links are JEBI cards: the API host plus WXT_EXTRA_HOSTS. */
export const HOSTS = cardHosts(API_BASE, import.meta.env.WXT_EXTRA_HOSTS);

/** Origins whose /api/images/<id> card icons are generated card pictures (docs/images.md). */
export const IMAGE_ORIGINS = hostOrigins(HOSTS);

/** JebiNames registrar. Unset means MOI stays off — no tip buttons, and Send takes addresses only. */
export const JEBI_NAMES: string = import.meta.env.WXT_JEBI_NAMES ?? '';

/** WXT_FLASHBLOCKS_RPC: when set, a GIWA receipt from Flashblocks also counts as confirmed (display only). */
export const FLASHBLOCKS_ON = !!flashblocksRpc(import.meta.env.WXT_FLASHBLOCKS_RPC);

/** WXT_PAYMASTER_SERVICE_URL: ERC-7677 paymaster passed in wallet_sendCalls when the wallet offers it. Off when unset. */
export const PAYMASTER_SERVICE_URL: string | undefined = import.meta.env.WXT_PAYMASTER_SERVICE_URL || undefined;

export const SITE = {
  home: API_BASE,
  guide: `${API_BASE}/guide`,
  points: `${API_BASE}/points`,
  dashboard: `${API_BASE}/dashboard`,
  compose: `${API_BASE}/compose`,
  defaultIcon: `${API_BASE}/card-icon.png`,
  card: (shortId: string) => cardLink(API_BASE, shortId),
};

/**
 * The JEBI mark (design/logo/jebi-mark.svg) as a data URI — used where an <img> needs an icon
 * that X's CSP cannot block and that never depends on the network.
 */
export const MARK_DATA_URI = 'data:image/svg+xml;utf8,' + encodeURIComponent(MARK_SVG);
