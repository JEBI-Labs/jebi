/**
 * The EntryPoint v0.9 half of the sponsorship policy: GIWA smart accounts (passkey or address
 * owners) and nothing else. Everything about the CALL, the fees, the cost and DOJANG is the shared
 * policy in userop.ts; this file only says which accounts qualify and how much gas they may ask for.
 *
 * `sender` must be one of:
 *  - deployed: code is exactly the factory's ERC-1967 proxy AND its implementation slot is exactly the
 *    known GIWASmartAccount (accounts can upgrade themselves, so the slot is read every time);
 *  - not deployed yet: no code, `factory` is exactly GIWASmartAccountFactory, `factoryData` is exactly
 *    createAccount(owners, salt) in canonical encoding, and the address it creates is `sender`.
 * The nonce must be the account's current one, so nothing is signed that could not run now.
 */
import type { Hex } from 'viem';
import {
  ENTRY_POINT_V09, GIWA_ACCOUNT_FACTORY, MAX_NEW_ACCOUNT_OWNERS, decodeCreateAccountStrict, giwaAccountAddress,
  isAccountOwner, isGiwaAccountImplementation, isGiwaAccountProxy, type RpcUserOperation,
} from '@jebi/core';
import type { GasCaps, UserOpProfile } from './userop';

/**
 * Caps for one operation (measurements: docs/contracts.md). For a new one-passkey account GIWA's
 * public bundler estimates 350,640 verification gas and 69,183 call gas; creating the account is
 * about 230,000 of that.
 */
export const USEROP_CAPS_V09: GasCaps = {
  /** The same sponsorable call as on v0.8. */
  callGasLimit: 200_000n,
  /** Account creation + WebAuthn check. GIWA's official SDK always asks for at least 800k. */
  verificationGasLimit: 800_000n,
  /** WebAuthn signatures and factory data are longer than on v0.8: about 60k today. */
  preVerificationGas: 150_000n,
  minPreVerificationGas: 45_000n,
  /** JebiPaymasterV09.validatePaymasterUserOp (one ecrecover). */
  paymasterVerificationGasLimit: 50_000n,
  paymasterPostOpGasLimit: 0n,
};

const no = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const present = (h: unknown) => !!h && h !== '0x';

/** Nonces are (key: 192 bits ‖ sequence: 64 bits). */
export const nonceKey = (nonce: Hex): bigint => BigInt(nonce) >> 64n;

export const V09_PROFILE: UserOpProfile = {
  version: 'v0.9',
  entryPoint: ENTRY_POINT_V09,
  account: 'GIWASmartAccount',
  caps: USEROP_CAPS_V09,
  paymasterVerificationGas: USEROP_CAPS_V09.paymasterVerificationGasLimit,
  checkInit(op: RpcUserOperation) {
    if (!present(op.factory)) return present(op.factoryData) ? no('factoryData without factory') : null;
    if (String(op.factory).toLowerCase() !== GIWA_ACCOUNT_FACTORY.toLowerCase()) return no(`factory must be GIWASmartAccountFactory ${GIWA_ACCOUNT_FACTORY}`);
    const create = decodeCreateAccountStrict(op.factoryData);
    if (!create) return no('factoryData must be exactly createAccount(owners, salt)');
    if (create.owners.length === 0 || create.owners.length > MAX_NEW_ACCOUNT_OWNERS) return no(`a sponsored new account has 1 to ${MAX_NEW_ACCOUNT_OWNERS} owners`);
    if (!create.owners.every(isAccountOwner)) return no('an owner is a 64-byte public key or a 32-byte non-zero address');
    if (giwaAccountAddress(create.owners, create.salt).toLowerCase() !== op.sender.toLowerCase()) return no('sender is not the account these owners and salt create');
    return null;
  },
  async checkAccount(op, deps) {
    if (!deps.getImplementationSlot || !deps.getNonce) return no('could not read the sender account; try again');
    let code: Hex | undefined, slot: Hex | undefined, nonce: bigint;
    try {
      [code, slot, nonce] = await Promise.all([deps.getCode(op.sender), deps.getImplementationSlot(op.sender), deps.getNonce(op.sender, nonceKey(op.nonce))]);
    } catch {
      return no('could not read the sender account; try again');
    }
    const deployed = !!code && code !== '0x';
    if (deployed && present(op.factory)) return no('the account exists already: leave out factory and factoryData');
    if (!deployed && !present(op.factory)) return no('the account does not exist yet: send factory and factoryData');
    if (deployed && !(isGiwaAccountProxy(code) && isGiwaAccountImplementation(slot))) return no('sender must be a GIWASmartAccount with the original implementation');
    if (nonce !== BigInt(op.nonce)) return no(`nonce is not the account's current nonce (0x${nonce.toString(16)})`);
    return null;
  },
};
