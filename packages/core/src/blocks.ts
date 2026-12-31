/**
 * Calls registry — blocks.
 *
 * A block is one whitelisted contract function, described declaratively (plain JSON-shaped
 * data) so a partner contract can be added by editing the seed file, not code. A card is an
 * ordered list of 1–5 stages, each pointing at a block plus the creator-filled params.
 *
 * Every value a block's call needs comes from exactly one source:
 *   fixed           — baked into the block (e.g. WETH address, fee tier)
 *   creator         — filled once when the card is composed (recipient, token, event id…)
 *   user            — typed on the card at execution time (amount, name…)
 *   account         — the executing wallet
 *   creatorAddress  — the card creator's wallet (referral / fee-recipient args)
 *   deadline        — now + N seconds, computed when the tx is built
 *   krwRate         — won per ETH, read and signed by JEBI's server when the tx is built (a `bytes`
 *                     arg of JebiDemoKRW, demo-cards.ts)
 *   quoted          — a minimum received, quoted live from the target's own view function when
 *                     the tx is built, less QUOTE_SLIPPAGE_BPS (see QuoteSpec)
 *   tuple / array   — a struct or array built from nested specs, in ABI order
 *   encoded         — a `bytes` arg that is itself abi.encode(...) of nested specs (a router
 *                     program: e.g. a Universal Router command input)
 *   choice          — a fixed value per option of a closed-list creator/user param (e.g. the
 *                     hook address of the pool the creator picked)
 */
import {
  encodeFunctionData, decodeFunctionResult, decodeAbiParameters, encodeAbiParameters, parseAbi, parseAbiParameters,
  parseUnits, isAddress, type AbiFunction, type AbiParameter,
} from 'viem';
import type { TxPayload } from './types';
import { buildRegisterNameTx, buildStampTx } from './builders';
import { textRuleServerError } from './text-rule';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const BLOCK_CATEGORIES = ['transfer', 'mint', 'swap', 'bridge', 'stake', 'identity', 'attest', 'other'] as const;
export type BlockCategory = (typeof BLOCK_CATEGORIES)[number];

/** Builtins are blocks whose calldata cannot be expressed declaratively; they reuse today's builders. */
export const BLOCK_BUILTINS = ['stamp', 'name'] as const;
export type BlockBuiltin = (typeof BLOCK_BUILTINS)[number];

/**
 * How a creator/user param string is parsed.
 *  ether          decimal amount, 18 decimals  ("0.05" → 5e16)
 *  { decimals }   decimal amount with N decimals (ERC-20 amounts)
 *  raw            non-negative integer string, used as-is
 *  string         UTF-8 text (minLength/maxLength/pattern apply)
 *  address        0x-prefixed 20-byte address
 *  hex            0x-prefixed bytes (exact length for bytesN)
 *  bool           "true" | "false"
 * When omitted, the unit is inferred from the ABI type (uint → raw, address → address, …).
 */
export type ParamUnit = 'ether' | 'raw' | 'string' | 'address' | 'hex' | 'bool' | { decimals: number };

/** A value filled by a person: the creator (at compose time) or the user (at execution time). */
export interface ParamSpec {
  /** Param key — the form field name and the `{placeholder}` in the call href. `[A-Za-z_]\w{0,31}`. */
  param: string;
  /** Human label for the input. */
  label: string;
  unit?: ParamUnit;
  /** Used when the submitted value is empty; without a default the param is required. */
  default?: string;
  /** Numeric units: allow 0 (otherwise values must be > 0). */
  allowZero?: boolean;
  /** String unit: length bounds (defaults 1 and 256) and an optional full-match regex source. */
  minLength?: number;
  maxLength?: number;
  /**
   * String unit: the most UTF-8 bytes the value may take, for contracts that bound `bytes(s).length`
   * (a Latin letter is 1 byte, a Korean character 3). Checked on top of minLength/maxLength.
   */
  maxBytes?: number;
  pattern?: string;
  placeholder?: string;
  /**
   * A closed list: the value must be one of these (addresses compared case-insensitively). The
   * composer shows a picker instead of a free text field.
   */
  options?: ParamOption[];
  /**
   * A live catalog that extends `options` at run time (see setLiveOptions): its values are
   * accepted too, and while it is loaded the composer offers the catalog's current picks first.
   * The static `options` stay accepted, so a card made from them never stops building.
   */
  optionsFrom?: string;
}

/**
 * One allowed value of a param with `options`. `retired`: still accepted (cards already made with
 * it keep working and explain themselves) but no longer offered to new cards.
 */
export interface ParamOption { value: string; label: string; retired?: boolean }

/**
 * A value of a live catalog (ParamSpec.optionsFrom). `retired`: accepted but not offered (e.g. a
 * curve that graduated or trades too little); its label may be empty. `routed`: the commission
 * router may call it.
 */
export interface LiveOption extends ParamOption { routed?: boolean }

// On globalThis: a Next.js server bundles this module more than once (instrumentation, each route),
// and they must all see the catalog the server loaded.
type LiveCatalog = { offered: LiveOption[]; all: LiveOption[]; byValue: Map<string, LiveOption> };
const liveCatalogs: Map<string, LiveCatalog> =
  ((globalThis as { __jebiLiveCatalogs?: Map<string, LiveCatalog> }).__jebiLiveCatalogs ??= new Map());

/**
 * Loads (or replaces) a live catalog. The server calls this with values it has verified on chain
 * (e.g. Ammora curves made by the Ammora factory). The offered values (not `retired`, with a label)
 * keep their order: that is the composer's order. The retired ones may be many (thousands): they
 * are only accepted, never listed in a form field (see mergedOptions), so they cost nothing in API
 * responses or block specs. An empty list unloads the catalog (the static options alone again).
 */
export function setLiveOptions(source: string, options: LiveOption[]): void {
  const valid = options.filter((o) => o && typeof o.value === 'string' && o.value
    && (o.retired === true || (typeof o.label === 'string' && o.label.trim())));
  const byValue = new Map<string, LiveOption>();
  for (const o of valid) if (!byValue.has(o.value.toLowerCase())) byValue.set(o.value.toLowerCase(), o);
  const all = [...byValue.values()];
  if (!all.length) { liveCatalogs.delete(source); return; }
  liveCatalogs.set(source, { offered: all.filter((o) => !o.retired), all, byValue });
}

/** The live catalog's values, offered and retired (empty until loaded). */
export function liveOptions(source: string): LiveOption[] {
  return liveCatalogs.get(source)?.all ?? [];
}

/** The live catalog's offered values, in order (empty until loaded). */
export function offeredLiveOptions(source: string): LiveOption[] {
  return liveCatalogs.get(source)?.offered ?? [];
}

/** One value of a live catalog (offered or only accepted), or undefined. */
export function liveOption(source: string, value: string): LiveOption | undefined {
  return liveCatalogs.get(source)?.byValue.get(value.toLowerCase());
}

/**
 * A param's listed values: the live catalog's offered ones (when it offers any) first, then the
 * static ones it does not offer, as retired. Values the catalog only accepts are not listed (they
 * may be thousands); coerceParam accepts them through liveOption.
 */
function mergedOptions(spec: Pick<ParamSpec, 'options' | 'optionsFrom'>): ParamOption[] | undefined {
  const own = spec.options?.map((x) => ({ ...x }));
  const live = spec.optionsFrom ? offeredLiveOptions(spec.optionsFrom) : [];
  if (!live.length) return own;
  const seen = new Set(live.map((o) => o.value.toLowerCase()));
  // A static value the catalog leaves out stays accepted, but the catalog decides what is offered.
  const rest = (own ?? []).filter((o) => !seen.has(o.value.toLowerCase())).map((o) => ({ ...o, retired: true }));
  return [...live.map(({ value, label }) => ({ value, label })), ...rest];
}

export type FixedValue = string | number | boolean | FixedValue[];

export type ArgSpec =
  | { source: 'fixed'; name?: string; value: FixedValue }
  | ({ source: 'creator' | 'user'; name?: string } & ParamSpec)
  | { source: 'account' | 'creatorAddress'; name?: string }
  | { source: 'deadline'; name?: string; seconds: number }
  | { source: 'quoted'; name?: string; quote: QuoteSpec }
  | { source: 'krwRate'; name?: string }
  | { source: 'tuple'; name?: string; components: ArgSpec[] }
  | { source: 'array'; name?: string; items: ArgSpec[] }
  | EncodedArgSpec
  | ChoiceArgSpec;

/**
 * A `bytes` arg whose value is `abi.encode(...)` of nested specs: `types` is the parameter list
 * (viem `parseAbiParameters` syntax, e.g. 'address currency, uint256 amount, bool payerIsUser'),
 * `args` one spec per parameter. Nests (an encoded arg may hold arrays of encoded args), so a
 * router program such as a Universal Router `execute` input can be written as data. A quoted
 * minimum may sit anywhere inside one (with an explicit `name`).
 */
export interface EncodedArgSpec { source: 'encoded'; name?: string; types: string; args: ArgSpec[] }

/**
 * A fixed value chosen by a closed-list param: `values` maps every option of `param` (a creator or
 * user param with static `options`, no live catalog) to the fixed value this arg takes for it.
 * Used where one pick decides several fields (a pool's token, hook and parameters).
 */
