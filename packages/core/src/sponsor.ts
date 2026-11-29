/**
 * Sponsored calls (JEBI_RELAYER_KEY): the user signs an EIP-712 `SponsoredCall` — no gas, no
 * transaction in their wallet — and the JEBI relayer sends the call and pays for it. Shared by the
 * card runner (to build what the wallet signs) and the server (to verify it).
 *
 * Domain (web audit S-4): version 2 binds every signature to ONE deployment. `verifyingContract` is
 * this deployment set's JebiRouter (contracts/deployments) and `salt` is derived from the serving
 * site's origin (`sponsorSalt`). The server hands its salt out with the eligibility answer
 * (`call.salt`), the runner signs over it, and the server only accepts its own salt — so a second
 * deployment that happens to share card ids can never replay a signature made for this one.
 */
import { keccak256, stringToBytes } from 'viem';
import { CHAIN_ID } from './chain';
import { JEBI_DEPLOYMENTS } from './deployments';

export const SPONSOR_DOMAIN_BASE = {
  name: 'JEBI', version: '2', chainId: CHAIN_ID, verifyingContract: JEBI_DEPLOYMENTS.router,
} as const;

/** The deployment salt: keccak256("JEBI sponsored call " + origin), origin without a trailing slash. */
export function sponsorSalt(origin: string): `0x${string}` {
  let o = origin.trim();
  try { o = new URL(o).origin; } catch { /* not a URL: hash it as given */ }
  return keccak256(stringToBytes(`JEBI sponsored call ${o}`));
}

export function sponsorDomain(salt: `0x${string}`) {
  return { ...SPONSOR_DOMAIN_BASE, salt } as const;
}

export const SPONSORED_CALL_TYPES = {
  SponsoredCall: [
    { name: 'card', type: 'string' },
    { name: 'stage', type: 'uint256' },
    { name: 'account', type: 'address' },
    { name: 'target', type: 'address' },
    { name: 'dataHash', type: 'bytes32' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export interface SponsoredCallMessage {
  /** The card's shortId. */
  card: string;
  stage: bigint;
  account: `0x${string}`;
  target: `0x${string}`;
  /** keccak256 of the calldata the relayer will send. */
  dataHash: `0x${string}`;
  nonce: bigint;
  /** Unix seconds. */
  deadline: bigint;
}

/** The full eth_signTypedData_v4 payload for a sponsored call, bound to one deployment's salt. */
export function sponsoredCallTypedData(message: SponsoredCallMessage, salt: `0x${string}`) {
  return {
    domain: sponsorDomain(salt),
    types: SPONSORED_CALL_TYPES,
    primaryType: 'SponsoredCall' as const,
    message,
  };
}

export function calldataHash(data: `0x${string}`): `0x${string}` {
  return keccak256(data);
}

/** A random 64-bit nonce (single use per account, enforced by the server). */
export function randomSponsorNonce(): bigint {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return bytes.reduce((n, b) => (n << 8n) | BigInt(b), 0n);
}
