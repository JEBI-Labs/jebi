/** Registry blocks as the MCP tools show them, and the strict check behind `prepare_card`. */
import {
  CHAIN_MAX_STAGES, blockCreatorParams, blockRegistry, blockUserParams, creatorParamProblems, isRouted, isTokenRouted,
  isTokenRoutedOnSomePicks, onchainInfo, pickerOptions, resolveCreatorParams, textRuleHint,
  type BlockDef, type ParamField,
} from '@jebi/core';
import { PRESETS } from '@jebi/ui/src/picture';
import { readComposePrefill } from '../../app/compose/prefill';
import { requiresDojang } from '../../app/_lib/blocks';
import { chainName } from '../../app/_lib/site';
import type { RegistryRecords } from '../onchain-registry';
import { CARD_LIMITS } from '../cards';
import { baseUrl, router } from '../server-config';

/** Most values of a closed list to print per input. */
const MAX_OPTIONS = 25;

export interface InputInfo {
  name: string;
  label: string;
  kind: ParamField['kind'];
  required: boolean;
  default?: string;
  /** The rule in words, for text inputs that have one. */
  rule?: string;
  options?: { value: string; label: string }[];
  /** How many options there are, when only the first ones are listed. */
  optionCount?: number;
}

export function inputInfo(f: ParamField): InputInfo {
  const options = pickerOptions(f);
  const rule = f.kind === 'string' && !options ? textRuleHint(f) : f.kind === 'amount' ? `At most ${f.decimals} decimal places, for example 0.01.` : null;
  return {
    name: f.name, label: f.label, kind: f.kind, required: f.required,
    ...(f.default !== undefined ? { default: f.default } : {}),
    ...(rule ? { rule } : {}),
    ...(options ? { options: options.slice(0, MAX_OPTIONS) } : {}),
    ...(options && options.length > MAX_OPTIONS ? { optionCount: options.length } : {}),
  };
}

/** The same rule as a card's trust mark (lib/call-logic.ts): the seed flag and, when it is read, the on-chain record. */
export function blockVerified(b: BlockDef, records: RegistryRecords | undefined): boolean {
  if (!b.project.verified) return false;
  if (!records) return true;
  const info = onchainInfo(b, records.get(b.id));
  return info.status === 'verified' && info.specHashMatches;
}

export function blockInfo(b: BlockDef, records: RegistryRecords | undefined) {
  return {
    id: b.id, name: b.name, description: b.description, category: b.category,
    project: b.project.name, verified: blockVerified(b, records), network: chainName(b.chainId),
    needsDojang: requiresDojang(b),
    commission: isRouted(b, router) || isTokenRouted(b, router) ? 'yes' as const : isTokenRoutedOnSomePicks(b, router) ? 'on some choices' as const : 'no' as const,
    creatorInputs: blockCreatorParams(b).map(inputInfo),
    runnerInputs: blockUserParams(b).map(inputInfo),
  };
}
export type McpBlock = ReturnType<typeof blockInfo>;

/**
 * Blocks for a search. The registry wants every word to match, which a chat request rarely does
 * ("free nft mint"), so with no exact hit the blocks matching the most words come back, marked.
 */
export function searchBlocks(q: string | undefined, category: string | undefined, project: string | undefined): { blocks: BlockDef[]; partial: boolean } {
  const exact = blockRegistry.search({ q, category, project });
  const words = [...new Set((q ?? '').toLowerCase().split(/\s+/).filter((w) => w.length > 1))];
  if (exact.length || words.length < 2) return { blocks: exact, partial: false };
  const score = new Map<BlockDef, number>();
  for (const w of words) for (const b of blockRegistry.search({ q: w, category, project })) score.set(b, (score.get(b) ?? 0) + 1);
  return { blocks: [...score].sort((a, b) => b[1] - a[1]).map(([b]) => b), partial: score.size > 0 };
}

export interface PrepareInput {
  blocks: { id: string; inputs?: { name: string; value: string }[] }[];
  title?: string;
  description?: string;
  picture?: string;
}

export interface PreparedStep { block: BlockDef; set: { name: string; label: string; value: string }[] }
export type PrepareResult = { ok: true; url: string; steps: PreparedStep[]; title: string; description: string } | { ok: false; problems: string[] };