export interface ChoiceArgSpec { source: 'choice'; name?: string; param: string; values: Record<string, FixedValue> }

/** Where msg.value comes from. Param units may be 'ether' (default) or 'raw' (wei). */
export type ValueSpec =
  | { source: 'fixed'; wei: string }
  | ({ source: 'creator' | 'user' } & ParamSpec);

/**
 * The call target: a fixed address, an address the creator picks (e.g. a transfer recipient), or
 * one the runner picks on the card. A runner-picked target must be a closed list (`options`): the
 * runner may approve tokens to it, so it can never be a free address.
 */
export type TargetSpec = `0x${string}` | ({ source: 'creator' | 'user' } & ParamSpec);

export interface BlockProject {
  id: string;
  name: string;
  url?: string;
  icon?: string;
  verified: boolean;
}

/**
 * One ERC-20 approve sent before the block's call. The allowance comes from exactly one of
 * `amountParam` (a numeric creator/user param) or `amount` (a fixed raw integer string, for
 * blocks whose call amounts are fixed).
 */
export interface BlockApproval {
  /** ERC-20 token to approve. */
  token: `0x${string}`;
  /** Spender — a fixed address, or 'target' for the block's own target (e.g. a creator-picked pool). */
  spender: `0x${string}` | 'target';
  /** Name of a numeric creator/user param whose value is the allowance. */
  amountParam?: string;
  /** Fixed allowance in the token's raw units (decimal integer string). */
  amount?: string;
}

/**
 * Commission routing for a call that spends an ERC-20 (JebiRouter `routeToken`). Only used when
 * JEBI_ROUTER is configured; otherwise the block is built directly, exactly as without it.
 * The router pulls `amount + fee` of `tokenIn` from the user (who approves the router instead of
 * the target), approves the target for exactly `amount`, calls it, and returns to the user any
 * leftover `tokenIn` plus the balance gain of every `sweep` token (outputs the target pays to
 * msg.sender). Declare it only for a block proven to work with the router as msg.sender.
 */
export interface BlockTokenRoute {
  /** ERC-20 the call spends (the commission is taken in it). */
  tokenIn: `0x${string}`;
  /** Ticker for messages, e.g. 'tETH'. */
  symbol: string;
  /** Name of the numeric creator/user param that is the amount spent, **or** */
  amountParam?: string;
  /** a fixed raw amount. */
  amount?: string;
  /** Output tokens the target sends to msg.sender: fixed addresses or a creator address param. */
  sweep?: Array<`0x${string}` | { param: string }>;
  /**
   * For a creator-picked target: route only when the target is one of these (each allowed on
   * JebiRouter for the block's selector); any other target is built directly, as without the router.
   */
  onlyTargets?: `0x${string}`[];
  /**
   * The target pulls `tokenIn` from msg.sender without an allowance (SAE's launchpad and its tETH).
   * The router then watches tokenIn for that target (`setWatchToken`), so no call can make it
   * spend tokenIn stranded on the router.
   */
  pullsWithoutAllowance?: boolean;
}

export interface BlockDef {
  /** Stable slug, e.g. 'jebi.nft.mint'. Lowercase, dot/dash separated. Never rename once live. */
  id: string;
  project: BlockProject;
  /** Display name, e.g. 'Mint GOURD NFT'. */
  name: string;
  description: string;
  category: BlockCategory;
  /** 91342 (GIWA Sepolia) or e.g. 11155111 for an L1-side bridge deposit. */
  chainId: number;
  target: TargetSpec;
  /** One human-readable function signature for viem parseAbi; '' = plain ETH send to target. */
  abi: string;
  /** Arg specs in ABI order. For a builtin block: the params its builder consumes. */
  args: ArgSpec[];
  value?: ValueSpec;
  /** ERC-20 approvals the executor must grant before the call. */
  approvals?: BlockApproval[];
  /** True if the call does not depend on msg.sender and may go through JebiRouter. */
  routable: boolean;
  /** Token commission routing through JebiRouter `routeToken` (see BlockTokenRoute). */
  tokenRoute?: BlockTokenRoute;
  /**
   * The JEBI relayer may send this call and pay its gas (JEBI_RELAYER_KEY). Only for calls that
   * take no ETH and no tokens from the user and name the beneficiary in an explicit argument, so
   * the relayer being msg.sender is harmless. Validated: fixed target, an `account` arg, no value,
   * approvals, tokenRoute or builtin.
   */
  sponsorable?: boolean;
  /** Card button label. */
  label: string;
  /** Optional POST message template with `{param}` placeholders; defaults to `name`. */
  message?: string;
  builtin?: BlockBuiltin;
}

/** A form field derived from a block: what DUNGJI (creator) or the card (user) must render. */
export interface ParamField {
  name: string;
  label: string;
  source: 'creator' | 'user';
  /** Normalised unit — always present. */
  unit: ParamUnit;
  /** Convenience: 'amount' for ether/decimals, 'integer' for raw, otherwise the unit name. */
  kind: 'amount' | 'integer' | 'string' | 'address' | 'hex' | 'bool';
  decimals?: number;
  required: boolean;
  default?: string;
  allowZero?: boolean;
  minLength?: number;
  maxLength?: number;
  /** Most UTF-8 bytes (see ParamSpec.maxBytes). */
  maxBytes?: number;
  pattern?: string;
  placeholder?: string;
  /** Closed list of allowed values (see ParamSpec.options). */
  options?: ParamOption[];
}

/** Slippage allowed under a quoted minimum, in basis points (1%). */
export const QUOTE_SLIPPAGE_BPS = 100;

/**
 * How to quote a minimum-received arg: a view function on the block's target (or on a fixed quoter
 * contract, `to`) that prices this very call. The server calls it with the same amounts the
 * transaction carries (after the router's fee-inclusive split), reads `output`, and passes
 * output × (1 − slippage) as the arg.
 */
export interface QuoteSpec {
  /** The view function, human-readable ABI (e.g. quoteExactInput). */
  abi: string;
  /** A fixed quoter contract to call instead of the block's target (e.g. a DEX's quoter lens). */
  to?: `0x${string}`;
  /**
   * The quote function is `nonpayable` (a quoter that simulates the swap and reverts with the
   * result, like Uniswap/PancakeSwap quoters). Allowed only with a fixed `to`: JEBI only ever
   * `eth_call`s it, never sends it. Payable quote functions are never allowed.
   */
  simulated?: boolean;
  /** Its arguments, in ABI order: fixed values or the block's own creator/user params. */
  args: ArgSpec[];
  /** The output that holds the amount received: an output name, or a dotted path into a tuple. */
  output: string;
  /**
   * The token received: one of the block's address params, a no-arg view on the target that
   * returns it, or a fixed address (a block bound to one token, e.g. one Pabal agent).
   */
  outToken: { param: string } | { fn: string } | { address: `0x${string}` };
}

/** Context for building a block's transaction. */
export interface BuildBlockContext {
  /** Values the creator filled when composing the card (as stored). */
  creatorParams: Record<string, unknown>;
  /** Values the executing user typed on the card. */
  userParams: Record<string, unknown>;
  /** The executing wallet. */
  account: string;
  /** The card creator's wallet. */
  creator: string;
  /** Unix seconds. */
  now: bigint;
  /** Builtin-only inputs. */
  builtin?: { stampSchemaUid?: `0x${string}` };
  /** Quoted minimums by arg name (see quoteBlock); a block with a quoted arg cannot build without it. */
  quotes?: Record<string, bigint>;
  /** The signed won price (encodeKrwRate); a block with a krwRate arg cannot build without it. */
  krwRate?: `0x${string}`;
}

export class BlockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockError';
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ID_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const PARAM_RE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const RESERVED_PARAMS = new Set(['stage', 'account']);
const DECIMAL_RE = /^\d+(\.\d+)?$/;
const HEX_RE = /^0x(?:[0-9a-fA-F]{2})*$/;
const DEFAULT_MAX_LENGTH = 256;

const isPersonSource = (s: { source: string }): s is ParamSpec & { source: 'creator' | 'user' } =>
  s.source === 'creator' || s.source === 'user';

function unitKey(unit: ParamUnit): string {
  return typeof unit === 'object' ? `decimals:${unit.decimals}` : unit;
}

function inferUnit(abiType: string | undefined): ParamUnit {
  if (!abiType) return 'string';
  if (abiType === 'address') return 'address';
  if (abiType === 'bool') return 'bool';
  if (abiType === 'string') return 'string';
  if (/^u?int\d*$/.test(abiType)) return 'raw';
  if (/^bytes\d*$/.test(abiType)) return 'hex';
  return 'string';
}

function uintBits(abiType: string): number | null {
  const m = /^uint(\d*)$/.exec(abiType);
  if (!m) return null;
  return m[1] ? Number(m[1]) : 256;
}

function unitFitsType(unit: ParamUnit, abiType: string): boolean {
  if (typeof unit === 'object' || unit === 'ether' || unit === 'raw') return /^u?int\d*$/.test(abiType);
  if (unit === 'address') return abiType === 'address';
  if (unit === 'string') return abiType === 'string';
  if (unit === 'hex') return /^bytes\d*$/.test(abiType);
  if (unit === 'bool') return abiType === 'bool';
  return false;
}

