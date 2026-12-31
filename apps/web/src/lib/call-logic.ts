import { formatEther, formatUnits } from 'viem';
import {
  buildMintTx, buildRegisterNameTx, buildStampTx, buildTransferTx,
  buildBlockTx, buildBlockApprovals, renderBlockMessage, blockUserParams, blockTarget,
  blockRegistry, isRouted, routeTx, cardIdOf, isTokenRouted, routeTokenTx, resolveTokenRoute,
  feeInclusiveParams, applyFeeInclusive, isTokenRoutedOnSomePicks, tokenRouteMayVary, FeeInclusiveError, textRuleHint, JEBI_NAME_RULE,
  ADDRESSES, CHAIN_ID, JEBI_NAMES_ADDRESS, JEBI_NFT_ADDRESS, JEBI_DEPLOYMENTS, CHAIN_MAX_STAGES, CHAIN_MIN_STAGES,
  type LinkedCall, type CallGetResponse, type CallParameter,
  type CallPostResponse, type DojangStatus, type BlockDef, type BlockRegistry, type RouterConfig,
  type ChainStage, type StageSummary, type RegistryRecord, type ParamField, onchainInfo, KNOWN_TOKEN_SYMBOLS, KNOWN_TOKEN_DECIMALS,
  ammoraPrecheck, hasAmmoraPrecheck, pabalPrecheck, hasPabalPrecheck, blockGates, gatePrecheck, needsKrwRate, type PrecheckClient, pickerOptions, hasRunnerTarget, blockTargetOptions, offeredTargetOptions,
  quoteBlock, quotedArgs, QuoteError, type QuoteClient, type QuotedMinimum, type BuildBlockContext,
} from '@jebi/core';
import { decodeFunctionData, parseAbi } from 'viem';
import type { KrwRate } from './krw-rate';

export class CallError extends Error {
  constructor(msg: string, public status = 400) { super(msg); }
}

export interface BlinkRow {
  shortId: string; template: string; creator: string;
  title: string; description: string; icon: string; params: string;
}

/** Every template kind a flow stage can be made of — 'flow' itself cannot nest. */
export const STAGE_KINDS = ['transfer', 'mint', 'stamp', 'name'] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

/** Every template a stored card may have. */
export const TEMPLATES = [...STAGE_KINDS, 'flow', 'chain'] as const;

/** The union of every kind's params; the builders reject whatever the kind at hand needs. */
export interface KindParams {
  recipient?: string;
  token?: string | null;
  nftContract?: string;
  eventId?: string;
  registrar?: string;
}

export interface FlowStage {
  kind: StageKind;
  /** Optional override for the stage button text; defaults to the standalone label. */
  label?: string;
  params: KindParams;
}

export const FLOW_MIN_STAGES = 2;
export const FLOW_MAX_STAGES = 5;
export { CHAIN_MIN_STAGES, CHAIN_MAX_STAGES };

/** Shared by GET and POST: the registry to resolve blocks from, and the optional commission router. */
interface RegistryOpts {
  /** Defaults to the curated seed registry. */
  registry?: BlockRegistry;
  /**
   * JebiRouter config (JEBI_ROUTER); undefined → every call is built directly. Set → routable
   * stages become `route` / `pay` and blocks with a `tokenRoute` become `routeToken` calls.
   */
  router?: RouterConfig;
  /** @deprecated Same contract as `router` now; when given it is used for token routing. */
  routerV2?: RouterConfig;
  /**
   * JebiRegistry records by slug (JEBI_REGISTRY). Undefined (flag unset or chain unreadable) →
   * summaries are exactly as before. Set → each block stage gets `onchain`, and counts as verified
   * only if the seed says so AND the registry says Verified AND the spec hash matches.
   */
  onchain?: Map<string, RegistryRecord>;
  /** JEBI_RELAYER_KEY set: mark stages whose block is `sponsorable` (`sponsorable: true`). */
  sponsor?: boolean;
}

export interface GetOpts extends RegistryOpts {
  baseUrl: string;
  /** The creator's DOJANG status. Pass `{ verified: false, source: null }` for an unsigned (legacy) card. */
  dojang: DojangStatus;
  /** The creator signed the card at creation (web audit C-2). */
  signed?: boolean;
  /** The creator is a JEBI Partner (JEBI_VERIFIED_CREATORS). */
  partner?: boolean;
  stage?: number;
}

export interface PostOpts extends RegistryOpts {
  baseUrl: string;
  stampSchemaUid: `0x${string}`;
  now: bigint;
  /**
   * Unused for names since JebiNames checks Dojang on chain; still accepted (and used elsewhere for
   * the trust badge) so callers need not change.
   */
  demoAttestations?: Record<string, `0x${string}`>;
  /** Quoted minimums for the stage being built (quotePost); a stage with a quoted arg needs them. */
  quotes?: QuotedMinimum[];
  /** The signed won price for a dKRW buy (ratePost). */
  krwRate?: KrwRate;
}

/** The router that builds `routeToken` stages: the single JebiRouter (or a legacy `routerV2`). */
const tokenRouter = (opts: RegistryOpts) => opts.routerV2 ?? opts.router;

