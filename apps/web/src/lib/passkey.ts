/**
 * Whether the card page offers "Continue with a passkey" (JEBI_PASSKEY). Version 1 runs cards of
 * exactly one free block that JEBI may sponsor; the paymaster's own policy decides again on every run.
 */
import type { CallGetResponse } from '@jebi/core';
import { cardCall } from '@/app/_lib/passkey/operation';
import type { PasskeyOfferInfo } from '@/app/_lib/passkey/offer';
import type { BlinkRow } from './call-logic';
import { baseUrl, CONFIG, demoAttestations, stampSchemaUid } from './server-config';
import { deriveSponsoredCall } from './sponsor';

const ANYONE = '0x00000000000000000000000000000000000000aa' as const;

/** The browser's own derivation of the call and the server's must both exist and agree. */
export function passkeyRunnable(blink: BlinkRow, meta: CallGetResponse): boolean {
  try {
    const call = cardCall(meta, ANYONE);
    if (!call) return false;
    const { tx } = deriveSponsoredCall(blink, 0, ANYONE, {}, { postOpts: { baseUrl, stampSchemaUid, demoAttestations }, now: () => BigInt(Math.floor(Date.now() / 1000)) });
    return tx.to.toLowerCase() === call.target.toLowerCase() && tx.data.toLowerCase() === call.data.toLowerCase();
  } catch {
    return false;
  }
}

export function passkeyOffer(blink: BlinkRow, meta: CallGetResponse): PasskeyOfferInfo | undefined {
  return CONFIG.passkey ? { rpId: CONFIG.passkey.rpId, runnable: passkeyRunnable(blink, meta) } : undefined;
}