function isValidUnit(unit: unknown): unit is ParamUnit {
  if (typeof unit === 'string') return ['ether', 'raw', 'string', 'address', 'hex', 'bool'].includes(unit);
  if (unit && typeof unit === 'object') {
    const d = (unit as { decimals?: unknown }).decimals;
    return Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 36;
  }
  return false;
}

function parseFunction(abi: string): AbiFunction {
  let parsed: readonly unknown[];
  try {
    parsed = parseAbi([abi]);
  } catch (e) {
    throw new BlockError(`invalid abi signature: ${(e as Error).message.split('\n')[0]}`);
  }
  const fn = parsed.find((item) => (item as { type?: string }).type === 'function') as AbiFunction | undefined;
  if (!fn) throw new BlockError('abi must be a single function signature');
  return fn;
}

const fnCache = new Map<string, AbiFunction>();
function abiFunction(abi: string): AbiFunction {
  let fn = fnCache.get(abi);
  if (!fn) {
    fn = parseFunction(abi);
    fnCache.set(abi, fn);
  }
  return fn;
}

function stripArray(abiType: string): { inner: string; length: number | null } | null {
  const m = /^(.*)\[(\d*)\]$/.exec(abiType);
  if (!m) return null;
  return { inner: m[1], length: m[2] === '' ? null : Number(m[2]) };
}

/** One occurrence of a creator/user param inside a block, with the ABI type it feeds. */
interface ParamOccurrence {
  spec: ParamSpec & { source: 'creator' | 'user' };
  abiType?: string; // undefined for builtin args
  role: 'arg' | 'value' | 'target';
}

function valueUnit(spec: ParamSpec): ParamUnit {
  return spec.unit ?? 'ether';
}

function resolvedUnit(o: ParamOccurrence): ParamUnit {
  if (o.role === 'value') return valueUnit(o.spec);
  if (o.role === 'target') return 'address';
  return o.spec.unit ?? inferUnit(o.abiType);
}

function walkArgs(specs: ArgSpec[], params: readonly AbiParameter[] | undefined, out: ParamOccurrence[]): void {
  specs.forEach((spec, i) => {
    const p = params?.[i];
    if (isPersonSource(spec)) {
      out.push({ spec, abiType: p?.type, role: 'arg' });
    } else if (spec.source === 'tuple') {
      walkArgs(spec.components, (p as { components?: readonly AbiParameter[] } | undefined)?.components, out);
    } else if (spec.source === 'array') {
      const inner = p ? stripArray(p.type) : null;
      const innerParam = p && inner ? ({ ...p, type: inner.inner } as AbiParameter) : undefined;
      walkArgs(spec.items, spec.items.map(() => innerParam) as AbiParameter[], out);
    } else if (spec.source === 'encoded') {
      walkArgs(spec.args, encodedParams(spec), out);
    }
  });
}

const encodedCache = new Map<string, readonly AbiParameter[]>();
/** The parameters an `encoded` arg encodes (parsed from its `types`). */
export function encodedParams(spec: Pick<EncodedArgSpec, 'types'>): readonly AbiParameter[] {
  let params = encodedCache.get(spec.types);
  if (!params) {
    if (typeof spec.types !== 'string' || !spec.types.trim()) throw new BlockError('encoded args need types');
    try {
      params = parseAbiParameters(spec.types) as readonly AbiParameter[];
    } catch (e) {
      throw new BlockError(`invalid encoded types: ${(e as Error).message.split('\n')[0]}`);
    }
    encodedCache.set(spec.types, params);
  }
  return params;
}

/** True when the block's call carries an `encoded` arg (a program for a generic entry point). */
export function hasEncodedArgs(block: Pick<BlockDef, 'args' | 'abi' | 'builtin'>): boolean {
  if (!block.abi || block.builtin) return false;
  const any = (specs: ArgSpec[]): boolean => specs.some((a) => a.source === 'encoded'
    || (a.source === 'tuple' && any(a.components)) || (a.source === 'array' && any(a.items)));
  return any(block.args);
}

function occurrences(block: BlockDef): ParamOccurrence[] {
  const out: ParamOccurrence[] = [];
  if (typeof block.target === 'object') out.push({ spec: block.target as ParamOccurrence['spec'], role: 'target' });
  const fn = block.abi && !block.builtin ? abiFunction(block.abi) : undefined;
  walkArgs(block.args, fn?.inputs, out);
  if (block.value && isPersonSource(block.value)) out.push({ spec: block.value, role: 'value' });
  return out;
}

function toField(o: ParamOccurrence): ParamField {
  const unit = resolvedUnit(o);
  const kind: ParamField['kind'] =
    typeof unit === 'object' || unit === 'ether' ? 'amount' : unit === 'raw' ? 'integer' : unit;
  const field: ParamField = {
    name: o.spec.param, label: o.spec.label, source: o.spec.source, unit, kind,
    required: o.spec.default === undefined,
  };
  if (typeof unit === 'object') field.decimals = unit.decimals;
  if (unit === 'ether') field.decimals = 18;
  if (o.spec.default !== undefined) field.default = o.spec.default;
  if (o.spec.allowZero) field.allowZero = true;
  if (unit === 'string') {
    field.minLength = o.spec.minLength ?? 1;
    field.maxLength = o.spec.maxLength ?? DEFAULT_MAX_LENGTH;
    if (o.spec.maxBytes !== undefined) field.maxBytes = o.spec.maxBytes;
  }
  if (o.spec.pattern) field.pattern = o.spec.pattern;
  if (o.spec.placeholder) field.placeholder = o.spec.placeholder;
  const options = mergedOptions(o.spec);
  if (options) field.options = options;
  return field;
}

function fieldsFor(block: BlockDef, source: 'creator' | 'user'): ParamField[] {
  const seen = new Set<string>();
  const fields: ParamField[] = [];
  for (const o of occurrences(block)) {
    if (o.spec.source !== source || seen.has(o.spec.param)) continue;
    seen.add(o.spec.param);
    fields.push(toField(o));
  }
  return fields;
}

/** The inputs the card creator fills when composing a card with this block. */
export function blockCreatorParams(block: BlockDef): ParamField[] {
  return fieldsFor(block, 'creator');
}

/**
 * The options a composer offers for a closed-list param (retired ones dropped), each with a picker
 * label: the option's own label plus a short address for addresses ("NEXIUM (NXM) · 0x3A0d…ea00").
 * Undefined for a free param.
 */
export function pickerOptions(field: Pick<ParamField, 'options' | 'kind'>): ParamOption[] | undefined {
  if (!field.options?.length) return undefined;
  return field.options.filter((o) => !o.retired).map((o) => ({
    value: o.value,
    label: field.kind === 'address' && /^0x[0-9a-fA-F]{40}$/.test(o.value) ? `${o.label} · ${o.value.slice(0, 6)}…${o.value.slice(-4)}` : o.label,
  }));
}

/**
 * What the runner does on the card, for the composer: "pick token and type amount (weth)",
 * "type amount (eth)", or "just press the button".
 */
export function runnerInputsText(fields: readonly Pick<ParamField, 'label' | 'options'>[]): string {
  const name = (f: Pick<ParamField, 'label'>) => f.label.toLowerCase();
  const picked = fields.filter((f) => f.options?.length).map(name);
  const typed = fields.filter((f) => !f.options?.length).map(name);
  const parts = [picked.length ? `pick ${picked.join(', ')}` : '', typed.length ? `type ${typed.join(', ')}` : ''].filter(Boolean);
  return parts.length ? `${parts.join(' and ')} on the card` : 'just press the button';
}

/** A composer's starting value for a creator param: the first offered option, otherwise empty. */
export function initialParamValue(field: Pick<ParamField, 'options' | 'kind'>): string {
  return pickerOptions(field)?.[0]?.value ?? '';
}

/** The inputs the executing user types on the card. */
export function blockUserParams(block: BlockDef): ParamField[] {
  return fieldsFor(block, 'user');
}

// ---------------------------------------------------------------------------
// Value coercion
// ---------------------------------------------------------------------------

function rawString(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  throw new BlockError('param values must be strings');
}

