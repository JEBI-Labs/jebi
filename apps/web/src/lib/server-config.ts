import { createPublicClient, fallback, http, type PublicClient, type Transport } from 'viem';
import { sepolia } from 'viem/chains';
import { giwaSepolia, CHAIN_ID } from '@jebi/core';
import { loadConfig, type ServerConfig } from './config';
import { logEvent } from './log';

/**
 * Env-derived server configuration, validated once (lib/config.ts). A malformed value disables its
 * feature and is logged here, loudly, once per process — it never throws on import.
 */
const g = globalThis as unknown as { jebiConfig?: ServerConfig };
export const CONFIG: ServerConfig = g.jebiConfig ?? (g.jebiConfig = (() => {
  const c = loadConfig(process.env);
  for (const p of c.problems) logEvent('config_problem', { feature: p.feature, message: p.message }, 'error');
  return c;
})());

export const baseUrl = process.env.NEXT_PUBLIC_BASE_URL ?? 'http://localhost:3000';
export const demoAttestations: Record<string, `0x${string}`> = CONFIG.demoAttestations;
export const stampSchemaUid = CONFIG.stampSchemaUid;
/**
 * JebiRouter — THE commission router (contracts/deployments/giwa-sepolia.json). Undefined unless
 * JEBI_ROUTER is set (and valid); when set, routable stages go through `route` / `pay` and blocks
 * with a `tokenRoute` through `routeToken`. JEBI_FEE_BPS is the fee quoted and sent as `maxFeeBps`.
 */
export const router = CONFIG.router;
/**
 * @deprecated The token router is the same contract as `router`; kept so existing callers that
 * pass `routerV2` keep working. Always equal to `router`.
 */
export const routerV2 = router;

/** Canonical RPC with a timeout, then GIWA_RPC_FALLBACK (production-readiness: no single RPC). */
export function giwaTransport(): Transport {
  const opts = { timeout: CONFIG.rpc.timeoutMs, retryCount: 1 };
  const primary = http(CONFIG.rpc.giwa, opts);
  return CONFIG.rpc.fallback ? fallback([primary, http(CONFIG.rpc.fallback, opts)]) : primary;
}

export const giwaClient = createPublicClient({ chain: giwaSepolia, transport: giwaTransport() });

const clients = new Map<number, PublicClient>([[CHAIN_ID, giwaClient as PublicClient]]);
clients.set(sepolia.id, createPublicClient({ chain: sepolia, transport: http(CONFIG.rpc.sepolia, { timeout: CONFIG.rpc.timeoutMs, retryCount: 1 }) }) as PublicClient);

/** Public client for a block's chain (GIWA Sepolia, or Ethereum Sepolia for L1-side blocks). */
export function clientFor(chainId: number): PublicClient | undefined {
  return clients.get(chainId);
}

/** 'mode: insensitive' exists on Postgres only; SQLite LIKE is already case-insensitive for ASCII. */
export const insensitive: { mode?: 'insensitive' } =
  /^postgres(ql)?:/.test(process.env.DATABASE_URL ?? '') ? { mode: 'insensitive' } : {};
