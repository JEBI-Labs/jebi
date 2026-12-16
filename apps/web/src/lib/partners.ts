import { CONFIG } from './server-config';

/**
 * JEBI Partners: creators JEBI vetted itself (JEBI_VERIFIED_CREATORS), shown with their own badge
 * next to DOJANG and exempt from the creation bonus limits (lib/points-ledger.ts).
 */
export const partnerSet = (): ReadonlySet<string> => new Set(CONFIG.verifiedCreators);

export const isPartner = (address: string | null | undefined): boolean =>
  !!address && CONFIG.verifiedCreators.includes(address.toLowerCase());