/** Parses one creator/user param string per its unit. Returns the ABI-ready value. */
function coerceParam(field: ParamField, abiType: string | undefined, input: unknown, optionsFrom?: string): bigint | string | boolean {
  let raw = rawString(input);
  if (raw === '' && field.default !== undefined) raw = field.default;
  const p = field.name;
  if (raw === '') throw new BlockError(`missing ${p} (${field.label})`);

  const { unit } = field;
  if (field.options && !field.options.some((o) => (unit === 'address' ? o.value.toLowerCase() === raw.toLowerCase() : o.value === raw))
    && !(optionsFrom && liveOption(optionsFrom, raw))) {
    throw new BlockError(`invalid ${p}: ${raw} is not one of the allowed values`);
  }
  if (unit === 'address') {
    if (!isAddress(raw)) throw new BlockError(`invalid ${p} address: ${raw}`);
    return raw;
  }
  if (unit === 'string') {
    const min = field.minLength ?? 1;
    const max = field.maxLength ?? DEFAULT_MAX_LENGTH;
    // Plain words, shown on the card as is: "Your name: use lowercase letters, numbers and hyphens, 3–32 characters."
    const problem = textRuleServerError({ label: field.label, pattern: field.pattern, minLength: min, maxLength: max, maxBytes: field.maxBytes }, raw);
    if (problem) throw new BlockError(problem);
    return raw;
  }
  if (unit === 'bool') {
    if (raw !== 'true' && raw !== 'false') throw new BlockError(`invalid ${p}: expected true or false`);
    return raw === 'true';
  }
  if (unit === 'hex') {
    if (!HEX_RE.test(raw)) throw new BlockError(`invalid ${p}: expected 0x-prefixed hex bytes`);
    const n = abiType ? /^bytes(\d+)$/.exec(abiType)?.[1] : undefined;
    if (n && raw.length !== 2 + Number(n) * 2) throw new BlockError(`invalid ${p}: expected ${n} bytes`);
    return raw;
  }
  // numeric units
  let amount: bigint;
  if (unit === 'raw') {
    if (!/^\d+$/.test(raw)) throw new BlockError(`invalid ${p}: ${raw} (expected a whole number)`);
    amount = BigInt(raw);
  } else {
    const decimals = unit === 'ether' ? 18 : unit.decimals;
    if (!DECIMAL_RE.test(raw)) throw new BlockError(`invalid ${p}: ${raw}`);
    const frac = raw.split('.')[1] ?? '';
    if (frac.length > decimals) throw new BlockError(`invalid ${p}: at most ${decimals} decimal places`);
    amount = parseUnits(raw, decimals);
  }
  if (amount <= 0n && !field.allowZero) throw new BlockError(`${p} must be positive`);
  const bits = abiType ? uintBits(abiType) : 256;
  if (bits !== null && amount >= 1n << BigInt(bits)) throw new BlockError(`invalid ${p}: too large`);
  return amount;
}

function coerceFixed(value: FixedValue, abiType: string, components?: readonly AbiParameter[]): unknown {
  const arr = stripArray(abiType);
  if (arr) {
    if (!Array.isArray(value)) throw new BlockError(`fixed value for ${abiType} must be an array`);
    if (arr.length !== null && value.length !== arr.length) throw new BlockError(`fixed ${abiType} needs ${arr.length} items`);
    return value.map((v) => coerceFixed(v, arr.inner, components));
  }
  if (abiType === 'tuple') throw new BlockError('use a "tuple" spec (with components) for struct args');
  if (Array.isArray(value)) throw new BlockError(`fixed value for ${abiType} must not be an array`);
  if (abiType === 'address') {
    if (typeof value !== 'string' || !isAddress(value)) throw new BlockError(`invalid fixed address: ${String(value)}`);
    return value;
  }
  if (abiType === 'bool') {
    if (typeof value !== 'boolean') throw new BlockError('fixed bool must be true or false');
    return value;
  }
  if (abiType === 'string') {
    if (typeof value !== 'string') throw new BlockError('fixed string must be a string');
    return value;
  }
  if (/^bytes\d*$/.test(abiType)) {
    if (typeof value !== 'string' || !HEX_RE.test(value)) throw new BlockError(`invalid fixed ${abiType}: ${String(value)}`);
    const n = /^bytes(\d+)$/.exec(abiType)?.[1];
    if (n && value.length !== 2 + Number(n) * 2) throw new BlockError(`fixed ${abiType} must be ${n} bytes`);
    return value;
  }
  if (/^u?int\d*$/.test(abiType)) {
    const s = String(value);
    if (!/^-?\d+$/.test(s)) throw new BlockError(`invalid fixed ${abiType}: ${s}`);
    const n = BigInt(s);
    if (abiType.startsWith('uint') && n < 0n) throw new BlockError(`invalid fixed ${abiType}: ${s}`);
    return n;
  }
  throw new BlockError(`unsupported abi type ${abiType}`);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function validateParamSpec(spec: ParamSpec, where: string): void {
  if (typeof spec.param !== 'string' || !PARAM_RE.test(spec.param)) throw new BlockError(`${where}: invalid param name ${String(spec.param)}`);
  if (RESERVED_PARAMS.has(spec.param)) throw new BlockError(`${where}: param name "${spec.param}" is reserved`);
  if (typeof spec.label !== 'string' || !spec.label.trim()) throw new BlockError(`${where}: param ${spec.param} needs a label`);
  if (spec.unit !== undefined && !isValidUnit(spec.unit)) throw new BlockError(`${where}: invalid unit for ${spec.param}`);
  if (spec.pattern !== undefined) {
    try { new RegExp(spec.pattern); } catch { throw new BlockError(`${where}: invalid pattern for ${spec.param}`); }
  }
  for (const k of ['minLength', 'maxLength'] as const) {
    const v = spec[k];
    if (v !== undefined && (!Number.isInteger(v) || v < 0)) throw new BlockError(`${where}: invalid ${k} for ${spec.param}`);
  }
  if (spec.maxBytes !== undefined) {
    if (!Number.isInteger(spec.maxBytes) || spec.maxBytes <= 0) throw new BlockError(`${where}: invalid maxBytes for ${spec.param}`);
    if (spec.unit !== undefined && spec.unit !== 'string') throw new BlockError(`${where}: maxBytes needs a string param (${spec.param})`);
  }
  if (spec.options !== undefined) {
    if (!Array.isArray(spec.options) || !spec.options.length
      || spec.options.some((o) => !o || typeof o.value !== 'string' || !o.value || typeof o.label !== 'string' || !o.label.trim())) {
      throw new BlockError(`${where}: options of ${spec.param} must be a non-empty list of { value, label }`);
    }
    if (spec.options.some((o) => o.retired !== undefined && typeof o.retired !== 'boolean')) {
      throw new BlockError(`${where}: options of ${spec.param}: retired must be a boolean`);
    }
    if (spec.options.every((o) => o.retired)) throw new BlockError(`${where}: options of ${spec.param} are all retired`);
  }
  if (spec.optionsFrom !== undefined) {
    if (typeof spec.optionsFrom !== 'string' || !ID_RE.test(spec.optionsFrom)) throw new BlockError(`${where}: invalid optionsFrom for ${spec.param}`);
    if (!spec.options?.length) throw new BlockError(`${where}: optionsFrom on ${spec.param} needs static options too`);
  }
}

/**
 * `nested`: inside a tuple or array (a quoted arg must then be inside an `encoded` arg).
 * `inEncoded`: inside an `encoded` arg, where a quoted minimum may sit at any depth.
 */
function validateArgs(specs: unknown, params: readonly AbiParameter[], where: string, nested = false, inEncoded = false): void {
  if (!Array.isArray(specs)) throw new BlockError(`${where}: args must be an array`);
  if (specs.length !== params.length) {
    throw new BlockError(`${where}: expected ${params.length} args for the abi, got ${specs.length}`);
  }
  specs.forEach((spec: ArgSpec, i) => {
    const p = params[i];
    const at = `${where}.${p.name || i}`;
    if (!spec || typeof spec !== 'object') throw new BlockError(`${at}: arg spec must be an object`);
    switch (spec.source) {
      case 'fixed':
        coerceFixed(spec.value, p.type, (p as { components?: readonly AbiParameter[] }).components);
        return;
      case 'creator':
      case 'user': {
        validateParamSpec(spec, at);
        if (stripArray(p.type) || p.type === 'tuple') throw new BlockError(`${at}: ${p.type} cannot be a single param; use tuple/array specs`);
        const unit = spec.unit ?? inferUnit(p.type);
        if (!unitFitsType(unit, p.type)) throw new BlockError(`${at}: unit ${unitKey(unit)} does not fit abi type ${p.type}`);
        return;
      }
      case 'account':
      case 'creatorAddress':
        if (p.type !== 'address') throw new BlockError(`${at}: ${spec.source} needs an address arg, abi has ${p.type}`);
        return;
      case 'krwRate':
        if (nested || p.type !== 'bytes') throw new BlockError(`${at}: krwRate needs a top-level bytes arg`);
        return;
      case 'deadline':
        if (!/^u?int\d*$/.test(p.type)) throw new BlockError(`${at}: deadline needs an integer arg, abi has ${p.type}`);
        if (!Number.isInteger(spec.seconds) || spec.seconds <= 0) throw new BlockError(`${at}: deadline seconds must be a positive integer`);
        return;
      case 'quoted':
        if (nested && !inEncoded) throw new BlockError(`${at}: a quoted arg must be a top-level arg of the call or inside an encoded arg`);
        if (inEncoded && (typeof spec.name !== 'string' || !PARAM_RE.test(spec.name))) {
          throw new BlockError(`${at}: a quoted arg inside an encoded arg needs a name`);
        }
        if (!/^uint\d*$/.test(p.type)) throw new BlockError(`${at}: quoted needs a uint arg, abi has ${p.type}`);
        validateQuoteSpec(spec.quote, at);
        return;
      case 'tuple': {
        const comps = (p as { components?: readonly AbiParameter[] }).components;
        if (p.type !== 'tuple' || !comps) throw new BlockError(`${at}: tuple spec needs a tuple arg, abi has ${p.type}`);
        validateArgs(spec.components, comps, at, true, inEncoded);
        return;
      }
      case 'encoded':
        if (p.type !== 'bytes') throw new BlockError(`${at}: encoded needs a bytes arg, abi has ${p.type}`);
        validateArgs(spec.args, encodedParams(spec), at, true, true);
        return;
      case 'choice': {
        // The param itself (closed list, same keys) is checked against the block in validateBlockDef.
        if (typeof spec.param !== 'string' || !PARAM_RE.test(spec.param)) throw new BlockError(`${at}: choice needs a param`);
        const values = spec.values as unknown;
        if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length) {
          throw new BlockError(`${at}: choice needs values for every option of ${spec.param}`);
        }
        for (const v of Object.values(values as Record<string, FixedValue>)) coerceFixed(v, p.type, (p as { components?: readonly AbiParameter[] }).components);
        return;
      }
      case 'array': {
        const arr = stripArray(p.type);
        if (!arr) throw new BlockError(`${at}: array spec needs an array arg, abi has ${p.type}`);
        if (!Array.isArray(spec.items)) throw new BlockError(`${at}: array spec needs items`);
        if (arr.length !== null && spec.items.length !== arr.length) throw new BlockError(`${at}: ${p.type} needs ${arr.length} items`);
        const inner = { ...p, type: arr.inner } as AbiParameter;
        validateArgs(spec.items, spec.items.map(() => inner), at, true, inEncoded);
        return;
      }
      default:
        throw new BlockError(`${at}: unknown source ${String((spec as { source?: unknown }).source)}`);
    }
  });
}

