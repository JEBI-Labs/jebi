/**
 * The JEBI relayer (JEBI_RELAYER_KEY, server secret): sends sponsored calls and, with
 * JEBI_PAYMASTER, the private bundler's handleOps — always through the single-writer transaction
 * manager (lib/relayer-tx.ts). Undefined everywhere when the key is unset or malformed.
 * The key is read once here and never logged or returned.
 */
import { privateKeyToAccount } from 'viem/accounts';
import { CONFIG } from './server-config';

export const relayerAccount = CONFIG.relayerKey ? privateKeyToAccount(CONFIG.relayerKey) : undefined;
export const sponsorPolicy = CONFIG.sponsor;

/** Lowercase relayer address, for the points claim (a tx from it is credited to its signer). */
export const relayerAddress = relayerAccount?.address.toLowerCase();
