/**
 * A software passkey for tests and local fork runs: a P-256 key made at runtime that signs the way a
 * WebAuthn authenticator does. Never use it for a real account; a real passkey lives in the device.
 * Plain Node (node:crypto), so Hardhat tests, vite-node scripts and vitest can all use it.
 */
import { createHash, generateKeyPairSync, sign as ecSign } from 'node:crypto';

const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const hex32 = (v: bigint) => `0x${v.toString(16).padStart(64, '0')}` as `0x${string}`;
const toHex = (b: Buffer) => `0x${b.toString('hex')}` as `0x${string}`;

/** solady WebAuthn.WebAuthnAuth, as GIWASmartAccount decodes it. */
export interface WebAuthnAuth {
  authenticatorData: `0x${string}`;
  clientDataJSON: string;
  challengeIndex: bigint;
  typeIndex: bigint;
  r: `0x${string}`;
  s: `0x${string}`;
}

export interface SoftwarePasskey {
  /** Public key: the 64-byte owner is abi.encode(x, y). */
  x: `0x${string}`;
  y: `0x${string}`;
  /** Signs a 32-byte challenge (the userOpHash). */
  sign(challenge: `0x${string}`): WebAuthnAuth;
}

export function createSoftwarePasskey(origin = 'https://jebi.app'): SoftwarePasskey {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const coordinate = (b64: string) => toHex(Buffer.from(b64, 'base64url'));
  return {
    x: coordinate(jwk.x),
    y: coordinate(jwk.y),
    sign(challenge) {
      const rpIdHash = createHash('sha256').update(new URL(origin).hostname).digest();
      // flags: user present + user verified; signature counter 0.
      const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([0x05]), Buffer.alloc(4)]);
      const encoded = Buffer.from(challenge.slice(2), 'hex').toString('base64url');
      const clientDataJSON = `{"type":"webauthn.get","challenge":"${encoded}","origin":"${origin}","crossOrigin":false}`;
      const signed = Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]);
      const raw = ecSign('sha256', signed, { key: privateKey, dsaEncoding: 'ieee-p1363' });
      let s = BigInt(toHex(raw.subarray(32)));
      if (s > P256_N / 2n) s = P256_N - s; // the account refuses high-s
      return {
        authenticatorData: toHex(authenticatorData),
        clientDataJSON,
        challengeIndex: BigInt(clientDataJSON.indexOf('"challenge"')),
        typeIndex: BigInt(clientDataJSON.indexOf('"type"')),
        r: toHex(raw.subarray(0, 32)),
        s: hex32(s),
      };
    },
  };
}
