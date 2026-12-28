import { PartnerMark, PARTNER_LABEL } from './PartnerMark';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LinkedCall, CallGetResponse, CallParameter } from '@jebi/core';
import { explorerTxUrl, textRuleError, textRuleHint, textRuleLowercase, type TextRule } from '@jebi/core';
import { CSS } from './styles';
import { THUMBS } from './thumbs';
import { batchAmount, cardAmount, cardKind, isDefaultIcon, shortHex } from './kind';
import { jebiPicture } from './picture';
import {
  amountFieldOf, amountPresets, assetKey, formatAmount, formatBalance, formatTotal, maxAmount, parseAmount, totalOf,
  type AmountAsset, type AmountField,
} from './amount';

export type BakState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  // steps: how many stages run in this one confirmation (a batched chain call); absent = one.
  | { phase: 'executing'; steps?: number }
  | { phase: 'pending'; txHash: string; steps?: number; preconfirmed?: boolean }
  // hasNext: a JEBI calls flow that has another stage waiting behind this one.
  | { phase: 'success'; txHash: string; hasNext?: boolean; steps?: number; blockConfirmed?: boolean }
  | { phase: 'error'; message: string };

/** A chain call whose same-chain stages the wallet can run in one confirmation (EIP-5792). */
export interface BakBatch {
  /** Stage indices in the batch: consecutive, starting at the current stage. */
  stages: number[];
  /** Shown as "One confirmation in <walletName>". */
  walletName?: string;
  /** What the runner has to type, per batched stage, collected up front. */
  inputs: Array<{ stage: number; label: string; parameters: CallParameter[] }>;
}

export interface BakCardProps {
  meta: CallGetResponse;
  state: BakState;
  onExecute: (action: LinkedCall, values: Record<string, string>) => void;
  onRetry: () => void;
  /** Advance the card to the next stage of a flow. Only used when state.hasNext. */
  onNext?: () => void;
  /**
   * Skip this (bridge) step: a small link at the end of the amount presets row, or above the
   * action when the step has no presets. Only offered while idle.
   */
  onSkip?: () => void;
  /** What the inputs start with, keyed `${stage}:${name}` (an amount typed before the card opened). The runner can change it. */
  initialValues?: Record<string, string>;
  /** Optional on-chain/reputation figures, shown as one muted line under the meta line. */
  stats?: Array<{ label: string; value: string }>;

  // ---- additive, all optional ----
  /** Render the dense stage list (the detail view) from meta.stages when the card has 2+ stages. */
  showStages?: boolean;
  /** Stages the runner skipped (e.g. a bridge when funds were already there): shown as Skipped, not Done. */
  skipped?: number[];
  /** Spell out the block trust in the meta line ("All 3 blocks verified") instead of the plain block count. */
  showTrust?: boolean;
  /** Render a one-line commission note when meta.commission is present. */
  showCommission?: boolean;
  /** Non-executing preview: the action renders disabled and the meta line says Preview. */
  preview?: boolean;
  /** Overrides the idle button text (e.g. "Connect wallet"). */
  buttonLabel?: string;
  /** Extra content rendered inside the card, above the action (guidance, notices). */
  notice?: ReactNode;
  /** Explorer link for the success state; defaults to the GIWA Sepolia explorer. */
  txUrl?: (txHash: string) => string;

  // ---- one confirmation for a chain call ----
  /** When set (and idle), the action runs every batched stage: "Run all N steps". */
  batch?: BakBatch;
  /** Called instead of onExecute when `batch` is set; values are keyed by stage index. */
  onExecuteBatch?: (values: Record<number, Record<string, string>>) => void;

  // ---- Rail design system, direction A "Full bleed" ----
  /**
   * 'full': the photograph fills the card, text sits on a bottom scrim (the site). 'compact' (the
   * default, used inside X's timeline and the extension panel) is the same card at a lower height:
   * the photograph is a band behind the top row.
   */
  variant?: 'full' | 'compact';
  /** Directory URL holding chain.jpg, mint.jpg, name.jpg, stamp.jpg and tip.jpg. Without it the embedded thumbnails are used. */
  pictureBase?: string;
  /** Explicit picture URL; overrides the call type's photograph and a picture chosen in `meta.icon`. */
  picture?: string;
  /**
   * Origins whose preset (`/img/cards/<name>.jpg`) and upload (`/api/images/<id>`) URLs are card
   * pictures (docs/images.md). When `meta.icon` is one, it is the full-bleed photograph instead of
   * the small icon. The page's own origin and jebi.app, www.jebi.app, api.jebi.app and jebi-app.onrender.com are
   * always allowed.
   */
  imageOrigins?: readonly string[];
  /** Fill the parent's height: the picture flexes and the action stays pinned to the bottom (phone deck). */
  fill?: boolean;
  /** Link behind the open button at the picture's top right (the card's own page). */
  openHref?: string;
  onOpen?: () => void;
  /** Whether the seed lamp on the tag glyph is lit. Defaults to lit when the card is verified. */
  lit?: boolean;
  /** Overrides the cost shown in the action's capsule. */
  amount?: string;
  /**
   * The step runs sponsored (the JEBI relayer pays, nothing is sent): the commission line is hidden.
   * An `amount` that says "sponsored" (the "Gas free · sponsored" capsule) counts as sponsored too.
   */
  sponsored?: boolean;
  /** Creator display name for the meta line; defaults to the short address. */
  creatorName?: string;
  /** Points credited for the confirmed run, shown in the success row (e.g. 10 renders "+10 MOI"). */
  points?: number;
  /** Hide the form inputs and notices (cards that are shown but not the chosen one). */
  inert?: boolean;
  /** Lazy-load the picture (cards below the fold). */
  lazy?: boolean;
  /**
   * Reads the connected wallet's balance of an amount's asset (native ETH when `token` is absent).
   * Leave unset while no wallet is connected. Null/undefined or a rejection hides the balance.
   */
  getBalance?: (asset: AmountAsset) => Promise<bigint | null | undefined>;
}