/** The retired demo registrar: legacy 'name' cards that point at it now claim on JebiNames. */
const LEGACY_NAMES = JEBI_DEPLOYMENTS.legacy['JebiNames (demo)'];
const registrarOf = (p: KindParams) => (same(p.registrar, LEGACY_NAMES) ? JEBI_NAMES_ADDRESS : p.registrar);

/**
 * A text input's rules on the card (pattern, length, the rule in words), so the card can check
 * what is typed before anything is sent. The server checks the same rules again.
 */
function textParameter(
  p: CallParameter, rule: { label: string; pattern?: string; minLength?: number; maxLength?: number; maxBytes?: number },
): CallParameter {
  const out: CallParameter = { ...p };
  if (rule.pattern) out.pattern = rule.pattern;
  if (rule.minLength !== undefined) out.minLength = rule.minLength;
  if (rule.maxLength !== undefined) out.maxLength = rule.maxLength;
  if (rule.maxBytes !== undefined) out.maxBytes = rule.maxBytes;
  const hint = textRuleHint(rule);
  if (hint) out.hint = hint;
  return out;
}

/** A block's user input as a card parameter; string inputs carry their rules. */
function blockParameter(f: ParamField): CallParameter {
  const p: CallParameter = { name: f.name, label: f.label, required: f.required };
  const picks = pickerOptions(f);
  if (picks?.length) return { ...p, options: picks };
  return f.unit === 'string' ? textParameter(p, f) : p;
}

/** The card shape of one kind: its button label, its query placeholders, its inputs. */
const CARD_BY_KIND: Record<StageKind, { label: string; query: string; parameters?: CallParameter[] }> = {
  transfer: {
    label: 'Send', query: 'amount={amount}',
    parameters: [{ name: 'amount', label: 'Amount (ETH)', required: true }],
  },
  mint: { label: 'Mint NFT', query: '' },
  stamp: { label: 'Stamp it', query: '' },
  name: {
    label: 'Claim name', query: 'name={name}',
    parameters: [textParameter({ name: 'name', label: JEBI_NAME_RULE.label, required: true }, JEBI_NAME_RULE)],
  },
};

function isStageKind(value: unknown): value is StageKind {
  return STAGE_KINDS.includes(value as StageKind);
}

/** Reads the stages out of a 'flow' blink's params, or refuses the whole card. */
function readStages(params: unknown): FlowStage[] {
  const stages = (params as { stages?: unknown } | null)?.stages;
  const bad = new CallError('invalid flow definition', 500);
  if (!Array.isArray(stages)) throw bad;
  if (stages.length < FLOW_MIN_STAGES || stages.length > FLOW_MAX_STAGES) throw bad;
  for (const stage of stages) {
    if (!stage || typeof stage !== 'object') throw bad;
    if (!isStageKind((stage as FlowStage).kind)) throw bad;
  }
  return stages as FlowStage[];
}

/** A stage of a 'chain' card with its registry block resolved. */
interface ChainStageResolved { stage: ChainStage; block: BlockDef }

/**
 * Reads the stages out of a 'chain' blink's params. A stored card whose shape is broken, or that
 * refers to a block no longer in the registry, cannot render: that is a server-data fault (500).
 */
function readChainStages(params: unknown, registry: BlockRegistry): ChainStageResolved[] {
  const stages = (params as { stages?: unknown } | null)?.stages;
  const bad = new CallError('invalid card definition', 500);
  if (!Array.isArray(stages) || stages.length < CHAIN_MIN_STAGES || stages.length > CHAIN_MAX_STAGES) throw bad;
  return stages.map((s) => {
    if (!s || typeof s !== 'object' || typeof (s as ChainStage).blockId !== 'string') throw bad;
    const block = registry.get((s as ChainStage).blockId);
    if (!block) throw new CallError(`unknown block ${(s as ChainStage).blockId}`, 500);
    const stage = s as ChainStage;
    return { stage: { ...stage, params: stage.params ?? {} }, block };
  });
}

function assertStageIndex(stage: number, total: number): number {
  if (!Number.isInteger(stage) || stage < 0 || stage >= total) throw new CallError('invalid stage');
  return stage;
}

function parseParams(blink: BlinkRow): unknown {
  try {
    return JSON.parse(blink.params);
  } catch {
    throw new CallError('invalid card definition', 500);
  }
}

// ---------------------------------------------------------------------------
// Stage summaries (trust metadata, listings)
// ---------------------------------------------------------------------------