/**
 * Throws a BlockError describing the first problem with a block definition. Checks the shape,
 * that `args` line up with the ABI (count, types, units), that msg.value is only set on payable
 * functions, that every param name is consistent, and that builtins carry the params they need.
 */
export function validateBlockDef(input: unknown): asserts input is BlockDef {
  const b = input as BlockDef;
  if (!b || typeof b !== 'object') throw new BlockError('block must be an object');
  if (typeof b.id !== 'string' || !ID_RE.test(b.id)) throw new BlockError(`invalid block id: ${String(b.id)}`);
  const where = b.id;
  const p = b.project;
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name) {
    throw new BlockError(`${where}: project needs id and name`);
  }
  if (typeof p.verified !== 'boolean') throw new BlockError(`${where}: project.verified must be a boolean`);
  for (const k of ['name', 'description', 'label'] as const) {
    if (typeof b[k] !== 'string' || !b[k].trim()) throw new BlockError(`${where}: ${k} is required`);
  }
  if (!BLOCK_CATEGORIES.includes(b.category)) throw new BlockError(`${where}: invalid category ${String(b.category)}`);
  if (!Number.isInteger(b.chainId) || b.chainId <= 0) throw new BlockError(`${where}: invalid chainId`);
  if (typeof b.routable !== 'boolean') throw new BlockError(`${where}: routable must be a boolean`);
  if (typeof b.abi !== 'string') throw new BlockError(`${where}: abi must be a string ('' for a plain ETH send)`);

  if (typeof b.target === 'string') {
    if (!isAddress(b.target)) throw new BlockError(`${where}: invalid target address ${b.target}`);
  } else if (b.target && typeof b.target === 'object' && ['creator', 'user'].includes((b.target as { source?: string }).source ?? '')) {
    validateParamSpec(b.target, `${where}.target`);
    if (b.target.unit !== undefined && b.target.unit !== 'address') throw new BlockError(`${where}.target: unit must be address`);
    if (b.target.source === 'user' && !b.target.options?.length) {
      throw new BlockError(`${where}.target: a runner-picked target needs a closed list of options`);
    }
  } else {
    throw new BlockError(`${where}: target must be an address, a creator param or a runner param with options`);
  }

  if (b.builtin !== undefined) {
    if (!BLOCK_BUILTINS.includes(b.builtin)) throw new BlockError(`${where}: unknown builtin ${String(b.builtin)}`);
    if (typeof b.target !== 'string') throw new BlockError(`${where}: builtin blocks need a fixed target`);
    if (!Array.isArray(b.args)) throw new BlockError(`${where}: args must be an array`);
    for (const a of b.args) {
      if (!isPersonSource(a) || a.unit === undefined) throw new BlockError(`${where}: builtin args must be creator/user params with an explicit unit`);
      validateParamSpec(a, where);
    }
    const need = b.builtin === 'stamp' ? 'eventId' : 'name';
    if (!b.args.some((a) => isPersonSource(a) && a.param === need)) throw new BlockError(`${where}: builtin ${b.builtin} needs a "${need}" param`);
    if (b.value) throw new BlockError(`${where}: builtin blocks cannot set value`);
    if (b.abi) abiFunction(b.abi);
  } else if (b.abi === '') {
    if (!Array.isArray(b.args) || b.args.length) throw new BlockError(`${where}: a plain ETH send takes no args`);
    if (!b.value) throw new BlockError(`${where}: a plain ETH send needs a value`);
  } else {
    const fn = abiFunction(b.abi);
    validateArgs(b.args, fn.inputs, where);
    if (b.value && fn.stateMutability !== 'payable') throw new BlockError(`${where}: value set but ${fn.name} is not payable`);
  }

  if (b.value !== undefined) {
    const v = b.value as ValueSpec;
    if (v.source === 'fixed') {
      if (typeof v.wei !== 'string' || !/^\d+$/.test(v.wei)) throw new BlockError(`${where}: fixed value must be a wei integer string`);
    } else if (isPersonSource(v)) {
      validateParamSpec(v, `${where}.value`);
      const u = valueUnit(v);
      if (u !== 'ether' && u !== 'raw') throw new BlockError(`${where}.value: unit must be ether or raw`);
    } else {
      throw new BlockError(`${where}: value source must be fixed, creator or user`);
    }
  }

  // A param name may appear in several places (e.g. amount → value and amountIn) only with one meaning.
  const byName = new Map<string, ParamOccurrence>();
  for (const o of occurrences(b)) {
    const prev = byName.get(o.spec.param);
    if (!prev) { byName.set(o.spec.param, o); continue; }
    if (prev.spec.source !== o.spec.source || unitKey(resolvedUnit(prev)) !== unitKey(resolvedUnit(o))) {
      throw new BlockError(`${where}: param ${o.spec.param} is declared twice with different source or unit`);
    }
  }

  for (const { arg, spec } of quotedArgs(b)) {
    const occ: ParamOccurrence[] = [];
    walkArgs(spec.args, abiFunction(spec.abi).inputs, occ);
    for (const o of occ) {
      const own = byName.get(o.spec.param);
      if (!own || own.spec.source !== o.spec.source || unitKey(resolvedUnit(own)) !== unitKey(resolvedUnit(o))) {
        throw new BlockError(`${where}.${arg}: the quote's param ${o.spec.param} must be one of the call's params, same source and unit`);
      }
    }
    if ('param' in spec.outToken) {
      const own = byName.get(spec.outToken.param);
      if (!own || resolvedUnit(own) !== 'address') throw new BlockError(`${where}.${arg}: outToken param ${spec.outToken.param} must be an address param of the call`);
    }
  }
  const quotedNames = quotedArgs(b).map((q) => q.arg);
  if (new Set(quotedNames).size !== quotedNames.length) throw new BlockError(`${where}: quoted args need distinct names`);
  validateChoices(b, byName, where);

  if (b.approvals !== undefined) {
    if (!Array.isArray(b.approvals)) throw new BlockError(`${where}: approvals must be an array`);
    for (const a of b.approvals) {
      if (!a || typeof a.token !== 'string' || !isAddress(a.token)
        || !(a.spender === 'target' || (typeof a.spender === 'string' && isAddress(a.spender)))) {
        throw new BlockError(`${where}: approval needs a token address and a spender address (or 'target')`);
      }
      if ((a.amountParam === undefined) === (a.amount === undefined)) {
        throw new BlockError(`${where}: approval needs exactly one of amountParam or amount`);
      }
      if (a.amount !== undefined) {
        if (typeof a.amount !== 'string' || !/^\d+$/.test(a.amount) || BigInt(a.amount) === 0n) {
          throw new BlockError(`${where}: approval amount must be a positive raw integer string`);
        }
        continue;
      }
      const o = byName.get(a.amountParam!);
      const u = o && resolvedUnit(o);
      if (!u || !(typeof u === 'object' || u === 'ether' || u === 'raw')) {
        throw new BlockError(`${where}: approval amountParam ${a.amountParam} must name a numeric param`);
      }
    }
  }
  if (b.message !== undefined && typeof b.message !== 'string') throw new BlockError(`${where}: message must be a string`);
  if (b.tokenRoute !== undefined) validateTokenRoute(b, byName, where);
  if (b.sponsorable !== undefined) {
    if (typeof b.sponsorable !== 'boolean') throw new BlockError(`${where}: sponsorable must be a boolean`);
    if (b.sponsorable) {
      const why = sponsorableProblem(b);
      if (why) throw new BlockError(`${where}: cannot be sponsorable: ${why}`);
    }
  }
}