const quote = (v: string) => JSON.stringify(v.length > 80 ? `${v.slice(0, 80)}…` : v);

/**
 * Builds the prefilled composer link, or lists everything wrong with the request. The composer drops
 * a bad value without a word, so nothing is left for it to drop: the finished link is read back with
 * the composer's own parser and refused if a single value would be missing.
 */
export function prepareCard(input: PrepareInput): PrepareResult {
  const problems: string[] = [];
  const steps: PreparedStep[] = [];
  const sp = new URLSearchParams();
  if (input.blocks.length < 1 || input.blocks.length > CHAIN_MAX_STAGES) {
    problems.push(`A card has 1 to ${CHAIN_MAX_STAGES} blocks; this one has ${input.blocks.length}.`);
  }
  input.blocks.forEach((s, i) => {
    const at = `Block ${i + 1}`;
    const block = blockRegistry.get(s.id);
    if (!block) {
      problems.push(`${at}: there is no block ${quote(s.id)}. Use an id from find_blocks.`);
      return;
    }
    const where = `${at} (${block.id})`;
    const values: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const { name, value } of s.inputs ?? []) {
      if (name in values) problems.push(`${where}: ${quote(name)} is given twice.`);
      values[name] = value;
    }
    const fields = blockCreatorParams(block);
    const runner = blockUserParams(block);
    const bad = creatorParamProblems(block, values);
    for (const p of bad) {
      if (fields.some((f) => f.name === p.param)) { problems.push(`${where}: ${p.message}.`.replace(/\.\.$/, '.')); continue; }
      const typed = runner.find((f) => f.name === p.param);
      problems.push(typed
        ? `${where}: ${quote(p.param)} (${typed.label}) is typed by the person who runs the card, so it cannot be set here. Say the suggested value in the title or description instead.`
        : `${where}: there is no input ${quote(p.param)}. ${fields.length ? `Its inputs: ${fields.map((f) => f.name).join(', ')}.` : 'This block takes no inputs.'}`);
    }
    // A retired option still runs on old cards, but a new card must not use it.
    for (const f of fields) {
      const v = values[f.name]?.trim();
      if (v && !bad.some((p) => p.param === f.name) && f.options?.length
        && !pickerOptions(f)?.some((o) => o.value.toLowerCase() === v.toLowerCase())) {
        problems.push(`${where}: ${quote(v)} is no longer offered for ${f.name}.`);
      }
    }
    if (bad.length) return;
    const set = resolveCreatorParams(block, values);
    for (const [name, value] of Object.entries(set)) sp.set(`s${i + 1}.${name}`, value);
    steps.push({ block, set: fields.map((f) => ({ name: f.name, label: f.label, value: set[f.name] })) });
  });

  const text = (name: 'title' | 'description', v: string | undefined) => {
    const t = v?.trim() ?? '';
    if (t.length > CARD_LIMITS[name]) problems.push(`The ${name} is ${t.length} characters; the most is ${CARD_LIMITS[name]}.`);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t)) problems.push(`The ${name} contains control characters.`);
    if (t) sp.set(name, t);
    return t;
  };
  const title = text('title', input.title);
  const description = text('description', input.description);
  if (input.picture !== undefined && input.picture !== '') {
    if ((PRESETS as readonly string[]).includes(input.picture)) sp.set('picture', input.picture);
    else problems.push(`There is no picture ${quote(input.picture)}. Use one of: ${PRESETS.join(', ')}.`);
  }
  if (problems.length) return { ok: false, problems };

  // `blocks` first and with plain commas, as in the documented links.
  const query = `blocks=${input.blocks.map((b) => b.id).join(',')}${sp.size ? `&${sp.toString()}` : ''}`;
  const read = readComposePrefill(new URLSearchParams(query), steps.map((s) => s.set.map((x) => x.name)));
  steps.forEach((s, i) => {
    for (const x of s.set) if ((read.stageParams[i]?.[x.name] ?? '') !== x.value) problems.push(`Block ${i + 1} (${s.block.id}): the composer cannot take this value for ${x.name}.`);
  });
  if (problems.length) return { ok: false, problems };
  return { ok: true, url: `${baseUrl}/compose?${query}`, steps, title, description };
}
