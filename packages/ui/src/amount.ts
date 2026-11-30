// The amount a card asks for: which parameter it is, its unit, where its balance lives, the
// commission included in it and the preset chips. Pure functions, no React (packages/ui/test/amount.test.ts).
import {
  blockRegistry, blockUserParams, KNOWN_TOKEN_SYMBOLS, splitInclusive,
  type CallGetResponse, type CallParameter,
} from '@jebi/core';

/** Where a balance is read: native ETH on a chain (no token) or an ERC-20 on that chain. */
export interface AmountAsset {
  chainId: number;
  token?: `0x${string}`;
}

/** A parameter the card renders as an amount figure. */
export interface AmountField {
  /** Display unit ("USDC", "ETH"), or null when the card does not say. */
  unit: string | null;
  decimals: number;
  /** True when the amount is the ETH sent with the call. */
  native: boolean;
  /** Where the runner's balance of it is read; absent when it cannot be known. */
  asset?: AmountAsset;
  /**
   * The JEBI commission, when the card's metadata says so. It is included in the typed amount:
   * the figure is what the runner spends in total and the commission comes out of it.
   */
  fee?: { bps: number; mode: 'eth' | 'token' };
  required: boolean;
}

const GIWA_SEPOLIA = 91342;
const ETH_SEPOLIA = 11155111;

/** "Amount (USDC)" → "USDC"; "qDUO shares to cash out" → "qDUO" (a leading ticker-like word). */
export function labelUnit(label: string): string | null {
  const m = /\(([A-Za-z][A-Za-z0-9.]{0,9})\)\s*$/.exec(label);
  if (m) return m[1];
  const first = /^([a-z]?[A-Z][A-Z0-9]{1,8})\b/.exec(label.trim());
  return first ? first[1] : null;
}

export const assetKey = (a: AmountAsset): string => `${a.chainId}:${a.token ? a.token.toLowerCase() : 'eth'}`;

/**
 * Resolves a card parameter to an amount figure, or null when it is not an amount (a recipient,
 * a name…). Registry blocks say it exactly (unit, decimals, the token approved or routed); a
 * legacy stage falls back to the name test the card always used and the unit in the label.
 */
export function amountFieldOf(meta: CallGetResponse, stageIndex: number, param: CallParameter): AmountField | null {
  const stage = meta.stages?.[stageIndex];
  const chainId = stage?.chainId ?? meta.chainId ?? GIWA_SEPOLIA;
  const block = stage?.blockId ? blockRegistry.get(stage.blockId) : undefined;
  const isCurrent = stageIndex === (meta.stage ?? 0);
  const commission = isCurrent ? meta.commission : undefined;
  const required = param.required !== false;

  if (block) {
    const f = blockUserParams(block).find((p) => p.name === param.name);
    if (!f || f.kind !== 'amount') return null;
    const decimals = f.decimals ?? 18;
    const native = !!block.value && (block.value.source === 'user' || block.value.source === 'creator') && block.value.param === param.name;
    if (native) {
      return {
        unit: 'ETH', decimals: 18, native: true, asset: { chainId }, required,
        ...(commission && !commission.token ? { fee: { bps: commission.bps, mode: 'eth' as const } } : {}),
      };
    }
    const routed = block.tokenRoute?.amountParam === param.name ? block.tokenRoute : undefined;
    const token = routed?.tokenIn ?? block.approvals?.find((a) => a.amountParam === param.name)?.token;
    const unit = routed?.symbol ?? (token ? KNOWN_TOKEN_SYMBOLS[token.toLowerCase()] : undefined) ?? labelUnit(f.label) ?? null;
    const fee = commission?.token && token && commission.token.toLowerCase() === token.toLowerCase()
      ? { bps: commission.bps, mode: 'token' as const } : undefined;
    return { unit, decimals, native: false, required, ...(token ? { asset: { chainId, token } } : {}), ...(fee ? { fee } : {}) };
  }

  if (!/amount|value/i.test(param.name)) return null;
  const unit = labelUnit(param.label);
  const native = unit === 'ETH';
  return {
    unit, decimals: 18, native, required,
    ...(native ? { asset: { chainId } } : {}),
    ...(native && commission && !commission.token ? { fee: { bps: commission.bps, mode: 'eth' as const } } : {}),
  };
}