/** Every `choice` arg (in the call and in its quotes) names a closed-list param of the call, keyed by exactly its options. */
function validateChoices(b: BlockDef, byName: Map<string, ParamOccurrence>, where: string): void {
  const visit = (specs: ArgSpec[]): void => {
    for (const a of specs) {
      if (a.source === 'tuple') visit(a.components);
      else if (a.source === 'array') visit(a.items);
      else if (a.source === 'encoded') visit(a.args);
      else if (a.source === 'quoted') visit(a.quote.args);
      else if (a.source === 'choice') {
        const own = byName.get(a.param);
        const opts = own?.spec.options;
        if (!own || !opts?.length || own.spec.optionsFrom) {
          throw new BlockError(`${where}: choice param ${a.param} must be a param of the call with a static closed list of options`);
        }
        const addr = resolvedUnit(own) === 'address';
        const key = (v: string) => (addr ? v.toLowerCase() : v);
        const want = new Set(opts.map((o) => key(o.value)));
        const got = Object.keys(a.values).map(key);
        if (got.length !== want.size || new Set(got).size !== got.length || got.some((k) => !want.has(k))) {
          throw new BlockError(`${where}: choice on ${a.param} needs exactly one value per option`);
        }
      }
    }
  };
  if (b.abi && !b.builtin) visit(b.args);
}

function hasAccountArg(specs: ArgSpec[]): boolean {
  return specs.some((a) => a.source === 'account'
    || (a.source === 'tuple' && hasAccountArg(a.components))
    || (a.source === 'array' && hasAccountArg(a.items))
    || (a.source === 'encoded' && hasAccountArg(a.args)));
}

/** Why a block may not be relayed with JEBI paying gas, or null if it may. */
export function sponsorableProblem(b: BlockDef): string | null {
  if (b.builtin) return 'builtin blocks depend on msg.sender';
  if (!b.abi) return 'a plain ETH send takes ETH from the user';
  if (b.value) return 'the call takes ETH from the user';
  if (b.approvals?.length || b.tokenRoute) return 'the call takes tokens from the user';
  if (typeof b.target !== 'string') return 'the relayer only calls fixed targets';
  if (!hasAccountArg(b.args)) return 'the beneficiary must be an explicit account argument';
  return null;
}

/** Most sweep tokens JebiRouter accepts (MAX_SWEEP). */
export const MAX_TOKEN_ROUTE_SWEEP = 8;

