/**
 * Passkey public keys, from the browser's answers. Pure, so every rule is unit-tested.
 *
 * Why no server record: a browser gives a passkey's public key only when the passkey is made, and the
 * account address comes from that key. But an ECDSA signature gives its key back: one signature leaves
 * two possible keys, a second one leaves exactly one. So the account is found again from the passkey
 * itself (docs/web.md "Passkey accounts"), nothing has to be saved before a run, and there is no
 * database row that anyone could write first, change or lose.
 */
import { p256 } from "@noble/curves/p256";
import { bytesToHex, hexToBytes, sha256, stringToBytes, type Hex } from "viem";

/** The P-256 public key: what owns the account. */
export interface PublicKey { x: Hex; y: Hex }

/** One answer of navigator.credentials.get, as bytes. */
export interface Assertion {
  credentialId: string;
  authenticatorData: Uint8Array;
  clientDataJSON: string;
  /** DER, as authenticators return it. */
  signature: Uint8Array;
}

/** What a valid answer must be bound to. */
export interface AssertionContext { challenge: Hex; rpId: string; origin: string }

export class PasskeyMismatch extends Error {}

const FLAG_PRESENT = 0x01;
const FLAG_VERIFIED = 0x04;

export function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const word = (v: bigint): Hex => `0x${v.toString(16).padStart(64, "0")}`;
export const sameKey = (a: PublicKey, b: PublicKey) => a.x.toLowerCase() === b.x.toLowerCase() && a.y.toLowerCase() === b.y.toLowerCase();

/** A key that is a real point of the curve, or null. */
export function parseKey(x: unknown, y: unknown): PublicKey | null {
  if (typeof x !== "string" || typeof y !== "string" || !/^0x[0-9a-f]{64}$/i.test(x) || !/^0x[0-9a-f]{64}$/i.test(y)) return null;
  try {
    p256.ProjectivePoint.fromAffine({ x: BigInt(x), y: BigInt(y) }).assertValidity();
    return { x: x.toLowerCase() as Hex, y: y.toLowerCase() as Hex };
  } catch {
    return null;
  }
}

/** SPKI header of an uncompressed P-256 key (AuthenticatorAttestationResponse.getPublicKey()). */
const SPKI_P256 = "0x3059301306072a8648ce3d020106082a8648ce3d03010703420004";

export function keyFromSpki(spki: ArrayBuffer | null | undefined): PublicKey | null {
  if (!spki || spki.byteLength !== 91) return null;
  const hex = bytesToHex(new Uint8Array(spki));
  if (!hex.startsWith(SPKI_P256)) return null;
  return parseKey(`0x${hex.slice(-128, -64)}`, `0x${hex.slice(-64)}`);
}

/** The digest the authenticator signed: sha256(authenticatorData ‖ sha256(clientDataJSON)). */
function signedDigest(a: Assertion): Uint8Array {
  const clientHash = sha256(stringToBytes(a.clientDataJSON), "bytes");
  const all = new Uint8Array(a.authenticatorData.length + 32);
  all.set(a.authenticatorData);
  all.set(clientHash, a.authenticatorData.length);
  return sha256(all, "bytes");
}

/**
 * Throws unless the answer is for this challenge, this site and this page, with the user verified
 * (fingerprint, face or screen lock). The smart account checks less, so this is where it is enforced.
 */
export function checkAssertionContext(a: Assertion, ctx: AssertionContext): void {
  let c: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try { c = JSON.parse(a.clientDataJSON); } catch { throw new PasskeyMismatch("unreadable passkey answer"); }
  if (c.type !== "webauthn.get") throw new PasskeyMismatch("not a passkey confirmation");
  if (c.challenge !== toBase64Url(hexToBytes(ctx.challenge))) throw new PasskeyMismatch("the passkey confirmed something else");
  if (c.origin !== ctx.origin || c.crossOrigin === true) throw new PasskeyMismatch("the passkey answered for another site");
  const d = a.authenticatorData;
  if (d.length < 37 || bytesToHex(d.subarray(0, 32)) !== sha256(stringToBytes(ctx.rpId))) throw new PasskeyMismatch("the passkey belongs to another site");
  if (!(d[32] & FLAG_PRESENT) || !(d[32] & FLAG_VERIFIED)) throw new PasskeyMismatch("the device did not verify you");
}

/** r and s of the DER signature. */
export function signatureParts(a: Assertion): { r: Hex; s: Hex } {
  const sig = p256.Signature.fromDER(a.signature);
  return { r: word(sig.r), s: word(sig.s) };
}

/** Whether `key` made this signature. Both halves of `s` are accepted, as authenticators return either. */
export function signedBy(a: Assertion, key: PublicKey): boolean {
  try {
    const pub = hexToBytes(`0x04${key.x.slice(2)}${key.y.slice(2)}`);
    return p256.verify(p256.Signature.fromDER(a.signature), signedDigest(a), pub, { lowS: false, prehash: false });
  } catch {
    return false;
  }
}

/** Every public key this signature can come from: two in practice, the right one always among them. */
export function possibleKeys(a: Assertion): PublicKey[] {
  const digest = signedDigest(a);
  let sig: InstanceType<typeof p256.Signature>;
  try { sig = p256.Signature.fromDER(a.signature); } catch { return []; }
  const out: PublicKey[] = [];
  for (const bit of [0, 1, 2, 3]) {
    try {
      const point = sig.addRecoveryBit(bit).recoverPublicKey(digest).toAffine();
      const key = { x: word(point.x), y: word(point.y) };
      if (signedBy(a, key) && !out.some((k) => sameKey(k, key))) out.push(key);
    } catch { /* no point for this recovery bit */ }
  }
  return out;
}

/** The one key both lists share, or null. */
export function commonKey(a: readonly PublicKey[], b: readonly PublicKey[]): PublicKey | null {
  const both = a.filter((k) => b.some((other) => sameKey(k, other)));
  return both.length === 1 ? both[0] : null;
}
