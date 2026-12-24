/** A software passkey and fakes for the passkey suites. Keys are made at runtime and thrown away. */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { encodePaymasterData, type RpcUserOperation } from '@jebi/core';
import type { Hex } from 'viem';
import type { PasskeyDevice } from '../src/app/_lib/passkey/device';
import type { ChainReads } from '../src/app/_lib/passkey/flow';
import { parseKey, toBase64Url, type Assertion, type PublicKey } from '../src/app/_lib/passkey/keys';
import type { SponsorService } from '../src/app/_lib/passkey/service';

export const RP = 'jebi.app';
export const ORIGIN = 'https://jebi.app';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest();
const hex = (b: Buffer) => `0x${b.toString('hex')}` as Hex;

export interface Tamper { rpId?: string; origin?: string; type?: string; flags?: number; challenge?: Hex; crossOrigin?: boolean }
export interface SoftPasskey { id: string; key: PublicKey; spki: ArrayBuffer; confirm(challenge: Hex, tamper?: Tamper): Assertion }

export function softPasskey(): SoftPasskey {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const key = parseKey(hex(Buffer.from(jwk.x, 'base64url')), hex(Buffer.from(jwk.y, 'base64url')))!;
  const id = toBase64Url(randomBytes(16));
  return {
    id, key, spki: new Uint8Array(publicKey.export({ format: 'der', type: 'spki' })).buffer,
    confirm(challenge, t = {}) {
      const authenticatorData = Buffer.concat([sha(t.rpId ?? RP), Buffer.from([t.flags ?? 0x1d]), Buffer.alloc(4)]);
      const clientDataJSON = JSON.stringify({
        type: t.type ?? 'webauthn.get', challenge: Buffer.from((t.challenge ?? challenge).slice(2), 'hex').toString('base64url'),
        origin: t.origin ?? ORIGIN, crossOrigin: t.crossOrigin ?? false,
      });
      return {
        credentialId: id, authenticatorData: new Uint8Array(authenticatorData), clientDataJSON,
        signature: new Uint8Array(sign('sha256', Buffer.concat([authenticatorData, sha(clientDataJSON)]), privateKey)),
      };
    },
  };
}

export const cancelled = () => Object.assign(new Error('closed'), { name: 'NotAllowedError' });
export const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), map: m };
};

export const NOW = 1_800_000_000;
export const PAYMASTER = '0x00000000000000000000000000000000000000f9' as Hex;
export const sponsorFields = (until = NOW + 120) => ({
  paymaster: PAYMASTER, paymasterData: encodePaymasterData(until, 0, `0x${'ab'.repeat(65)}`), paymasterVerificationGasLimit: '0xc350' as Hex, paymasterPostOpGasLimit: '0x0' as Hex,
});

/** A device holding `passkeys`; it answers prompts with the one asked for, or the first. */
export function fakeDevice(passkeys: SoftPasskey[]) {
  const log: { kind: 'create' | 'confirm'; challenge?: Hex; id?: string }[] = [];
  const device = {
    log, passkeys, handsOverKey: true, fail: null as Error | null, tamper: undefined as Tamper | undefined,
    before: undefined as (() => void) | undefined,
    async create() {
      log.push({ kind: 'create' as const });
      if (device.fail) throw device.fail;
      const p = softPasskey();
      passkeys.push(p);
      return { credentialId: p.id, key: device.handsOverKey ? p.key : null };
    },
    async confirm(challenge: Hex, id?: string) {
      log.push({ kind: 'confirm' as const, challenge, id });
      device.before?.();
      if (device.fail) throw device.fail;
      const p = id ? passkeys.find((x) => x.id === id) : passkeys[0];
      if (!p) throw cancelled();
      return p.confirm(challenge, device.tamper);
    },
  };
  return device satisfies PasskeyDevice;
}

/** The server's two routes, answering as docs say, over one small account state. */
export function fakeWorld() {
  const accounts = new Map<string, bigint>();
  const calls: string[] = [];
  const sent: RpcUserOperation[] = [];
  const world = {
    accounts, calls, sent, time: NOW, on: true,
    fail: {} as Partial<Record<keyof SponsorService | 'chain', unknown>>,
    statuses: [] as Awaited<ReturnType<SponsorService['status']>>[],
    status: { state: 'waiting' } as Awaited<ReturnType<SponsorService['status']>>,
    onSponsor: undefined as ((op: RpcUserOperation) => object) | undefined,
  };
  const step = (k: keyof SponsorService) => { calls.push(k); if (world.fail[k]) throw world.fail[k]; };
  const service: SponsorService = {
    async available() { step('available'); return world.on; },
    async fees() { step('fees'); return { maxFeePerGas: '0x1e8480', maxPriorityFeePerGas: '0xf4240' }; },
    async stub() { step('stub'); return sponsorFields(world.time + 120); },
    async estimate() { step('estimate'); return { preVerificationGas: '0xea60', verificationGasLimit: '0xc3500', callGasLimit: '0x186a0' }; },
    async sponsor(op) { step('sponsor'); return { ...sponsorFields(world.time + 120), ...world.onSponsor?.(op) }; },
    async send(op) { sent.push(op); step('send'); accounts.set(op.sender.toLowerCase(), BigInt(op.nonce) + 1n); },
    async status() { step('status'); return world.statuses.shift() ?? world.status; },
  };
  const read = () => { if (world.fail.chain) throw world.fail.chain; };
  const chain: ChainReads = {
    async deployed(a) { read(); return accounts.has(a.toLowerCase()); },
    async nonce(a) { read(); return accounts.get(a.toLowerCase()) ?? 0n; },
    async time() { read(); return world.time; },
  };
  return Object.assign(world, { service, chain });
}