const same = (a: string | null | undefined, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

function blockSummary(
  block: BlockDef, index: number, total: number, label: string, router?: RouterConfig,
  routerV2?: RouterConfig, creatorParams?: Record<string, unknown>, onchain?: Map<string, RegistryRecord>, sponsor?: boolean,
): StageSummary {
  const tokenRouted = isTokenRouted(block, routerV2, creatorParams);
  const summary: StageSummary = {
    index, total, blockId: block.id, blockName: block.name, category: block.category, projectName: block.project.name,
    projectVerified: block.project.verified, chainId: block.chainId, label,
    routed: isRouted(block, router) || tokenRouted,
  };
  // A runner-picked target routed for some picks only: neither promise nor deny the commission.
  if (!summary.routed && isTokenRoutedOnSomePicks(block, routerV2)) summary.routedOnSome = true;
  // What the user's wallet will call and approve (web audit C-3): the target, and the spender of
  // any ERC-20 approval — the router when token-routed, else the block's own approval spender(s).
  try {
    // A runner-picked target is not known until the runner picks: no `target`, but a routed
    // stage still names its only spender (the router).
    const target = hasRunnerTarget(block) ? null : blockTarget(block, creatorParams ?? {});
    if (target) summary.target = target.toLowerCase() as `0x${string}`;
    if (tokenRouted) {
      summary.spenders = [routerV2!.address.toLowerCase() as `0x${string}`];
      const token = block.tokenRoute!.tokenIn.toLowerCase() as `0x${string}`;
      summary.approve = [{ token, symbol: block.tokenRoute!.symbol, spender: summary.spenders[0], spenderName: 'JEBI router' }];
    } else if (block.approvals?.length && target) {
      summary.spenders = [...new Set(block.approvals.map((a) => (a.spender === 'target' ? target : a.spender).toLowerCase() as `0x${string}`))];
      summary.approve = block.approvals.map((a) => ({
        token: a.token.toLowerCase() as `0x${string}`, symbol: tokenSymbol(a.token),
        spender: (a.spender === 'target' ? target : a.spender).toLowerCase() as `0x${string}`, spenderName: block.project.name,
      }));
    }
  } catch { /* no creator params (block listing) or a broken stage: no target to show */ }
  if (onchain) {
    const info = onchainInfo(block, onchain.get(block.id));
    summary.onchain = info;
    summary.projectVerified = block.project.verified && info.status === 'verified' && info.specHashMatches;
  }
  if (sponsor && block.sponsorable && block.chainId === CHAIN_ID) summary.sponsorable = true;
  return summary;
}

export const tokenSymbol = (token: string) => KNOWN_TOKEN_SYMBOLS[token.toLowerCase()] ?? 'tokens';
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const APPROVE = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);

/**
 * The plain-words review of what the wallet is about to be asked (shown before it opens): each
 * approval's token, exact amount and named spender, then the call and its ETH.
 */
function reviewOf(res: CallPostResponse, block: BlockDef, decimalsFor: (token: string) => number, router?: RouterConfig): NonNullable<CallPostResponse['review']> {
  const routerAddr = router?.address.toLowerCase();
  const nameOf = (a: string) => (a.toLowerCase() === routerAddr ? 'JEBI router' : block.project.name);
  const approvals = (res.approvals ?? []).map((t) => {
    const { args } = decodeFunctionData({ abi: APPROVE, data: t.data });
    const [spender, amount] = args as readonly [`0x${string}`, bigint];
    return {
      token: t.to.toLowerCase() as `0x${string}`, symbol: tokenSymbol(t.to), amount: formatUnits(amount, decimalsFor(t.to)),
      spender: spender.toLowerCase() as `0x${string}`, spenderName: nameOf(spender),
    };
  });
  const target = res.transaction.to.toLowerCase() as `0x${string}`;
  const targetName = target === routerAddr ? `JEBI router → ${block.project.name}` : block.project.name;
  const value = formatEther(BigInt(res.transaction.value));
  const parts = approvals.map((a) => `Approve ${a.amount} ${a.symbol} for ${a.spenderName} (${short(a.spender)})`);
  parts.push(`call ${targetName} (${short(target)})${value !== '0' ? ` sending ${value} ETH` : ''}`);
  const summary = parts.join(', then ');
  return { summary: summary.charAt(0).toUpperCase() + summary.slice(1) + '.', approvals, target, targetName, value };
}

/**
 * Legacy kinds map onto a registry block only when they call the very contract that block does;
 * a mint/name stage pointed at some other contract, or an ERC-20 transfer, is reported unverified.
 */
function legacySummary(kind: StageKind, params: KindParams, index: number, total: number, label: string, registry: BlockRegistry): StageSummary {
  const seed = (id: string) => registry.get(id);
  const unverified = (blockName: string, projectName: string): StageSummary => ({
    index, total, blockId: null, blockName, projectName, projectVerified: false, chainId: CHAIN_ID, label, routed: false,
  });
  let block: BlockDef | undefined;
  if (kind === 'transfer') block = params.token ? undefined : seed('jebi.eth.transfer');
  if (kind === 'mint') block = same(params.nftContract, JEBI_NFT_ADDRESS) ? seed('jebi.nft.mint') : undefined;
  if (kind === 'stamp') block = seed('jebi.eas.stamp');
  if (kind === 'name') block = same(registrarOf(params), JEBI_NAMES_ADDRESS) ? seed('jebi.names.claim') : undefined;
  if (block) return { ...blockSummary(block, index, total, label), routed: false };
  if (kind === 'transfer') return unverified('Send ERC-20 token', 'ERC-20 token');
  if (kind === 'mint') return unverified('Mint NFT', 'Unlisted NFT contract');
  if (kind === 'name') return unverified('Claim name', 'Unlisted registrar');
  return unverified(CARD_BY_KIND[kind].label, 'Unknown');
}

