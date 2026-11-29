/**
 * The live wiring of the relayer transaction manager: GIWA client (with timeout and fallback), the
 * relayer key as a local signer, and the Prisma store. Undefined when the relayer is off.
 */
import type { Hex } from 'viem';
import { CHAIN_ID } from '@jebi/core';
import { prisma } from './db';
import { CONFIG, giwaClient } from './server-config';
import { relayerAccount } from './relayer';
import { prismaRelayerDeps, prismaRelayerStore, reconcile, type QueueHealth, type RelayerChain, type RelayerDeps } from './relayer-tx';

export const relayerChain: RelayerChain = {
  chainId: CHAIN_ID,
  pendingNonce: (address) => giwaClient.getTransactionCount({ address, blockTag: 'pending' }),
  minedNonce: (address) => giwaClient.getTransactionCount({ address, blockTag: 'latest' }),
  baseFee: async () => (await giwaClient.getBlock({ blockTag: 'latest' })).baseFeePerGas ?? 0n,
  sendRaw: (serialized) => giwaClient.sendRawTransaction({ serializedTransaction: serialized }),
  receipt: async (hash) => {
    try {
      return (await giwaClient.getTransactionReceipt({ hash })).status;
    } catch (e) {
      if (/could not be found|not found/i.test(String((e as Error)?.message))) return null;
      throw e;
    }
  },
};

export const relayerDeps: RelayerDeps | undefined = relayerAccount
  ? prismaRelayerDeps(prisma, relayerChain, { address: relayerAccount.address as Hex, sign: (tx) => relayerAccount!.signTransaction(tx) }, CONFIG.relayerTx)
  : undefined;

/** Reconciles (bounded) and reports the queue; healthy = nothing stuck and room for more. */
export async function relayerQueue(): Promise<QueueHealth | undefined> {
  if (!relayerDeps || !relayerAccount) return undefined;
  await reconcile(relayerDeps).catch(() => {});
  return prismaRelayerStore(prisma).health(relayerAccount.address.toLowerCase(), new Date(), CONFIG.relayerTx.maxPending);
}