/** Parses a typed decimal into raw units; null when it is not a positive number in `decimals`. */
export function parseAmount(text: string, decimals: number): bigint | null {
  const s = text.trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) return null;
  const v = BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
  return v > 0n ? v : null;
}

/** Raw units → "50.5". Truncates (never rounds up) to `maxFrac` fractional digits. */
export function formatAmount(v: bigint, decimals: number, maxFrac = decimals): string {
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, '0').slice(0, Math.min(maxFrac, decimals)).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/**
 * What the runner spends in total: the typed amount itself. A typed amount includes the commission
 * (the server builds the call with the amount net of it), so nothing is added on top.
 */
export function totalOf(amount: bigint, _field?: Pick<AmountField, 'fee'>): bigint {
  return amount;
}

/** The commission included in a typed amount, with the router's rounding; 0 without a commission. */
export function includedFeeOf(amount: bigint, field: Pick<AmountField, 'fee'>): bigint {
  if (!field.fee || field.fee.bps <= 0) return 0n;
  return splitInclusive(amount, field.fee.bps, field.fee.mode).fee;
}

/** The capsule figure for a total: "50.5 USDC". Long fractions are cut to 8 digits and marked. */
export function formatTotal(total: bigint, field: Pick<AmountField, 'decimals' | 'unit'>): string {
  const full = formatAmount(total, field.decimals);
  const short = formatAmount(total, field.decimals, 8);
  return `${short === full ? '' : '~'}${short}${field.unit ? ` ${field.unit}` : ''}`;
}

/** The balance line: 4 decimals, more only when that would read as 0. */
export function formatBalance(balance: bigint, decimals: number): string {
  const four = formatAmount(balance, decimals, 4);
  if (four !== '0' || balance === 0n) return four;
  const six = formatAmount(balance, decimals, 6);
  return six === '0' ? '<0.000001' : six;
}

const ETH_LIKE = /^(t|w|s)?eth$/i;
const STABLE_LIKE = /usd|dai|eur|krw/i;

/**
 * The three preset chips under an amount: ETH (and WETH, tETH) 0.001 / 0.005 / 0.01; stable-like
 * tokens (6 decimals, or a USD-ish symbol) 10 / 50 / 100; anything else 1 / 10 / 100.
 */
export function amountPresets(field: Pick<AmountField, 'unit' | 'decimals' | 'native'>): string[] {
  if (field.native || (field.unit && ETH_LIKE.test(field.unit))) return ['0.001', '0.005', '0.01'];
  if (field.decimals === 6 || (field.unit && STABLE_LIKE.test(field.unit))) return ['10', '50', '100'];
  return ['1', '10', '100'];
}

/** ETH left for gas when Max fills a native amount: L1 Sepolia costs more than GIWA. */
export function gasHeadroom(chainId: number): bigint {
  return chainId === ETH_SEPOLIA ? 2_000_000_000_000_000n /* 0.002 */ : 200_000_000_000_000n /* 0.0002 */;
}

/**
 * The largest amount the balance covers. The commission is included in the amount, so a token's
 * Max is its whole balance, to the last unit. Native ETH keeps gas headroom back and is cut to 4
 * decimals so it reads as a figure. Null when nothing is spendable.
 */
export function maxAmount(balance: bigint, field: Pick<AmountField, 'decimals' | 'native' | 'asset'> & Partial<Pick<AmountField, 'fee'>>): bigint | null {
  let a = balance;
  if (field.native) {
    a -= gasHeadroom(field.asset?.chainId ?? GIWA_SEPOLIA);
    if (a <= 0n) return null;
    const keep = Math.min(field.decimals, 4);
    const step = 10n ** BigInt(field.decimals - keep);
    a -= a % step;
  }
  return a > 0n ? a : null;
}
