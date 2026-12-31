/**
 * The won price of one ETH for the dKRW block (docs/demo-cards.md): Binance's ETH/USDT times Upbit's
 * KRW/USDT, checked against Upbit's own KRW/ETH, signed for JebiDemoKRW by the KProof gates' signer.
 * No price, or two sources that disagree, means no transaction: never an old or a guessed price.
 */
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { encodeKrwRate, krwRateTypedData } from '@jebi/core';
import { logEvent } from './log';
import { CONFIG } from './server-config';

/** Binance's public market data host: no key, and no regional block. */
const ETH_USDT_URL = 'https://data-api.binance.vision/api/v3/ticker/price?symbol=ETHUSDT';
const UPBIT_URL = 'https://api.upbit.com/v1/ticker?markets=KRW-USDT,KRW-ETH';
const CACHE_MS = 20_000;
/** The contract refuses a price signed for more than 15 minutes. */
const TTL_SECONDS = 600;
/** The two ways to the same price may differ this much (USDT's premium on Upbit moves both alike). */
const MAX_GAP = 0.03;

export interface KrwRate { krwPerEth: bigint; ethUsdt: number; krwUsdt: number; encoded: Hex }

let cached: { at: number; krwPerEth: number; ethUsdt: number; krwUsdt: number } | null = null;
export const clearKrwRateCache = () => { cached = null; };

async function read(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
const positive = (v: unknown, what: string) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`no ${what}`);
  return n;
};

async function prices(now: number) {
  if (cached && now - cached.at < CACHE_MS) return cached;
  const [binance, upbit] = await Promise.all([read(ETH_USDT_URL), read(UPBIT_URL)]);
  const of = (market: string) => (Array.isArray(upbit) ? upbit.find((t) => t?.market === market)?.trade_price : undefined);
  const ethUsdt = positive((binance as { price?: unknown } | null)?.price, 'ETH/USDT');
  const krwUsdt = positive(of('KRW-USDT'), 'KRW/USDT');
  const krwEth = positive(of('KRW-ETH'), 'KRW/ETH');
  const krwPerEth = Math.floor(ethUsdt * krwUsdt);
  if (krwPerEth < 1 || Math.abs(krwPerEth / krwEth - 1) > MAX_GAP) throw new Error(`prices disagree: ${krwPerEth} and ${krwEth}`);
  cached = { at: now, krwPerEth, ethUsdt, krwUsdt };
  return cached;
}

/** The signed price, or null when it cannot be had (the card then says so, and nothing is built). */
export async function signedKrwRate(now = Date.now()): Promise<KrwRate | null> {
  const key = CONFIG.kproof?.signerKey;
  if (!key) return null;
  try {
    const p = await prices(now);
    const message = { krwPerEth: BigInt(p.krwPerEth), deadline: BigInt(Math.floor(now / 1000) + TTL_SECONDS) };
    const signature = await privateKeyToAccount(key).signTypedData(krwRateTypedData(message));
    return { krwPerEth: message.krwPerEth, ethUsdt: p.ethUsdt, krwUsdt: p.krwUsdt, encoded: encodeKrwRate({ ...message, signature }) };
  } catch (e) {
    logEvent('krw_rate', { problem: String((e as Error).message).slice(0, 200) }, 'error');
    return null;
  }
}