type AmountSlot = { key: string; param: CallParameter; field: AmountField; withBalance: boolean; chips: boolean };
type AmountStatus = {
  raw: string; parsed: bigint | null; balance: bigint | null; total: bigint | null;
  invalid: boolean; over: boolean; max: bigint | null;
};

/** A closed-list input starts on its first option, so the card is runnable without touching it. */
const initialOf = (p: CallParameter) => p.options?.[0]?.value ?? '';

/** A text input with a rule the server enforces (pattern and/or length bounds). */
const hasTextRule = (p: CallParameter) => p.pattern !== undefined || p.minLength !== undefined || p.maxLength !== undefined || p.maxBytes !== undefined;
const ruleOf = (p: CallParameter): TextRule => ({ label: p.label, pattern: p.pattern, minLength: p.minLength, maxLength: p.maxLength, maxBytes: p.maxBytes });

/** Why a typed text value would be refused, in plain words; null when it is fine (or empty). */
function textProblem(p: CallParameter, value: string): string | null {
  if (!hasTextRule(p)) return null;
  const rule = ruleOf(p);
  const msg = textRuleError(rule, value);
  // The server may know words for a pattern this card cannot put in words itself.
  if (msg && p.hint && !textRuleHint(rule)) return p.hint;
  return msg;
}

/** "Your name (a-z, 0-9, -)" → "your name"; "Event ID" → "event ID"; "URL" stays. */
function fieldName(label: string): string {
  const s = label.replace(/\s*\([^)]*\)\s*$/, '').trim() || label;
  return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** "0,5" → "0.5" (a decimal comma), spaces dropped; anything else is kept and shown as invalid. */
function normaliseAmount(v: string): string {
  const s = v.replace(/\s+/g, '');
  return /^\d*,\d*$/.test(s) ? s.replace(',', '.') : s;
}

const CHAIN_NAMES: Record<number, string> = { 91342: 'GIWA Sepolia', 11155111: 'Ethereum Sepolia' };

function formatBps(bps: number): string {
  return `${bps / 100}%`;
}

const TAG_PATH = 'M3.2 0H37.6a1.6 1.6 0 0 1 1.3 2.5L33.6 10l5.3 7.5a1.6 1.6 0 0 1-1.3 2.5H3.2A3.2 3.2 0 0 1 0 16.8V3.2A3.2 3.2 0 0 1 3.2 0Z';

/** The swallow-tail tag: marks an executable JEBI call. Its dot is the card's status lamp. */
function TagGlyph() {
  return (
    <svg className="jebi-bak__tag" width="28" height="14" viewBox="0 0 40 20" aria-hidden="true" focusable="false">
      <path d={TAG_PATH} fill="var(--jc-tag)" />
      <circle className="jebi-bak__lamp" cx="7.4" cy="10" r="2.7" />
    </svg>
  );
}

function Seal() {
  return (
    <svg className="jebi-bak__seal" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="22" height="22" rx="3.5" fill="var(--jc-seal)" />
      <rect x="3.6" y="3.6" width="16.8" height="16.8" rx="1.6" fill="none" stroke="var(--jc-on-seal)" strokeWidth="1.1" />
      <path d="M7.6 9h8.4l-2.2 3 2.2 3H7.6a.8.8 0 0 1-.8-.8V9.8a.8.8 0 0 1 .8-.8Z" fill="var(--jc-on-seal)" />
    </svg>
  );
}

const ICONS = {
  open: 'M5 11l6-6M6 5h5v5',
  next: 'M3 8h10M9 4l4 4-4 4',
  check: 'M3.5 8.5l3 3 6-7',
  warn: 'M8 2.5l6 10.5H2L8 2.5ZM8 6.5v3M8 11.4v.1',
  alert: 'M8 5v3.5M8 11v.1M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12Z',
  chevron: 'M4.5 6.5L8 10l3.5-3.5',
};

