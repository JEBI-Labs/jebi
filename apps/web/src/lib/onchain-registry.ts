/**
 * JEBI_REGISTRY — reads JebiRegistry for the `onchain` facts on blocks and card stages.
 * Off (undefined everywhere) when the variable is unset. Only CURATED records count (Verified and
 * Revoked under keccak256(slug), read page by page); proposals never feed trust marks.
 *
 * Records are cached for 60 s. When the chain read fails, the last good copy is used for at most
 * MAX_STALE_MS; after that, or with no copy at all, the reader FAILS CLOSED (web audit R-1): it
 * returns UnverifiableRegistryRecords, so every block reports `onchain.status = 'unverifiable'` and
 * no stage counts as verified. Cards still build and run; only the trust mark is withheld.
 */
import { isAddress } from 'viem';
import { readCuratedRegistryBlocks, UnverifiableRegistryRecords, type RegistryReadClient, type RegistryRecord } from '@jebi/core';
import { CONFIG, giwaClient } from './server-config';

export function parseRegistryAddress(raw: string | undefined): `0x${string}` | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  if (!isAddress(v)) throw new Error(`invalid JEBI_REGISTRY address: ${v}`);
  return v;
}

/** Validated once in lib/config.ts: a malformed JEBI_REGISTRY turns the registry off (logged), it never throws. */
export const registryAddress = CONFIG.registry;

export type RegistryRecords = Map<string, RegistryRecord>;

const TTL_MS = 60_000;
/** How long a copy may be served after the chain stopped answering. */
export const MAX_STALE_MS = 10 * 60_000;

/** A cached reader; exported as a factory so it can be unit-tested with a fake client and clock. */
export function createRecordCache(client: RegistryReadClient, address: `0x${string}` | undefined, now = () => Date.now()) {
  let cached: { at: number; records: RegistryRecords } | null = null;
  let inflight: Promise<RegistryRecords | undefined> | null = null;
  return async function records(): Promise<RegistryRecords | undefined> {
    if (!address) return undefined;
    if (cached && now() - cached.at < TTL_MS) return cached.records;
    inflight ??= (async () => {
      try {
        const all = await readCuratedRegistryBlocks(client, address);
        cached = { at: now(), records: new Map(all.map((r) => [r.slug, r])) };
        return cached.records;
      } catch {
        if (cached && now() - cached.at < MAX_STALE_MS) return cached.records;
        return new UnverifiableRegistryRecords();
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };
}

/** Registry records for this process (undefined when JEBI_REGISTRY is unset). */
export const registryRecords = createRecordCache(giwaClient as unknown as RegistryReadClient, registryAddress);