/** Summaries of every stage of a card. Throws CallError(500) for an unrenderable card. */
export function stageSummaries(blink: BlinkRow, opts: RegistryOpts = {}): StageSummary[] {
  const registry = opts.registry ?? blockRegistry;
  const params = parseParams(blink);
  if (blink.template === 'chain') {
    const stages = readChainStages(params, registry);
    return stages.map(({ stage, block }, i) =>
      blockSummary(block, i, stages.length, stage.label || block.label, opts.router, tokenRouter(opts), stage.params, opts.onchain, opts.sponsor));
  }
  if (blink.template === 'flow') {
    const stages = readStages(params);
    return stages.map((s, i) => legacySummary(s.kind, s.params ?? {}, i, stages.length, s.label || CARD_BY_KIND[s.kind].label, registry));
  }
  if (isStageKind(blink.template)) {
    return [legacySummary(blink.template, (params ?? {}) as KindParams, 0, 1, CARD_BY_KIND[blink.template].label, registry)];
  }
  throw new CallError(`unknown template ${blink.template}`, 500);
}

/** Like stageSummaries, but never throws — a broken card lists with no stages. */
export function safeStageSummaries(blink: BlinkRow, opts: RegistryOpts = {}): StageSummary[] {
  try {
    return stageSummaries(blink, opts);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// GET
// ---------------------------------------------------------------------------

export function toGetResponse(blink: BlinkRow, opts: GetOpts): CallGetResponse {
  const registry = opts.registry ?? blockRegistry;
  const post = (qs = '') => `${opts.baseUrl}/api/calls/${blink.shortId}${qs}`;
  const card = (label: string, query: string, parameters: CallParameter[] | undefined, prefix = ''): { label: string; calls: LinkedCall[] } => {
    const qs = [prefix, query].filter(Boolean).join('&');
    return { label, calls: [{ href: post(qs ? `?${qs}` : ''), label, parameters }] };
  };
  const kindCard = (label: string, kind: StageKind, prefix = '') =>
    card(label, CARD_BY_KIND[kind].query, CARD_BY_KIND[kind].parameters, prefix);

  let byTemplate: { label: string; calls: LinkedCall[] } | undefined;
  let index = 0;
  let commission: CallGetResponse['commission'];
  let commissionOnSome: CallGetResponse['commissionOnSome'];
  if (blink.template === 'flow') {
    const stages = readStages(parseParams(blink));
    index = assertStageIndex(opts.stage ?? 0, stages.length);
    const stage = stages[index];
    const label = `Stage ${index + 1}/${stages.length} — ${stage.label || CARD_BY_KIND[stage.kind].label}`;
    byTemplate = kindCard(label, stage.kind, `stage=${index}`);
  } else if (blink.template === 'chain') {
    const stages = readChainStages(parseParams(blink), registry);
    index = assertStageIndex(opts.stage ?? 0, stages.length);
    const { stage, block } = stages[index];
    const multi = stages.length > 1;
    const base = stage.label || block.label;
    const label = multi ? `Stage ${index + 1}/${stages.length} — ${base}` : base;
    const fields = blockUserParams(block);
    const query = fields.map((f) => `${f.name}={${f.name}}`).join('&');
    const parameters = fields.length
      ? fields.map(blockParameter)
      : undefined;
    byTemplate = card(label, query, parameters, multi ? `stage=${index}` : '');
    const tr = tokenRouter(opts);
    // A typed amount includes the commission; a fixed or creator-set price carries it on top.
    const inclusive = feeInclusiveParams(block, opts.router, tr, stage.params).length > 0;
    if (isRouted(block, opts.router)) commission = { bps: opts.router.feeBps, router: opts.router.address, inclusive };
    else if (isTokenRouted(block, tr, stage.params)) {
      commission = { bps: tr.feeBps, router: tr.address, token: block.tokenRoute!.tokenIn, symbol: block.tokenRoute!.symbol, inclusive };
    } else if (isTokenRoutedOnSomePicks(block, tokenRouter(opts))) {
      // (tr is narrowed away by the isTokenRouted guard above.)
      const r = tokenRouter(opts)!;
      // Only some of the runner's picks are routed: say so (the POST review says which applies),
      // with the fee mode the POST uses for a routed pick (stageContext decides it per pick).
      const param = (block.target as { param: string }).param;
      const pick = offeredTargetOptions(block).find((t) => isTokenRouted(block, r, stage.params, { [param]: t }));
      const pickInclusive = feeInclusiveParams(block, opts.router, r, stage.params, { [param]: pick }).length > 0;
      commissionOnSome = { bps: r.feeBps, router: r.address, token: block.tokenRoute!.tokenIn, symbol: block.tokenRoute!.symbol, inclusive: pickInclusive };
    }
  } else if (isStageKind(blink.template)) {
    byTemplate = kindCard(CARD_BY_KIND[blink.template].label, blink.template);
  }
  if (!byTemplate) throw new CallError(`unknown template ${blink.template}`, 500);

  const stages = stageSummaries(blink, opts);
  const res: CallGetResponse = {
    icon: blink.icon, title: blink.title, description: blink.description,
    label: byTemplate.label, links: { calls: byTemplate.calls },
    creator: { address: blink.creator as `0x${string}`, dojang: opts.dojang, signed: opts.signed ?? false, ...(opts.partner ? { partner: true } : {}) },
    stages,
    stage: index,
    chainId: stages[index]?.chainId ?? CHAIN_ID,
    trust: { dojang: opts.dojang, blocksVerified: stages.every((s) => s.projectVerified) },
  };
  if (commission) res.commission = commission;
  else if (commissionOnSome) res.commissionOnSome = commissionOnSome;
  return res;
}

// ---------------------------------------------------------------------------
// POST
// ---------------------------------------------------------------------------

/** Encodes one kind's transaction. Shared by standalone templates and flow stages. */
function buildForKind(
  kind: StageKind, params: KindParams, query: Record<string, string>,
  account: `0x${string}`, opts: PostOpts,
): CallPostResponse {
  try {
    if (kind === 'transfer') {
      // Web audit C-4: these cards scaled every amount by 1e18 whatever the token's decimals were.
      if (params.token) throw new CallError('This legacy token-transfer card is retired: its amount could not be shown in the token\'s real units. Ask the creator for a new card.', 410);
      const amount = query.amount ?? '';
      return { transaction: buildTransferTx({ recipient: params.recipient ?? '', token: params.token ?? null, amountEth: amount }),
        message: `Sending ${amount} to ${params.recipient}` };
    }
    if (kind === 'mint') {
      return { transaction: buildMintTx({ nftContract: params.nftContract ?? '', account }), message: 'Minting 1 GOURD' };
    }
    if (kind === 'stamp') {
      return { transaction: buildStampTx({ schemaUid: opts.stampSchemaUid, eventId: params.eventId ?? '', account, stampedAt: opts.now }),
        message: `Stamping ${params.eventId}` };
    }
    // JebiNames itself checks the caller's Dojang verification (DojangScroll) on chain.
    const name = query.name ?? '';
    return { transaction: buildRegisterNameTx({ registrar: registrarOf(params) ?? '', name }),
      message: `Claiming ${name}.jebi` };
  } catch (e) {
    if (e instanceof CallError) throw e;
    throw new CallError((e as Error).message, 400);
  }
}

/** "1%" / "0.25%" from basis points. */
export function formatBps(bps: number): string {
  return `${(bps / 100).toString()}%`;
}

/**
 * Plain-words commission note appended to a routed call's message. `inclusive`: the runner typed
 * the amount and the commission came out of it; otherwise (a fixed price) it is on top.
 */
export function commissionMessage(bps: number, amount: bigint, fee: bigint, total: bigint, inclusive = false): string {
  if (amount === 0n) return `Routed through the JEBI router — no commission, since this call sends no ETH.`;
  if (inclusive) return `Includes a ${formatBps(bps)} JEBI commission: ${formatEther(fee)} ETH of the ${formatEther(total)} ETH you send (${formatEther(amount)} ETH reaches the app).`;
  return `Includes a ${formatBps(bps)} JEBI commission: ${formatEther(fee)} ETH on top of the ${formatEther(amount)} ETH price (${formatEther(total)} ETH total).`;
}

/** Plain-words commission note for a token-routed call (JebiRouter routeToken). */
export function tokenCommissionMessage(bps: number, amount: bigint, fee: bigint, total: bigint, decimals: number, symbol: string, inclusive = false): string {
  const f = (v: bigint) => `${formatUnits(v, decimals)} ${symbol}`;
  const tail = `You approve the JEBI router for ${f(total)} instead of the app; the commission is charged only on what the app actually spends, the rest comes back.`;
  if (inclusive) return `Includes a ${formatBps(bps)} JEBI commission: at most ${f(fee)} of the ${f(total)} you spend (the app gets up to ${f(amount)}). ${tail}`;
  return `Includes a ${formatBps(bps)} JEBI commission: ${f(fee)} on top of the ${f(amount)} price (${f(total)} total). ${tail}`;
}

/**
 * The build context of one stage: the runner's typed amounts, net of the commission when the stage
 * is routed fee-inclusive, so the call, its approvals and its quote all use the same figures.
 */
function stageContext(
  blink: BlinkRow, block: BlockDef, stage: ChainStage, query: Record<string, string>,
  account: `0x${string}`, opts: Omit<PostOpts, 'baseUrl' | 'stampSchemaUid'> & { stampSchemaUid?: `0x${string}` },
): { ctx: BuildBlockContext; inclusiveParams: ReturnType<typeof feeInclusiveParams> } {
  const tr = tokenRouter(opts);
  // The runner's pick decides (query), so a routed pick is fee-inclusive whatever else is offered.
  const inclusiveParams = feeInclusiveParams(block, opts.router, tr, stage.params, query);
  const feeBps = isTokenRouted(block, tr, stage.params, query) ? tr.feeBps : opts.router?.feeBps ?? 0;
  let userParams: Record<string, unknown> = query;
  try {
    if (inclusiveParams.length) userParams = applyFeeInclusive(query, inclusiveParams, feeBps).userParams;
  } catch (e) {
    if (e instanceof FeeInclusiveError) throw new CallError(e.message, 400);
    throw e;
  }
  const ctx: BuildBlockContext = {
    creatorParams: stage.params, userParams, account,
    creator: blink.creator.toLowerCase(), now: opts.now,
    builtin: { stampSchemaUid: opts.stampSchemaUid },
  };
  if (opts.krwRate) ctx.krwRate = opts.krwRate.encoded;
  if (opts.quotes?.length) ctx.quotes = Object.fromEntries(opts.quotes.map((q) => [q.arg, q.minimum]));
  return { ctx, inclusiveParams };
}

/** "9,412.0491" — a token amount for the card, at most 4 decimals, thousands separated. */
export function formatTokenAmount(raw: bigint, decimals: number): string {
  const [whole, frac = ''] = formatUnits(raw, decimals).split('.');
  const cut = frac.slice(0, 4).replace(/0+$/, '');
  const out = `${BigInt(whole).toLocaleString('en-US')}${cut ? `.${cut}` : ''}`;
  return out === '0' && raw > 0n ? '<0.0001' : out;
}

/** "You receive at least 9,412.04 DXGT (quoted now, less 1% slippage)." */
export function receiveLine(q: Pick<QuotedMinimum, 'minimum' | 'decimals' | 'symbol' | 'slippageBps'>): string {
  return `You receive at least ${formatTokenAmount(q.minimum, q.decimals)} ${q.symbol} (quoted now, less ${formatBps(q.slippageBps)} slippage).`;
}

/** Encodes one registry block's transaction, routed through JebiRouter when configured and allowed. */
function buildForBlock(
  blink: BlinkRow, block: BlockDef, stage: ChainStage, query: Record<string, string>,
  account: `0x${string}`, opts: PostOpts,
): CallPostResponse {
  const tr = tokenRouter(opts);
  // Fee-inclusive typed amounts: the runner's figure is the total spent, so the block is built
  // with the amount that leaves room for the commission (a + fee(a) <= typed, router rounding).
  const { ctx, inclusiveParams } = stageContext(blink, block, stage, query, account, opts);
  const inclusive = inclusiveParams.length > 0;
  let res: CallPostResponse;
  try {
    const transaction = buildBlockTx(block, ctx);
    const approvals = buildBlockApprovals(block, ctx);
    // The message names what the runner typed, not the amount net of the commission.
    res = { transaction, message: renderBlockMessage(block, { ...ctx, userParams: query }) };
    if (approvals.length) res.approvals = approvals;
  } catch (e) {
    // A quoted arg without its quote: the card says no minimum could be quoted (never a floor of 1).
    if (e instanceof QuoteError) throw new CallError(e.message, 409);
    throw new CallError((e as Error).message, 400);
  }
  if (isTokenRouted(block, tr, stage.params, query)) {
    const route = resolveTokenRoute(block, ctx)!;
    const routed = routeTokenTx(res.transaction, {
      router: tr, creator: blink.creator.toLowerCase() as `0x${string}`, cardId: cardIdOf(blink.shortId),
      tokenIn: route.tokenIn, amount: route.amount, sweep: route.sweep,
    });
    res.transaction = routed.transaction;
    // The user approves the router (amount + fee) instead of the target (validation guarantees the
    // block's only approvals are of tokenIn).
    res.approvals = [routed.approval];
    const tokenInclusive = inclusiveParams.some((p) => p.mode === 'token');
    res.message = `${res.message}. ${tokenCommissionMessage(tr.feeBps, routed.amount, routed.fee, routed.total, route.decimals, route.symbol, tokenInclusive)}`;
    res.commission = {
      bps: tr.feeBps, router: tr.address,
      fee: routed.fee.toString(), amount: routed.amount.toString(), total: routed.total.toString(),
      token: route.tokenIn, symbol: route.symbol, decimals: route.decimals, inclusive: tokenInclusive,
    };
  } else if (isRouted(block, opts.router)) {
    const routed = routeTx(res.transaction, {
      router: opts.router, creator: blink.creator.toLowerCase() as `0x${string}`, cardId: cardIdOf(blink.shortId),
    });
    res.transaction = routed.transaction;
    res.message = `${res.message}. ${commissionMessage(opts.router.feeBps, routed.amount, routed.fee, routed.total, inclusive)}`;
    res.commission = {
      bps: opts.router.feeBps, router: opts.router.address,
      fee: routed.fee.toString(), amount: routed.amount.toString(), total: routed.total.toString(), inclusive,
    };
  }
  // The decimals of each approved token: from the amount param's unit (the block definition).
  const decimalsFor = (token: string) => {
    if (block.tokenRoute && block.tokenRoute.tokenIn.toLowerCase() === token.toLowerCase()) return resolveTokenRoute(block, ctx)?.decimals ?? 18;
    const a = block.approvals?.find((x) => x.token.toLowerCase() === token.toLowerCase());
    const f = a?.amountParam ? blockUserParams(block).find((p) => p.name === a.amountParam) : undefined;
    return f?.decimals ?? (f?.unit === 'ether' ? 18 : f?.unit === 'raw' ? 0 : 18);
  };
  res.review = reviewOf(res, block, decimalsFor, tr ?? opts.router);
  // The quoted minimum leads the review, so the runner reads it before the wallet opens.
  const quoted = quotedArgs(block).flatMap(({ arg }) => opts.quotes?.filter((q) => q.arg === arg) ?? []);
  if (quoted.length) {
    const lines = quoted.map(receiveLine);
    res.review.summary = `${lines.join(' ')} ${res.review.summary}`;
    res.review.receive = quoted.map((q) => ({
      token: q.token.toLowerCase() as `0x${string}`, symbol: q.symbol, decimals: q.decimals,
      minimum: q.minimum.toString(), expected: q.expected.toString(), slippageBps: q.slippageBps,
    }));
    res.message = `${res.message}${res.message?.endsWith('.') ? '' : '.'} ${lines.join(' ')}`;
  }
  if (needsKrwRate(block) && opts.krwRate) {
    const { krwPerEth, ethUsdt, krwUsdt } = opts.krwRate;
    const amount = (BigInt(res.transaction.value) * krwPerEth).toString();
    const won = (n: number | bigint) => n.toLocaleString('en-US');
    const line = `${formatTokenAmount(BigInt(amount), 18)} dKRW를 받습니다. 1 ETH = ${won(krwPerEth)}원 (ETH/USDT ${won(ethUsdt)} × 업비트 KRW/USDT ${won(krwUsdt)}), 10분간 유효합니다.`;
    res.review.summary = `${line} ${res.review.summary}`;
    res.review.receive = [{ token: block.target as `0x${string}`, symbol: 'dKRW', decimals: 18, minimum: amount, expected: amount, slippageBps: 0 }];
    res.message = `${res.message}. ${line}`;
  }
  return res;
}

function readPostStage(query: Record<string, string>, total: number): number {
  const raw = query.stage ?? '0';
  if (!/^\d+$/.test(raw)) throw new CallError('invalid stage');
  return assertStageIndex(Number(raw), total);
}

export function toPostResponse(
  blink: BlinkRow, query: Record<string, string>, account: `0x${string}`, opts: PostOpts,
): CallPostResponse {
  const params = parseParams(blink);
  const nextHref = (index: number) => `${opts.baseUrl}/api/calls/${blink.shortId}?stage=${index + 1}`;

  if (blink.template === 'flow') {
    const stages = readStages(params);
    const index = readPostStage(query, stages.length);
    const stage = stages[index];
    const res = buildForKind(stage.kind, stage.params, query, account, opts);
    // The last stage ends the flow, so it deliberately carries no next link.
    if (index + 1 >= stages.length) return res;
    return { ...res, next: { href: nextHref(index) } };
  }

  if (blink.template === 'chain') {
    const stages = readChainStages(params, opts.registry ?? blockRegistry);
    const index = readPostStage(query, stages.length);
    const { stage, block } = stages[index];
    const res = buildForBlock(blink, block, stage, query, account, opts);
    if (index + 1 >= stages.length) return res;
    return { ...res, next: { href: nextHref(index) } };
  }

  if (isStageKind(blink.template)) return buildForKind(blink.template, params as KindParams, query, account, opts);
  throw new CallError(`unknown template ${blink.template}`, 500);
}

/**
 * Live pre-check of the stage a POST would build (see @jebi/core ammoraPrecheck, pabalPrecheck): throws a 409
 * CallError with a plain message when the chain says the call would be rejected, so the card shows
 * it before any approval. Unreadable chain or a broken card: no-op (toPostResponse reports those).
 */
export async function precheckPost(
  blink: BlinkRow, query: Record<string, string>, account: `0x${string}`, client: PrecheckClient,
  opts: RegistryOpts = {}, now?: number,
): Promise<void> {
  if (blink.template !== 'chain') return;
  let block: BlockDef;
  let target: `0x${string}`;
  try {
    const stages = readChainStages(parseParams(blink), opts.registry ?? blockRegistry);
    const { stage, block: b } = stages[readPostStage(query, stages.length)];
    if (!hasAmmoraPrecheck(b) && !hasPabalPrecheck(b) && !blockGates(b.id).length) return;
    block = b;
    target = blockTarget(b, stage.params, query);
  } catch {
    return;
  }
  const input = { block, target, account, now };
  const message = blockGates(block.id).length ? await gatePrecheck(client, block.id, account, query) : hasPabalPrecheck(block) ? await pabalPrecheck(client, input) : await ammoraPrecheck(client, input);
  if (message) throw new CallError(message, 409);
}

/**
 * Quotes the minimum received for the stage a POST would build (see @jebi/core quoteBlock), with
 * the same amounts the transaction carries: the runner's typed amount net of the router commission
 * when the stage is routed fee-inclusive. Returns undefined when the stage quotes nothing. When a
 * quote cannot be had (graduated curve, RPC failure, zero), throws a 409 CallError with the card
 * text: the trade is not built rather than sent with no floor.
 */
export async function quotePost(
  blink: BlinkRow, query: Record<string, string>, account: `0x${string}`, client: QuoteClient,
  opts: RegistryOpts & { now: bigint },
): Promise<QuotedMinimum[] | undefined> {
  if (blink.template !== 'chain') return undefined;
  let block: BlockDef;
  let ctx: BuildBlockContext;
  try {
    const stages = readChainStages(parseParams(blink), opts.registry ?? blockRegistry);
    const { stage, block: b } = stages[readPostStage(query, stages.length)];
    if (!quotedArgs(b).length) return undefined;
    block = b;
    ctx = stageContext(blink, b, stage, query, account, opts).ctx;
  } catch {
    return undefined; // a broken card or bad input: toPostResponse reports it
  }
  try {
    // Tokens the seed knows keep their listed symbol and decimals even if the chain read for them
    // failed (the quote itself still came from the chain).
    return (await quoteBlock(client, block, ctx)).map((q) => {
      const t = q.token.toLowerCase();
      return t in KNOWN_TOKEN_DECIMALS ? { ...q, symbol: KNOWN_TOKEN_SYMBOLS[t] ?? q.symbol, decimals: KNOWN_TOKEN_DECIMALS[t] } : q;
    });
  } catch (e) {
    if (e instanceof QuoteError) throw new CallError(e.message, 409);
    return undefined; // bad params (e.g. an amount that does not parse): toPostResponse reports it
  }
}

/** The signed won price when the stage a POST would build is a dKRW buy; undefined otherwise or when it cannot be had. */
export async function ratePost(blink: BlinkRow, query: Record<string, string>, signedRate: () => Promise<KrwRate | null>): Promise<KrwRate | undefined> {
  if (blink.template !== 'chain') return undefined;
  try {
    const stages = readChainStages(parseParams(blink), blockRegistry);
    if (!needsKrwRate(stages[readPostStage(query, stages.length)].block)) return undefined;
  } catch {
    return undefined; // a broken card: toPostResponse reports it
  }
  return (await signedRate()) ?? undefined;
}

// ---------------------------------------------------------------------------
// Expected on-chain targets (points verification)
// ---------------------------------------------------------------------------

export interface StageTarget {
  index: number;
  chainId: number;
  /** Lowercase address the direct call goes to. */
  target: string;
  /** True when the stage is built through a router (so `to` is the router). */
  routed: boolean;
  /**
   * Lowercase router address for a token-routed stage, and for a stage that may be routed
   * (`eitherWay`); absent for a `route` / `pay` stage (opts.router).
   */
  router?: string;
  /**
   * The stage's routing can differ per run (tokenRouteMayVary: a runner-picked token-routed
   * target, routed for some picks only): a router event and a direct call to an accepted target
   * both count as evidence, each as strictly as for a stage that is always built that way.
   */
  eitherWay?: boolean;
  /**
   * A runner-picked target: every address the runner may pick (lowercase, thousands with a live
   * catalog, so a set); `target` is then ''. In memory only: never serialized.
   */
  anyOf?: ReadonlySet<string>;
}

/** Whether `addr` (lowercase) is where this stage may send its call. */
export function isStageTarget(t: Pick<StageTarget, 'target' | 'anyOf'>, addr: string): boolean {
  return (!!t.target && addr === t.target) || !!t.anyOf?.has(addr);
}

/** Where each stage's transaction is sent — used to verify a claimed execution. */
export function stageTargets(blink: BlinkRow, opts: RegistryOpts = {}): StageTarget[] {
  const params = parseParams(blink);
  const legacy = (kind: StageKind, p: KindParams, index: number): StageTarget => {
    const raw = kind === 'transfer' ? (p.token || p.recipient)
      : kind === 'mint' ? p.nftContract
        : kind === 'stamp' ? ADDRESSES.eas
          : registrarOf(p);
    return { index, chainId: CHAIN_ID, target: String(raw ?? '').toLowerCase(), routed: false };
  };
  if (blink.template === 'chain') {
    return readChainStages(params, opts.registry ?? blockRegistry).map(({ stage, block }, index) => {
      let target = '';
      const anyOf = hasRunnerTarget(block) ? new Set(blockTargetOptions(block).map((a) => a.toLowerCase())) : undefined;
      if (!anyOf) try { target = blockTarget(block, stage.params).toLowerCase(); } catch { /* broken stage: never matches */ }
      const tr = tokenRouter(opts);
      const either = tokenRouteMayVary(block, tr) ? { eitherWay: true, router: tr!.address.toLowerCase() } : {};
      const extra = anyOf ? { anyOf, ...either } : either;
      if (isTokenRouted(block, tr, stage.params)) {
        return { index, chainId: block.chainId, target, routed: true, router: tr.address.toLowerCase(), ...extra };
      }
      return { index, chainId: block.chainId, target, routed: isRouted(block, opts.router), ...extra };
    });
  }
  if (blink.template === 'flow') return readStages(params).map((s, i) => legacy(s.kind, s.params ?? {}, i));
  if (isStageKind(blink.template)) return [legacy(blink.template, (params ?? {}) as KindParams, 0)];
  throw new CallError(`unknown template ${blink.template}`, 500);
}