function Icon({ name, size = 16 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg className="jebi-bak__ico" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Spinner() {
  return <span className="jebi-bak__spin" aria-hidden="true" />;
}

export function BakCard({
  meta, state, onExecute, onRetry, onNext, onSkip, stats,
  showStages, skipped, showTrust, showCommission, preview, buttonLabel, notice, txUrl,
  batch, onExecuteBatch,
  variant = 'compact', pictureBase, picture, imageOrigins, fill, openHref, onOpen, lit, amount, sponsored, creatorName, points, inert, lazy,
  getBalance, initialValues,
}: BakCardProps) {
  const sponsoredView = !!sponsored || /\bsponsored\b/i.test(amount ?? '');
  const action = meta.links.calls[0];
  const parameters = action?.parameters ?? [];
  // Typed values, always keyed `${stage}:${name}` (single step or batch alike), so the runner's
  // batch plan arriving or being withdrawn while idle never drops what was typed.
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initialValues }));
  const [iconFailed, setIconFailed] = useState(false);
  // 0: the chosen picture; 1: it failed, the call-type photograph instead; 2: that failed too.
  const [photoFailed, setPhotoFailed] = useState(0);
  /**
   * Set once the runner typed into the single-step form: a batch plan that arrives later does not
   * swap the form under their fingers (it would re-render the fields mid-typing and drop focus).
   * The step then runs on its own; the next stage mounts a fresh card.
   */
  const [pinnedSingle, setPinnedSingle] = useState(false);

  const stages = meta.stages ?? [];
  const current = meta.stage ?? 0;
  const multi = stages.length > 1;
  // A batch needs at least two stages and a handler; otherwise the card behaves as before.
  const batchOffered = !!batch && batch.stages.length > 1 && !!onExecuteBatch && !preview;
  const batching = batchOffered && !pinnedSingle;
  const batchKey = (stage: number, name: string) => `${stage}:${name}`;

  /** Every input by field key, so a press on the blocked button can focus the one that needs it. */
  const amountInputs = useRef(new Map<string, HTMLInputElement>());
  const keepInput = (key: string) => (el: HTMLInputElement | null) => {
    if (el) amountInputs.current.set(key, el); else amountInputs.current.delete(key);
  };
  /** A brief attention pulse on the amount row the runner is sent to (n alternates the animation). */
  const [pulse, setPulse] = useState<{ key: string; n: number } | null>(null);
  useEffect(() => {
    if (!pulse) return;
    const t = setTimeout(() => setPulse(null), 900);
    return () => clearTimeout(t);
  }, [pulse]);

  const handleChange = (key: string, value: string) => {
    if (!batching) setPinnedSingle(true);
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const handleExecute = () => {
    if (batching) {
      const out: Record<number, Record<string, string>> = {};
      for (const group of batch!.inputs) {
        out[group.stage] = {};
        for (const param of group.parameters) out[group.stage][param.name] = values[batchKey(group.stage, param.name)] ?? initialOf(param);
      }
      onExecuteBatch!(out);
      return;
    }
    if (!action) return;
    const collected: Record<string, string> = {};
    for (const param of parameters) {
      collected[param.name] = values[batchKey(current, param.name)] ?? initialOf(param);
    }
    onExecute(action, collected);
  };

  const { dojang } = meta.creator;
  const partner = !!meta.creator.partner;
  const isBusy = state.phase === 'executing' || state.phase === 'pending';
  const showInputs = !inert && (state.phase === 'idle' || state.phase === 'loading' || isBusy);
  const success = state.phase === 'success';
  // Stages covered by the confirmation in flight (or just finished): one, or the whole batch.
  const span = (state.phase === 'executing' || state.phase === 'pending' || state.phase === 'success') ? Math.max(1, state.steps ?? 1) : 1;
  const stageDone = (i: number) => i < current || (success && i < current + span);
  const stageActive = (i: number) => i >= current && i < current + (isBusy ? span : batching && state.phase === 'idle' ? batch!.stages.length : 1);

  const kind = cardKind(meta);
  // A JEBI picture in the icon (docs/images.md) is the card's photograph, not its small icon. A
  // preset is a house photograph by name (so it also works from the embedded thumbnails inside X);
  // an upload is fetched from the image server and falls back to the call type's photograph.
  const chosen = jebiPicture(meta.icon, imageOrigins);
  const house = chosen?.kind === 'preset' && THUMBS[chosen.name] ? chosen.name : kind.picture;
  const typeSrc = pictureBase ? `${pictureBase.replace(/\/+$/, '')}/${house}.jpg` : THUMBS[house];
  const own = picture ?? (chosen?.kind === 'upload' ? meta.icon : undefined);
  const src = own && photoFailed === 0 ? own : typeSrc;
  // The embedded thumbnail sits behind a house photograph only; an uploaded picture stays on the
  // plain ink ground while it loads.
  const thumb = own && photoFailed === 0 ? undefined : THUMBS[house];
  const pictureKind = own && photoFailed === 0 ? (picture ? 'custom' : 'upload') : chosen?.kind === 'preset' ? 'preset' : 'type';

  // Trust: an unlisted block outranks an unverified creator, because it names what to check.
  const unlistedIndex = stages.findIndex((s) => !s.projectVerified);
  const blocksUnverified = meta.trust ? !meta.trust.blocksVerified : false;
  // A JEBI Partner was vetted by JEBI itself, so no creator warning (an unlisted block still warns).
  const creatorUnverified = !dojang.verified && !partner;
  const warn = !preview && (blocksUnverified || creatorUnverified);
  const warnText = blocksUnverified
    ? unlistedIndex >= 0 && stages.length > 1
      ? `Block ${unlistedIndex + 1} is not in the JEBI registry. Check the contract before you sign.`
      : 'This block is not in the JEBI registry. Check the contract before you sign.'
    : 'Unverified creator. Review before you sign.';

  const lamp = success ? 'done' : (lit ?? (!warn && !preview)) ? 'lit' : 'off';

  // "Stage 2/3 — Wrap ETH": the pill at the top says where you are, the action says what it does.
  const rawLabel = action?.label ?? meta.label;
  const stepLabel = rawLabel.replace(/^Stage \d+\/\d+\s+—\s+/, '');
  const idleLabel = buttonLabel ?? (warn ? 'Review, then run' : batching ? `Run all ${batch!.stages.length} steps` : stepLabel);
  const cost = amount ?? (batching ? batchAmount(meta, batch!.stages) : cardAmount(meta));
  const blockCount = `${Math.max(stages.length, 1)} ${stages.length > 1 ? 'blocks' : 'block'}`;
  const creator = creatorName ?? shortHex(meta.creator.address);
  const showIcon = !chosen && !isDefaultIcon(meta.icon) && !iconFailed;
  const href = (txUrl ?? explorerTxUrl);
  const stepsNote = span > 1 ? `${span} steps · one confirmation` : null;
  const stepPrefix = multi && span === 1 ? `Step ${current + 1} of ${stages.length} · ` : '';

  const openButton = openHref ? (
    <a className="jebi-bak__open" href={openHref} aria-label={`Open card: ${meta.title}`}>
      <Icon name="open" size={14} />
    </a>
  ) : onOpen ? (
    <button type="button" className="jebi-bak__open" onClick={onOpen} aria-label={`Open card: ${meta.title}`}>
      <Icon name="open" size={14} />
    </button>
  ) : null;

  // ---- amounts: which inputs are figures, the runner's balance, and what the action says ----
  const slots = useMemo(() => {
    const out: AmountSlot[] = [];
    const add = (key: string, stage: number, param: CallParameter, withBalance: boolean) => {
      const field = amountFieldOf(meta, stage, param);
      // Chips go under the first amount only, so a chain card keeps to its height.
      if (field) out.push({ key, param, field, withBalance, chips: out.length === 0 });
    };
    if (batching) {
      // Later steps may spend what an earlier one produces, so only the first step's balance is real.
      for (const g of batch!.inputs) for (const p of g.parameters) add(batchKey(g.stage, p.name), g.stage, p, g.stage === current);
    } else {
      for (const p of parameters) add(batchKey(current, p.name), current, p, true);
    }
    return out;
  }, [meta, batching, batch, parameters, current]);
  const slotByKey = new Map(slots.map((sl) => [sl.key, sl]));

  const balanceAssets = slots.filter((sl) => sl.withBalance && sl.field.asset).map((sl) => sl.field.asset!);
  const balanceKey = [...new Set(balanceAssets.map(assetKey))].join('|');
  const [balances, setBalances] = useState<Record<string, bigint | null>>({});
  const idle = state.phase === 'idle';
  useEffect(() => {
    if (!getBalance || !balanceKey || !idle || inert) return;
    let live = true;
    const seen = new Set<string>();
    for (const a of balanceAssets) {
      const k = assetKey(a);
      if (seen.has(k)) continue;
      seen.add(k);
      Promise.resolve()
        .then(() => getBalance(a))
        .then(
          (v) => { if (live) setBalances((prev) => ({ ...prev, [k]: typeof v === 'bigint' ? v : null })); },
          () => { if (live) setBalances((prev) => ({ ...prev, [k]: null })); },
        );
    }
    return () => { live = false; };
    // balanceAssets is derived from balanceKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getBalance, balanceKey, idle, inert]);

  const statusOf = (sl: AmountSlot): AmountStatus => {
    const raw = values[sl.key] ?? '';
    const parsed = parseAmount(raw, sl.field.decimals);
    const balance = getBalance && sl.withBalance && sl.field.asset ? (balances[assetKey(sl.field.asset)] ?? null) : null;
    const total = parsed !== null ? totalOf(parsed, sl.field) : null;
    return {
      raw, parsed, balance, total,
      invalid: raw.trim() !== '' && parsed === null,
      over: balance !== null && total !== null && total > balance,
      max: balance !== null ? maxAmount(balance, sl.field) : null,
    };
  };
  const statuses = new Map(slots.map((sl) => [sl.key, statusOf(sl)]));
  // Every field on the form, in the order it is shown (single step or batch alike).
  const formFields: Array<{ key: string; param: CallParameter }> = batching
    ? batch!.inputs.flatMap((g) => g.parameters.map((p) => ({ key: batchKey(g.stage, p.name), param: p })))
    : parameters.map((p) => ({ key: batchKey(current, p.name), param: p }));
  // Text inputs whose typed value breaks the rule the server checks (pattern, length).
  const textErrors = new Map<string, string>();
  for (const { key, param } of formFields) {
    if (slotByKey.has(key)) continue;
    const problem = textProblem(param, values[key] ?? '');
    if (problem) textErrors.set(key, problem);
  }
  // Without a wallet (buttonLabel "Connect wallet") the action connects first, as before.
  const gated = showInputs && !buttonLabel;
  const amountMissing = (sl: AmountSlot) => { const st = statuses.get(sl.key)!; return st.invalid || (st.parsed === null && sl.field.required); };
  // The first field that still needs the runner (an amount to enter, a text to fix): the button
  // says so, and a press on it sends focus there.
  const needs = gated
    ? formFields.find(({ key }) => { const sl = slotByKey.get(key); return sl ? amountMissing(sl) : textErrors.has(key); })
    : undefined;
  const missing = !!needs;
  const needsText = needs && !slotByKey.has(needs.key) ? fieldName(needs.param.label) : null;
  const short = gated && !missing ? slots.find((sl) => statuses.get(sl.key)!.over) : undefined;
  const blocked = missing ? (needsText ? `Check ${needsText}` : 'Enter an amount') : short ? `Not enough ${short.field.unit ?? 'balance'}` : null;
  const actionLabel = blocked ?? idleLabel;
  const missingKey = needs?.key;
  /** Blocked by a missing amount or a text to fix: the press focuses that field (and never runs the call). */
  const focusMissing = () => {
    if (!missingKey) return;
    const el = amountInputs.current.get(missingKey);
    if (el) {
      el.focus();
      el.select();
    }
    setPulse((p) => ({ key: missingKey, n: (p?.n ?? 0) + 1 }));
  };
  const primary = !batching ? slots[0] : undefined;
  const primaryStatus = primary ? statuses.get(primary.key)! : undefined;
  const capsule = amount === undefined && primary && primaryStatus && showInputs
    ? primaryStatus.total !== null && primary.field.unit
      ? formatTotal(primaryStatus.total, primary.field)
      : primary.field.fee ? `incl. ${formatBps(primary.field.fee.bps)} fee` : cost
    : cost;

  // The row is the field: a click anywhere on it that is not a chip focuses the figure.
  const focusRow = (key: string) => (e: { target: EventTarget | null }) => {
    const t = e.target as HTMLElement | null;
    if (t && typeof t.closest === 'function' && t.closest('button, input, a')) return;
    amountInputs.current.get(key)?.focus();
  };

  // The fee in a few characters, at the end of a row the card already has: the amount presets
  // when there are some, else the "1 block · creator" line. The button chip says "incl. 1% fee"
  // and the review spells out the amounts.
  // Before the runner picks a token routed for some picks only (commissionOnSome): say it applies
  // to some tokens; the review after the pick says whether it applies to this one.
  const feeText = !showCommission || sponsoredView ? null
    : meta.commission ? `Fee: ${formatBps(meta.commission.bps)}${meta.commission.inclusive === false ? ', added on top' : ''}`
      : meta.commissionOnSome ? `Fee: ${formatBps(meta.commissionOnSome.bps)} on some tokens${meta.commissionOnSome.inclusive === false ? ', added on top' : ''}`
        : null;
  const feeSlotKey = feeText && showInputs && !batching
    ? slots.find((sl) => sl.chips && amountPresets(sl.field).length > 0)?.key
    : undefined;
  // "Skip bridge →" / "Skip step →" rides the same presets row; without one it sits on its own
  // small line. Never on the last step: there is nothing to skip to.
  const skipOn = !!onSkip && state.phase === 'idle' && !inert && !preview && !!stages[current + 1];
  const skipWhat = stages[current]?.category === 'bridge' ? 'bridge' : 'step';
  const skipSlotKey = skipOn && showInputs && !batching
    ? slots.find((sl) => sl.chips && amountPresets(sl.field).length > 0)?.key
    : undefined;
  const skipTag = skipOn ? (
    <button type="button" className="jebi-bak__skip" data-testid="skip-step-button" onClick={onSkip}
      title={skipWhat === 'bridge' ? 'Already have ETH on the next chain? Go straight to the next step.' : 'Already done this step yourself? Go straight to the next one.'}>
      Skip {skipWhat} <span aria-hidden="true">→</span>
    </button>
  ) : null;
  const feeTag = feeText ? <span className="jebi-bak__fee" data-testid="bak-commission">{feeText}</span> : null;

  const figure = (sl: AmountSlot, label?: string, small?: boolean) => {
    const st = statuses.get(sl.key)!;
    const { field, param } = sl;
    const presets = sl.chips ? amountPresets(field) : [];
    const maxText = st.max !== null ? formatAmount(st.max, field.decimals) : null;
    const error = st.over || st.invalid;
    const chip = (text: string, value: string, aria?: string) => {
      const on = st.parsed !== null && st.parsed === parseAmount(value, field.decimals);
      return (
        <button
          key={text}
          type="button"
          className="jebi-bak__chip"
          aria-pressed={on}
          aria-label={aria}
          disabled={isBusy}
          onClick={() => handleChange(sl.key, value)}
        >
          {text}
        </button>
      );
    };
    return (
      <div
        key={sl.key}
        className={`jebi-bak__amount${small ? ' jebi-bak__amount--small' : ''}`}
        data-tone={error ? 'error' : undefined}
        data-empty={st.raw === '' || undefined}
        data-pulse={pulse?.key === sl.key ? (pulse.n % 2 ? 'a' : 'b') : undefined}
        data-testid="bak-amount"
        onClick={focusRow(sl.key)}
      >
        <label className="jebi-bak__figure">
          {/* The box sizes itself to the typed figure (a hidden copy of it), so the unit sits right after. */}
          <span className="jebi-bak__figure-box" data-value={st.raw || '0'}>
            <input
              ref={keepInput(sl.key)}
              className="jebi-bak__figure-input"
              type="text"
              inputMode="decimal"
              placeholder="0"
              aria-label={label ? `${label}: ${param.label}` : param.label}
              aria-invalid={error || undefined}
              value={st.raw}
              disabled={isBusy}
              autoComplete="off"
              spellCheck={false}
              size={1}
              onChange={(e) => handleChange(sl.key, normaliseAmount(e.target.value))}
            />
          </span>
          {field.unit && <span className="jebi-bak__unit">{field.unit}</span>}
          {st.balance !== null && (
            <span className="jebi-bak__balance" data-testid="bak-balance">Balance {formatBalance(st.balance, field.decimals)}</span>
          )}
        </label>
        {presets.length > 0 && (
          <div className="jebi-bak__chiprow">
            <div className="jebi-bak__chips" role="group" aria-label="Amount presets" data-testid="bak-chips">
              {presets.map((p) => chip(p, p))}
              {maxText && chip('Max', maxText, `Max, ${maxText}${field.unit ? ` ${field.unit}` : ''}`)}
            </div>
            {feeSlotKey === sl.key && feeTag}
            {skipSlotKey === sl.key && skipTag}
          </div>
        )}
      </div>
    );
  };

  const field = (key: string, param: CallParameter, label?: string) => {
    const sl = slotByKey.get(key);
    if (sl) return figure(sl, label, !!label);
    if (param.options?.length) {
      // A closed list (e.g. which Ammora token to buy): a picker, never free text.
      const select = (
        <span className="jebi-bak__select-wrap" key={key}>
          <select
            className="jebi-bak__input jebi-bak__select"
            aria-label={label ? `${label}: ${param.label}` : param.label}
            value={values[key] ?? initialOf(param)}
            disabled={isBusy}
            onChange={(e) => handleChange(key, e.target.value)}
            data-testid="bak-select"
          >
            {param.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <span className="jebi-bak__select-chevron" aria-hidden="true"><Icon name="chevron" size={14} /></span>
        </span>
      );
      return label ? select : (
        <label className="jebi-bak__field" key={key}>
          <span className="jebi-bak__field-label" aria-hidden="true">{param.label}</span>
          {select}
        </label>
      );
    }
    const ruled = hasTextRule(param);
    // A pattern with a-z but no capitals: what is typed is lowercased, never otherwise rewritten.
    const lower = ruled && textRuleLowercase(param.pattern);
    const problem = textErrors.get(key);
    const errorId = `jebi-bak-err-${key.replace(/[^\w-]/g, '_')}`;
    const input = (
      <input
        key={key}
        ref={keepInput(key)}
        className="jebi-bak__input"
        type="text"
        // In a batch the step label sits above the group, so the field names itself inside.
        placeholder={label ? param.label : undefined}
        aria-label={label ? `${label}: ${param.label}` : param.label}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? errorId : undefined}
        value={values[key] ?? ''}
        disabled={isBusy}
        autoComplete="off"
        {...(ruled ? { spellCheck: false } : {})}
        {...(lower ? { autoCapitalize: 'none', autoCorrect: 'off' } : {})}
        onChange={(e) => {
          const el = e.target;
          let v = el.value;
          if (lower && v !== v.toLowerCase()) {
            // Rewrite the field in place so the caret stays where the runner is typing.
            const [start, end] = [el.selectionStart, el.selectionEnd];
            v = v.toLowerCase();
            el.value = v;
            if (start !== null && end !== null) { try { el.setSelectionRange(start, end); } catch { /* not focusable */ } }
          }
          handleChange(key, v);
        }}
      />
    );
    const box = label ? input : (
      <label className="jebi-bak__field" key={key}>
        <span className="jebi-bak__field-label" aria-hidden="true">{param.label}</span>
        {input}
      </label>
    );
    if (!ruled) return box;
    return (
      <div
        className="jebi-bak__text"
        key={key}
        data-pulse={pulse?.key === key ? (pulse.n % 2 ? 'a' : 'b') : undefined}
      >
        {box}
        {problem && (
          <p className="jebi-bak__field-error" id={errorId} data-testid="bak-field-error" aria-live="polite">{problem}</p>
        )}
      </div>
    );
  };
  const batchInputs = batching ? batch!.inputs.filter((g) => g.parameters.length > 0) : [];
  const hasFigure = showInputs && slots.length > 0;

  return (
    <div
      className={`jebi-bak jebi-bak--${variant}${fill ? ' jebi-bak--fill' : ''}${warn ? ' jebi-bak--warn' : ''}${showStages ? ' jebi-bak--detail' : ''}${hasFigure ? ' jebi-bak--amount' : ''}`}
      data-lamp={lamp}
      data-phase={state.phase}
      data-kind={kind.picture}
      data-picture={pictureKind}
    >
      <style>{CSS}</style>
      {/* The embedded thumbnail is painted in the photograph's own box (same size and framing), so
          it shows while the photograph loads and stays if it cannot load, never as a second copy. */}
      {photoFailed < 2 ? (
        <img
          key={src}
          className="jebi-bak__ph"
          style={thumb ? { backgroundImage: `url(${thumb})` } : undefined}
          data-testid="bak-photo"
          src={src}
          alt=""
          draggable={false}
          loading={lazy ? 'lazy' : undefined}
          decoding="async"
          onError={() => setPhotoFailed((n) => (own && n === 0 ? 1 : 2))}
          // A server-rendered picture can fail before hydration attaches onError (a taken-down
          // upload answers 410 at once): catch that case when the element is committed.
          ref={(el) => {
            if (el && el.complete && el.naturalWidth === 0) setPhotoFailed((n) => (own && n === 0 ? 1 : 2));
          }}
        />
      ) : thumb ? (
        <span className="jebi-bak__ph" data-testid="bak-thumb" style={{ backgroundImage: `url(${thumb})` }} />
      ) : null}

      <div className="jebi-bak__top">
        <span className="jebi-bak__pill jebi-bak__kind">
          <TagGlyph />
          {kind.label}
          {multi && !(success && !state.hasNext) && (
            <small className="jebi-bak__kind-step" data-testid="bak-step">
              {span > 1 ? `${current + 1}–${current + span}` : current + 1} of {stages.length}
            </small>
          )}
        </span>
        {openButton}
      </div>

      <div className="jebi-bak__bottom">
        <h3 className="jebi-bak__title">{meta.title}</h3>
        <p className="jebi-bak__description">{meta.description}</p>

        {warn ? (
          <p className="jebi-bak__warning" data-testid="dojang-warning" role="note">
            <Icon name="warn" />
            <span>{warnText}</span>
          </p>
        ) : null}

        <div className="jebi-bak__metaline">
          {preview ? (
            <span className="jebi-bak__strong">Preview</span>
          ) : (
            <>
              {partner && (
                <span className="jebi-bak__badge jebi-bak__partner" data-testid="partner-badge" title="A creator JEBI vetted itself">
                  <PartnerMark width={18} />
                  <span className="jebi-bak__strong">{PARTNER_LABEL}</span>
                </span>
              )}
              {partner && dojang.verified && <span className="jebi-bak__dot" aria-hidden="true">·</span>}
              {dojang.verified && (
                <span className="jebi-bak__badge" data-testid="dojang-badge">
                  <Seal />
                  <span className="jebi-bak__strong">Dojang verified</span>
                </span>
              )}
            </>
          )}
          {(preview || dojang.verified || partner) && <span className="jebi-bak__dot" aria-hidden="true">·</span>}
          <span data-testid={showTrust && meta.trust ? 'bak-blocks-verified' : undefined}>
            {showTrust && meta.trust && meta.trust.blocksVerified
              ? (multi ? `All ${stages.length} blocks verified` : 'Verified block')
              : blockCount}
          </span>
          <span className="jebi-bak__dot" aria-hidden="true">·</span>
          {showIcon && (
            <img
              className="jebi-bak__icon"
              data-testid="bak-icon"
              src={meta.icon}
              alt=""
              width={16}
              height={16}
              onError={() => setIconFailed(true)}
            />
          )}
          <span className="jebi-bak__creator" title={meta.creator.address}>{creator}</span>
          {!feeSlotKey && feeTag}
        </div>

        {stats && stats.length > 0 && (
          <div className="jebi-bak__stats" data-testid="bak-stats">
            {stats.map((stat, i) => (
              <span className="jebi-bak__stat" key={stat.label}>
                {i > 0 && <span aria-hidden="true">· </span>}
                <span className="jebi-bak__stat-label">{stat.label}</span>{' '}
                <span className="jebi-bak__stat-value">{stat.value}</span>
              </span>
            ))}
          </div>
        )}

        {/* The dense stage list is the detail view (the card's own page). */}
        {showStages && multi && (
          <ol className="jebi-bak__stages" data-testid="bak-stages">
            {stages.map((s, i) => {
              const status = stageDone(i) ? (skipped?.includes(i) ? 'skipped' : 'done') : stageActive(i) ? 'current' : 'upcoming';
              const waiting = status === 'current' && isBusy;
              return (
                <li key={i} className={`jebi-bak__stage jebi-bak__stage--${status}`} data-status={status}>
                  <span className="jebi-bak__stage-dot" aria-hidden="true">{i + 1}</span>
                  <span className="jebi-bak__stage-text">
                    <span className="jebi-bak__stage-label">{s.label}</span>
                    <span className="jebi-bak__stage-sub">
                      {s.projectName}
                      {s.chainId !== 91342 ? ` · ${CHAIN_NAMES[s.chainId] ?? `chain ${s.chainId}`}` : ''}
                    </span>
                  </span>
                  <span className={`jebi-bak__stage-status${!s.projectVerified ? ' jebi-bak__stage-status--warn' : ''}`}>
                    {status === 'done' ? (
                      <><Icon name="check" size={14} /> Done</>
                    ) : status === 'skipped' ? (
                      'Skipped'
                    ) : waiting ? (
                      <><Spinner /> {state.phase === 'executing' ? 'Confirm in wallet' : 'Confirming'}</>
                    ) : !s.projectVerified ? (
                      'Not in registry'
                    ) : status === 'current' ? (
                      'Up next'
                    ) : (
                      // Not a tick: a step that has not run must not read as done.
                      'Verified block'
                    )}
                  </span>
                  <span className="jebi-bak__sr">
                    {status === 'done' ? ' (done)' : status === 'skipped' ? ' (skipped)' : status === 'current' ? ' (current)' : ''}
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        {/* Everywhere else a chain call shows one thin segment per step. */}
        {multi && (
          <div
            className="jebi-bak__steps"
            data-testid="bak-progress"
            role="img"
            aria-label={`Step ${Math.min(current + 1, stages.length)} of ${stages.length}`}
          >
            {stages.map((_, i) => (
              <i key={i} data-on={stageDone(i) || stageActive(i) || undefined} data-done={stageDone(i) || undefined} />
            ))}
          </div>
        )}

        {showInputs && !batching && parameters.length > 0 && (
          <div className="jebi-bak__inputs">
            {parameters.map((param) => field(batchKey(current, param.name), param))}
          </div>
        )}

        {showInputs && batching && batchInputs.length > 0 && (
          <div className="jebi-bak__inputs" data-testid="bak-batch-inputs">
            {batchInputs.map((group) => (
              <div className="jebi-bak__input-group" key={group.stage}>
                <span className="jebi-bak__input-label">Step {group.stage + 1} · {group.label}</span>
                {group.parameters.map((param) => field(batchKey(group.stage, param.name), param, `Step ${group.stage + 1}`))}
              </div>
            ))}
          </div>
        )}

        {skipTag && !skipSlotKey && <div className="jebi-bak__skiprow">{skipTag}</div>}
        {notice && !inert && <div className="jebi-bak__notice">{notice}</div>}

        <div className="jebi-bak__foot">
          {state.phase === 'idle' && (
            <>
              {missing ? (
                // Not a disabled box that reads like a text field: a plain prompt that points up at
                // the figure and, when pressed, focuses it. It never runs the call.
                <button
                  type="button"
                  className="jebi-bak__button jebi-bak__button--prompt"
                  onClick={focusMissing}
                  aria-label={`${blocked} above`}
                  data-testid={needsText ? 'bak-check-field' : 'bak-enter-amount'}
                >
                  <span className="jebi-bak__button-label">{blocked} <span aria-hidden="true">↑</span></span>
                  {/* "Any amount" / the fee would only repeat the prompt; an explicit cost stays. */}
                  {amount !== undefined && <span className="jebi-bak__cost" data-testid="bak-cost">{amount}</span>}
                </button>
              ) : (
                <button
                  type="button"
                  className={`jebi-bak__button${warn ? ' jebi-bak__button--review' : ''}${blocked ? ' jebi-bak__button--wait' : ''}`}
                  onClick={handleExecute}
                  disabled={(!action && !batching) || preview || !!blocked}
                  aria-label={`${actionLabel} (${capsule})`}
                >
                  <span className="jebi-bak__button-label">{actionLabel}</span>
                  <span className="jebi-bak__cost" data-testid="bak-cost">{capsule}</span>
                </button>
              )}
              {batching && !inert && (
                <p className="jebi-bak__line" data-testid="bak-batch-line">
                  One confirmation in {batch!.walletName || 'your wallet'}
                </p>
              )}
            </>
          )}

          {state.phase === 'loading' && (
            <button type="button" className="jebi-bak__button" disabled>
              <span className="jebi-bak__button-label"><Spinner /> Loading…</span>
            </button>
          )}

          {state.phase === 'executing' && (
            <>
              <button type="button" className="jebi-bak__button" disabled>
                <span className="jebi-bak__button-label"><Spinner /> {stepsNote ?? `${stepPrefix}Executing…`}</span>
              </button>
              <p className="jebi-bak__line">Confirm in your wallet</p>
            </>
          )}

          {state.phase === 'pending' && (
            <>
              <button type="button" className="jebi-bak__button" disabled>
                <span className="jebi-bak__button-label"><Spinner /> {stepsNote ?? `${stepPrefix}Confirming…`}</span>
              </button>
              <p className="jebi-bak__line jebi-bak__pending" data-testid="bak-pending" aria-live="polite">
                <span>{state.preconfirmed ? 'Preconfirmed · waiting for the block to seal' : 'Waiting for the network'}</span>
                {state.txHash && (
                  <a href={href(state.txHash)} target="_blank" rel="noreferrer noopener" className="jebi-bak__hash">
                    {shortHex(state.txHash)} <Icon name="open" size={12} />
                  </a>
                )}
              </p>
            </>
          )}

          {state.phase === 'success' && (
            <div>
              <div className="jebi-bak__success" data-testid="bak-success">
                <span className="jebi-bak__success-label">
                  <Icon name="check" />
                  {span > 1 ? `${span} steps done` : state.hasNext ? 'Step done' : 'Executed'}
                </span>
                <a
                  className="jebi-bak__explorer-link jebi-bak__hash"
                  href={href(state.txHash)}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={`View on explorer: transaction ${state.txHash}`}
                >
                  {state.txHash ? shortHex(state.txHash) : 'Explorer'} <Icon name="open" size={12} />
                </a>
                {points !== undefined && <span className="jebi-bak__points">+{points} MOI</span>}
              </div>
              {state.blockConfirmed && <p className="jebi-bak__line" role="status">Block confirmed</p>}
              {state.hasNext && (
                <button
                  type="button"
                  className="jebi-bak__button jebi-bak__button--next"
                  data-testid="bak-next"
                  onClick={onNext}
                >
                  <span className="jebi-bak__button-label">
                    Continue{stages[current + span] ? `: ${stages[current + span].label}` : ''}
                  </span>
                  <span className="jebi-bak__cost jebi-bak__cost--icon" aria-hidden="true"><Icon name="next" size={14} /></span>
                </button>
              )}
            </div>
          )}

          {state.phase === 'error' && (
            <div>
              <p className="jebi-bak__error" role="alert">
                <Icon name="alert" />
                <span>{state.message}</span>
              </p>
              <button type="button" className="jebi-bak__button jebi-bak__button--retry" onClick={onRetry}>
                <span className="jebi-bak__button-label">Retry</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