function validateTokenRoute(b: BlockDef, byName: Map<string, ParamOccurrence>, where: string): void {
  const r = b.tokenRoute as BlockTokenRoute;
  const at = `${where}.tokenRoute`;
  if (!r || typeof r !== 'object') throw new BlockError(`${at}: must be an object`);
  if (b.builtin) throw new BlockError(`${at}: builtin blocks cannot be token-routed`);
  if (b.abi === '') throw new BlockError(`${at}: a plain ETH send cannot be token-routed`);
  if (typeof r.tokenIn !== 'string' || !isAddress(r.tokenIn)) throw new BlockError(`${at}: tokenIn must be an address`);
  if (typeof r.symbol !== 'string' || !r.symbol.trim()) throw new BlockError(`${at}: symbol is required`);
  if ((r.amountParam === undefined) === (r.amount === undefined)) throw new BlockError(`${at}: needs exactly one of amountParam or amount`);
  if (r.amount !== undefined) {
    if (typeof r.amount !== 'string' || !/^\d+$/.test(r.amount) || BigInt(r.amount) === 0n) throw new BlockError(`${at}: amount must be a positive raw integer string`);
  } else {
    const o = byName.get(r.amountParam!);
    const u = o && resolvedUnit(o);
    if (!u || !(typeof u === 'object' || u === 'ether' || u === 'raw')) throw new BlockError(`${at}: amountParam ${r.amountParam} must name a numeric param`);
  }
  // Through the router the user approves the router, not the target: an approval of tokenIn is
  // replaced, and approvals of other tokens could not help (the router is the spender's msg.sender).
  if (b.approvals?.some((a) => a.token.toLowerCase() !== r.tokenIn.toLowerCase())) {
    throw new BlockError(`${at}: a token-routed block may only approve tokenIn`);
  }
  if (r.pullsWithoutAllowance !== undefined && typeof r.pullsWithoutAllowance !== 'boolean') {
    throw new BlockError(`${at}: pullsWithoutAllowance must be a boolean`);
  }
  if (r.onlyTargets !== undefined) {
    if (!Array.isArray(r.onlyTargets) || !r.onlyTargets.length || r.onlyTargets.some((t) => typeof t !== 'string' || !isAddress(t))) {
      throw new BlockError(`${at}: onlyTargets must be a non-empty array of addresses`);
    }
  }
  if (r.sweep !== undefined) {
    if (!Array.isArray(r.sweep) || r.sweep.length > MAX_TOKEN_ROUTE_SWEEP) throw new BlockError(`${at}: sweep must be an array of at most ${MAX_TOKEN_ROUTE_SWEEP}`);
    for (const t of r.sweep) {
      if (typeof t === 'string') {
        if (!isAddress(t)) throw new BlockError(`${at}: invalid sweep address ${t}`);
        continue;
      }
      const o = t && typeof t === 'object' ? byName.get(t.param) : undefined;
      if (!o || o.spec.source !== 'creator' || resolvedUnit(o) !== 'address') {
        throw new BlockError(`${at}: sweep param ${String(t?.param)} must name a creator address param`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Param resolution and building
// ---------------------------------------------------------------------------

/**
 * Validates and normalises the creator-filled params for a block (at card-compose time).
 * Unknown keys are rejected; the returned map holds trimmed strings ready to store.
 */
export function resolveCreatorParams(block: BlockDef, input: unknown): Record<string, string> {
  if (input !== undefined && input !== null && (typeof input !== 'object' || Array.isArray(input))) {
    throw new BlockError('params must be an object');
  }
  const raw = (input ?? {}) as Record<string, unknown>;
  const fields = blockCreatorParams(block);
  const known = new Set(fields.map((f) => f.name));
  for (const k of Object.keys(raw)) if (!known.has(k)) throw new BlockError(`unknown param ${k}`);
  const occ = occurrences(block);
  const out: Record<string, string> = {};
  for (const f of fields) {
    const o = occ.find((x) => x.spec.param === f.name)!;
    coerceParam(f, o.role === 'arg' ? o.abiType : undefined, raw[f.name], o.spec.optionsFrom);
    const v = rawString(raw[f.name]);
    out[f.name] = v === '' && f.default !== undefined ? f.default : v;
  }
  return out;
}

/** One reason a creator input would be refused. */
export interface ParamProblem { param: string; message: string }

/**
 * Everything resolveCreatorParams would refuse, one entry per input, instead of only the first.
 * Empty exactly when resolveCreatorParams accepts the same input.
 */
export function creatorParamProblems(block: BlockDef, input: Record<string, unknown>): ParamProblem[] {
  const fields = blockCreatorParams(block);
  const known = new Set(fields.map((f) => f.name));
  const out: ParamProblem[] = Object.keys(input).filter((k) => !known.has(k)).map((k) => ({ param: k, message: `unknown param ${k}` }));
  const occ = occurrences(block);
  for (const f of fields) {
    const o = occ.find((x) => x.spec.param === f.name)!;
    try {
      coerceParam(f, o.role === 'arg' ? o.abiType : undefined, input[f.name], o.spec.optionsFrom);
    } catch (e) {
      if (!(e instanceof BlockError)) throw e;
      out.push({ param: f.name, message: e.message });
    }
  }
  return out;
}

interface Resolved {
  values: Map<string, bigint | string | boolean>;
  rawValues: Record<string, string>;
}

function resolveAll(block: BlockDef, ctx: BuildBlockContext): Resolved {
  const values = new Map<string, bigint | string | boolean>();
  const rawValues: Record<string, string> = {};
  for (const o of occurrences(block)) {
    const name = o.spec.param;
    if (values.has(name)) continue;
    const field = toField(o);
    const src = o.spec.source === 'creator' ? ctx.creatorParams : ctx.userParams;
    values.set(name, coerceParam(field, o.role === 'arg' ? o.abiType : undefined, src?.[name], o.spec.optionsFrom));
    const raw = rawString(src?.[name]);
    rawValues[name] = raw === '' && field.default !== undefined ? field.default : raw;
  }
  return { values, rawValues };
}

function buildArgs(
  specs: ArgSpec[], params: readonly AbiParameter[], r: Resolved, ctx: BuildBlockContext,
): unknown[] {
  return specs.map((spec, i) => {
    const p = params[i];
    switch (spec.source) {
      case 'fixed': return coerceFixed(spec.value, p.type, (p as { components?: readonly AbiParameter[] }).components);
      case 'creator':
      case 'user': return r.values.get(spec.param);
      case 'account': return ctx.account;
      case 'creatorAddress': return ctx.creator;
      case 'deadline': return ctx.now + BigInt(spec.seconds);
      case 'krwRate': return ctx.krwRate;
      case 'quoted': {
        const v = ctx.quotes?.[spec.name ?? p.name ?? ''];
        if (v === undefined || v <= 0n) throw new BlockError(NO_QUOTE);
        return v;
      }
      case 'tuple': {
        const comps = (p as { components: readonly AbiParameter[] }).components;
        const vals = buildArgs(spec.components, comps, r, ctx);
        if (comps.every((c) => c.name)) return Object.fromEntries(comps.map((c, j) => [c.name!, vals[j]]));
        return vals;
      }
      case 'array': {
        const inner = { ...p, type: stripArray(p.type)!.inner } as AbiParameter;
        return buildArgs(spec.items, spec.items.map(() => inner), r, ctx);
      }
      case 'encoded': {
        const inner = encodedParams(spec);
        return encodeAbiParameters(inner, buildArgs(spec.args, inner, r, ctx));
      }
      case 'choice':
        return coerceFixed(choiceValue(spec, r.values.get(spec.param)), p.type, (p as { components?: readonly AbiParameter[] }).components);
    }
  });
}

/** The fixed value a `choice` arg takes for the param's resolved value (addresses compared case-insensitively). */
function choiceValue(spec: ChoiceArgSpec, picked: unknown): FixedValue {
  const s = String(picked ?? '');
  const hit = Object.entries(spec.values).find(([k]) => k === s || (isAddress(k) && k.toLowerCase() === s.toLowerCase()));
  if (!hit) throw new BlockError(`invalid ${spec.param}: ${s} is not one of the allowed values`);
  return hit[1];
}

function assertCtxAddress(v: string, name: string): asserts v is `0x${string}` {
  if (typeof v !== 'string' || !isAddress(v)) throw new BlockError(`invalid ${name} address: ${String(v)}`);
}

/**
 * The address the block's call goes to, given the creator params (and, for a runner-picked
 * target, the runner's params). Validates the value, options included.
 */
export function blockTarget(
  block: BlockDef, creatorParams: Record<string, unknown>, userParams?: Record<string, unknown>,
): `0x${string}` {
  if (typeof block.target === 'string') return block.target;
  const field = toField({ spec: block.target, role: 'target' });
  const src = block.target.source === 'user' ? userParams : creatorParams;
  return coerceParam(field, 'address', src?.[block.target.param], block.target.optionsFrom) as `0x${string}`;
}

/** True when the runner picks the block's target on the card. */
export function hasRunnerTarget(block: Pick<BlockDef, 'target'>): boolean {
  return typeof block.target === 'object' && block.target.source === 'user';
}

/** The targets a composer or runner is offered now: retired ones (and live ones left out) dropped. */
export function offeredTargetOptions(block: Pick<BlockDef, 'target'>): `0x${string}`[] {
  if (typeof block.target === 'string') return [block.target];
  return (mergedOptions(block.target) ?? []).filter((o) => !o.retired).map((o) => o.value as `0x${string}`);
}

/**
 * Every address a block can call: its fixed target, or the options of a picked target (with every
 * value its live catalog accepts, offered or not).
 */
export function blockTargetOptions(block: Pick<BlockDef, 'target'>): `0x${string}`[] {
  if (typeof block.target === 'string') return [block.target];
  const listed = (mergedOptions(block.target) ?? []).map((o) => o.value as `0x${string}`);
  const from = block.target.optionsFrom;
  if (!from) return listed;
  const seen = new Set(listed.map((v) => v.toLowerCase()));
  return [...listed, ...liveOptions(from).filter((o) => !seen.has(o.value.toLowerCase())).map((o) => o.value as `0x${string}`)];
}

/**
 * Builds the unsigned transaction for one block. All creator/user values are validated per
 * their unit; any problem throws a BlockError with a user-presentable message.
 */
export function buildBlockTx(block: BlockDef, ctx: BuildBlockContext): TxPayload {
  assertCtxAddress(ctx.account, 'account');
  assertCtxAddress(ctx.creator, 'creator');
  const r = resolveAll(block, ctx);
  const to = blockTarget(block, ctx.creatorParams, ctx.userParams);

  if (block.builtin === 'stamp') {
    const schemaUid = ctx.builtin?.stampSchemaUid;
    if (!schemaUid) throw new BlockError('stamp schema is not configured');
    const tx = buildStampTx({ schemaUid, eventId: r.values.get('eventId') as string, account: ctx.account, stampedAt: ctx.now });
    return { ...tx, chainId: block.chainId };
  }
  if (block.builtin === 'name') {
    // JebiNames checks the caller's Dojang verification on chain (DojangScroll); nothing to pass.
    const tx = buildRegisterNameTx({ registrar: to, name: r.values.get('name') as string });
    return { ...tx, chainId: block.chainId };
  }

  let value = 0n;
  if (block.value) {
    value = block.value.source === 'fixed' ? BigInt(block.value.wei) : (r.values.get(block.value.param) as bigint);
  }
  if (block.abi === '') return { to, data: '0x', value: value.toString(), chainId: block.chainId };

  const fn = abiFunction(block.abi);
  for (const { arg } of quotedArgs(block)) {
    if (!(ctx.quotes?.[arg] && ctx.quotes[arg] > 0n)) throw new QuoteError(NO_QUOTE);
  }
  if (needsKrwRate(block) && !ctx.krwRate) throw new QuoteError(NO_KRW_RATE);
  let data: `0x${string}`;
  try {
    data = encodeFunctionData({ abi: [fn], functionName: fn.name, args: buildArgs(block.args, fn.inputs, r, ctx) });
  } catch (e) {
    throw new BlockError(`could not encode ${fn.name}: ${(e as Error).message.split('\n')[0]}`);
  }
  return { to, data, value: value.toString(), chainId: block.chainId };
}

const APPROVE_ABI = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);

/** The ERC-20 approve transactions to send before the block's own call (empty for most blocks). */
export function buildBlockApprovals(block: BlockDef, ctx: BuildBlockContext): TxPayload[] {
  if (!block.approvals?.length) return [];
  const r = resolveAll(block, ctx);
  return block.approvals.map((a) => {
    const spender = a.spender === 'target' ? blockTarget(block, ctx.creatorParams, ctx.userParams) : a.spender;
    const amount = a.amount !== undefined ? BigInt(a.amount) : (r.values.get(a.amountParam!) as bigint);
    return {
      to: a.token,
      data: encodeFunctionData({ abi: APPROVE_ABI, functionName: 'approve', args: [spender, amount] }),
      value: '0',
      chainId: block.chainId,
    };
  });
}

/** What a token-routed call spends and sweeps, resolved for one execution. */
export interface ResolvedTokenRoute {
  tokenIn: `0x${string}`;
  symbol: string;
  /** Raw token units the target may spend (the commission is charged on top). */
  amount: bigint;
  /** Decimals of the amount param's unit (18 for ether, n for {decimals:n}, 0 for raw/fixed). */
  decimals: number;
  sweep: `0x${string}`[];
}

/** Resolves a block's tokenRoute (amount, sweep addresses) for one execution, or undefined. */
export function resolveTokenRoute(block: BlockDef, ctx: BuildBlockContext): ResolvedTokenRoute | undefined {
  const r = block.tokenRoute;
  if (!r) return undefined;
  const res = resolveAll(block, ctx);
  let decimals = 0;
  let amount: bigint;
  if (r.amount !== undefined) {
    amount = BigInt(r.amount);
  } else {
    amount = res.values.get(r.amountParam!) as bigint;
    const o = occurrences(block).find((x) => x.spec.param === r.amountParam)!;
    const u = resolvedUnit(o);
    decimals = u === 'ether' ? 18 : typeof u === 'object' ? u.decimals : 0;
  }
  const sweep = (r.sweep ?? []).map((t) => (typeof t === 'string' ? t : (res.values.get(t.param) as `0x${string}`)));
  return { tokenIn: r.tokenIn, symbol: r.symbol, amount, decimals, sweep };
}

/** Fills the block's message template ({param} tokens) with the given raw values. */
export function renderBlockMessage(block: BlockDef, ctx: Pick<BuildBlockContext, 'creatorParams' | 'userParams'>): string {
  if (!block.message) return block.name;
  const lookup = (k: string) => rawString(ctx.userParams?.[k] ?? ctx.creatorParams?.[k]);
  return block.message.replace(/\{(\w+)\}/g, (_m, k: string) => lookup(k));
}

// ---------------------------------------------------------------------------
// Quoted minimums
// ---------------------------------------------------------------------------

/** Card text when a quoted arg could not be quoted: the build stops instead of sending no floor. */
export const NO_QUOTE = 'No minimum could be quoted for this trade, so it was not built. Try again in a moment.';

/** The same for the won price (Korean: only the Korean demo cards use it). */
export const NO_KRW_RATE = '지금 환율을 읽지 못해 거래를 만들지 않았습니다. 잠시 뒤 다시 시도해 주세요.';
export const needsKrwRate = (block: Pick<BlockDef, 'args'>) => block.args.some((a) => a.source === 'krwRate');

export class QuoteError extends BlockError {
  constructor(message: string) {
    super(message);
    this.name = 'QuoteError';
  }
}

const OUTPUT_PATH_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const FN_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** The ABI output a dotted path names ("result.amountOut"), or undefined. */
function outputAt(outputs: readonly AbiParameter[], path: string): { index: number[]; param: AbiParameter } | undefined {
  let params = outputs;
  const index: number[] = [];
  let found: AbiParameter | undefined;
  for (const part of path.split('.')) {
    const i = params.findIndex((o) => o.name === part);
    if (i < 0) return undefined;
    index.push(i);
    found = params[i];
    params = (found as { components?: readonly AbiParameter[] }).components ?? [];
  }
  return found && { index, param: found };
}

function validateQuoteSpec(q: QuoteSpec, at: string): void {
  if (!q || typeof q !== 'object') throw new BlockError(`${at}: quoted needs a quote spec`);
  if (typeof q.abi !== 'string') throw new BlockError(`${at}: quote.abi must be a string`);
  const fn = abiFunction(q.abi);
  if (q.to !== undefined && (typeof q.to !== 'string' || !isAddress(q.to))) throw new BlockError(`${at}: quote.to must be an address`);
  if (q.simulated !== undefined && typeof q.simulated !== 'boolean') throw new BlockError(`${at}: quote.simulated must be a boolean`);
  const readOnly = fn.stateMutability === 'view' || fn.stateMutability === 'pure';
  // A nonpayable quoter is only ever eth_called: it must be declared as such, on a fixed quoter.
  const simulatedQuoter = fn.stateMutability === 'nonpayable' && q.simulated === true && q.to !== undefined;
  if (!readOnly && !simulatedQuoter) {
    throw new BlockError(`${at}: quote function ${fn.name} must be view (or nonpayable with simulated: true on a fixed quote.to)`);
  }
  // A quote prices the call; it never carries a quoted arg of its own, at any depth (an `encoded`
  // arg in the quote would otherwise allow one, and quotedArgs never visits quote args).
  const hasQuoted = (specs: unknown): boolean => Array.isArray(specs) && specs.some((a: ArgSpec) => !!a && typeof a === 'object' && (a.source === 'quoted'
    || (a.source === 'tuple' && hasQuoted(a.components)) || (a.source === 'array' && hasQuoted(a.items))
    || (a.source === 'encoded' && hasQuoted(a.args))));
  if (hasQuoted(q.args)) throw new BlockError(`${at}: a quote's args cannot hold a quoted arg`);
  validateArgs(q.args, fn.inputs, `${at}.quote`, true);
  if (typeof q.output !== 'string' || !OUTPUT_PATH_RE.test(q.output)) throw new BlockError(`${at}: quote.output must name an output`);
  const out = outputAt(fn.outputs, q.output);
  if (!out || !/^uint\d*$/.test(out.param.type)) throw new BlockError(`${at}: quote.output ${q.output} must name a uint output of ${fn.name}`);
  const t = q.outToken as { param?: unknown; fn?: unknown; address?: unknown } | undefined;
  const keys = t && typeof t === 'object' ? Object.keys(t) : [];
  const ok = keys.length === 1 && ((typeof t!.param === 'string')
    || (typeof t!.fn === 'string' && FN_NAME_RE.test(t!.fn))
    || (typeof t!.address === 'string' && isAddress(t!.address)));
  if (!ok) throw new BlockError(`${at}: quote.outToken must be { param }, { fn } or { address }`);
}

/**
 * The block's quoted args, by arg name: top-level ones, and those inside an `encoded` arg (which
 * always carry an explicit name, see validateArgs).
 */
export function quotedArgs(block: Pick<BlockDef, 'abi' | 'args' | 'builtin'>): Array<{ arg: string; spec: QuoteSpec }> {
  if (!block.abi || block.builtin) return [];
  const fn = abiFunction(block.abi);
  const nested = (specs: ArgSpec[]): Array<{ arg: string; spec: QuoteSpec }> => specs.flatMap((a) => {
    if (a.source === 'quoted') return a.name ? [{ arg: a.name, spec: a.quote }] : [];
    if (a.source === 'tuple') return nested(a.components);
    if (a.source === 'array') return nested(a.items);
    if (a.source === 'encoded') return nested(a.args);
    return [];
  });
  return block.args.flatMap((a, i) => {
    if (a.source === 'quoted') return [{ arg: a.name ?? fn.inputs[i]?.name ?? String(i), spec: a.quote }];
    return nested([a]); // validateArgs allows these only inside an encoded arg
  });
}

/** One quote to read for a build: the view call and where the token received comes from. */
export interface BlockQuoteCall {
  arg: string;
  call: { to: `0x${string}`; data: `0x${string}` };
  /** The token received, or the call that returns it. */
  outToken: `0x${string}` | { to: `0x${string}`; data: `0x${string}` };
  spec: QuoteSpec;
}

/** The view calls that quote a block's minimums for one execution (same params as the tx). */
export function blockQuoteCalls(block: BlockDef, ctx: BuildBlockContext): BlockQuoteCall[] {
  const quoted = quotedArgs(block);
  if (!quoted.length) return [];
  const r = resolveAll(block, ctx);
  const to = blockTarget(block, ctx.creatorParams, ctx.userParams);
  return quoted.map(({ arg, spec }) => {
    const fn = abiFunction(spec.abi);
    const data = encodeFunctionData({ abi: [fn], functionName: fn.name, args: buildArgs(spec.args, fn.inputs, r, ctx) });
    const quoter = spec.to ?? to;
    const outToken = 'param' in spec.outToken
      ? r.values.get(spec.outToken.param) as `0x${string}`
      : 'address' in spec.outToken ? spec.outToken.address
      : { to, data: encodeFunctionData({ abi: parseAbi([`function ${spec.outToken.fn}() view returns (address)`]), functionName: spec.outToken.fn }) };
    return { arg, call: { to: quoter, data }, outToken, spec };
  });
}

/** Reads the amount a quote call returned (QuoteSpec.output). */
export function readQuoteOutput(spec: QuoteSpec, data: `0x${string}`): bigint {
  const fn = abiFunction(spec.abi);
  const out = outputAt(fn.outputs, spec.output);
  let v: unknown;
  try {
    const decoded = decodeFunctionResult({ abi: [fn], functionName: fn.name, data });
    // One output decodes to the value itself; several to an array; named tuples to objects.
    v = (fn.outputs.length === 1 ? [decoded] : decoded as unknown[])[out!.index[0]];
    for (const part of spec.output.split('.').slice(1)) v = (v as Record<string, unknown> | undefined)?.[part];
  } catch {
    throw new QuoteError(NO_QUOTE);
  }
  if (typeof v !== 'bigint') throw new QuoteError(NO_QUOTE);
  return v;
}

/** The minimum to require: the quoted amount less `slippageBps`, rounded down. */
export function quotedMinimum(expected: bigint, slippageBps = QUOTE_SLIPPAGE_BPS): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) throw new QuoteError('invalid slippage');
  return (expected * BigInt(10_000 - slippageBps)) / 10_000n;
}

/** What `eth_call` needs: viem's PublicClient fits. */
export interface QuoteClient {
  call(args: { to: `0x${string}`; data: `0x${string}` }): Promise<{ data?: `0x${string}` }>;
}

/** One quoted minimum, with what the card shows. */
export interface QuotedMinimum {
  arg: string;
  /** The amount the target quoted for this call right now (raw units). */
  expected: bigint;
  /** What the transaction requires: expected less the slippage. */
  minimum: bigint;
  slippageBps: number;
  token: `0x${string}`;
  symbol: string;
  decimals: number;
}

const ERC20_META = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)']);

/**
 * Quotes every quoted arg of a block for one execution: calls the target's quote view with the
 * very amounts the tx will carry and applies the slippage. Throws a QuoteError (never returns a
 * floor of 1) when the target cannot quote, the RPC fails, or the quote is zero.
 */
export async function quoteBlock(client: QuoteClient, block: BlockDef, ctx: BuildBlockContext, slippageBps = QUOTE_SLIPPAGE_BPS): Promise<QuotedMinimum[]> {
  const calls = blockQuoteCalls(block, ctx);
  const read = async (c: { to: `0x${string}`; data: `0x${string}` }) => {
    let res: { data?: `0x${string}` };
    try { res = await client.call(c); } catch { throw new QuoteError(NO_QUOTE); }
    if (!res.data || res.data === '0x') throw new QuoteError(NO_QUOTE);
    return res.data;
  };
  return Promise.all(calls.map(async (q) => {
    const expected = readQuoteOutput(q.spec, await read(q.call));
    const minimum = quotedMinimum(expected, slippageBps);
    if (minimum <= 0n) throw new QuoteError(NO_QUOTE);
    let token: `0x${string}`;
    if (typeof q.outToken === 'string') token = q.outToken;
    else {
      const [t] = decodeAbiParameters([{ type: 'address' }], await read(q.outToken));
      token = t;
    }
    let symbol = 'tokens';
    let decimals = 18;
    try {
      symbol = decodeFunctionResult({ abi: ERC20_META, functionName: 'symbol', data: await read({ to: token, data: encodeFunctionData({ abi: ERC20_META, functionName: 'symbol' }) }) });
      decimals = Number(decodeFunctionResult({ abi: ERC20_META, functionName: 'decimals', data: await read({ to: token, data: encodeFunctionData({ abi: ERC20_META, functionName: 'decimals' }) }) }));
    } catch { /* the minimum still holds; the card names the token generically */ }
    return { arg: q.arg, expected, minimum, slippageBps, token, symbol, decimals };
  }));
}
