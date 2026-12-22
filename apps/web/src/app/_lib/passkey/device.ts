/** The browser's passkey prompts. The rest of the passkey code only sees the plain results below. */
import { hexToBytes, type Hex } from "viem";
import { fromBase64Url, keyFromSpki, toBase64Url, type Assertion, type PublicKey } from "./keys";

export interface PasskeyDevice {
  /** Makes a new passkey (one prompt). `key` is null when this browser does not hand the key over. */
  create(signal?: AbortSignal): Promise<{ credentialId: string; key: PublicKey | null }>;
  /** Asks for a confirmation over `challenge` (one prompt); without an id the device offers a choice. */
  confirm(challenge: Hex, credentialId?: string, signal?: AbortSignal): Promise<Assertion>;
}

/** How long a prompt stays open. Shorter than the 120 s a sponsorship lasts. */
const PROMPT_MS = 60_000;

/** A closed, refused or timed-out prompt. Browsers do not say which, on purpose. */
export function isCancelled(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name;
  return name === "NotAllowedError" || name === "AbortError";
}

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && typeof window.PublicKeyCredential === "function" && !!navigator.credentials?.create;
}

export function browserDevice(rpId: string, now: () => Date = () => new Date()): PasskeyDevice {
  return {
    async create(signal) {
      const day = now().toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
      const name = `JEBI testnet account, ${day}`;
      const cred = (await navigator.credentials.create({
        signal,
        publicKey: {
          rp: { id: rpId, name: "JEBI" },
          // Random every time: the same id would overwrite an older passkey, and the account with it.
          user: { id: crypto.getRandomValues(new Uint8Array(32)), name, displayName: name },
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          pubKeyCredParams: [{ type: "public-key", alg: -7 }], // P-256, the only curve the account verifies
          authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
          attestation: "none",
          timeout: PROMPT_MS,
        },
      })) as PublicKeyCredential | null;
      if (!cred) throw new DOMException("no passkey", "NotAllowedError");
      const res = cred.response as AuthenticatorAttestationResponse;
      let key: PublicKey | null = null;
      // Missing in some browsers and password managers: the key then comes from signatures instead.
      try { key = keyFromSpki(res.getPublicKey?.()); } catch { /* same */ }
      return { credentialId: toBase64Url(new Uint8Array(cred.rawId)), key };
    },
    async confirm(challenge, credentialId, signal) {
      const cred = (await navigator.credentials.get({
        signal,
        publicKey: {
          rpId,
          challenge: Uint8Array.from(hexToBytes(challenge)),
          allowCredentials: credentialId ? [{ type: "public-key", id: fromBase64Url(credentialId) }] : [],
          userVerification: "required",
          timeout: PROMPT_MS,
        },
      })) as PublicKeyCredential | null;
      if (!cred) throw new DOMException("no passkey", "NotAllowedError");
      const res = cred.response as AuthenticatorAssertionResponse;
      return {
        credentialId: toBase64Url(new Uint8Array(cred.rawId)),
        authenticatorData: new Uint8Array(res.authenticatorData),
        clientDataJSON: new TextDecoder().decode(res.clientDataJSON),
        signature: new Uint8Array(res.signature),
      };
    },
  };
}
