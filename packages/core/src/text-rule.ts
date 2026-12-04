/**
 * Plain-words rules for a text input (a `string` param): length bounds and a full-match pattern.
 * Shared by the server (its 400 message) and the card (the inline message under the field), so
 * the runner reads the same sentence in both places.
 */

/** The bounds a string param gets when its block sets none (see blocks.ts). */
export const TEXT_DEFAULT_MIN = 1;
export const TEXT_DEFAULT_MAX = 256;

export interface TextRule {
  /** The field's label, used by the fallback wording. */
  label: string;
  /** Regex source, matched against the whole value. */
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  /**
   * The most UTF-8 bytes the value may take (a contract that checks `bytes(name).length`). Latin
   * letters, digits and spaces are 1 byte each, a Korean character 3.
   */
  maxBytes?: number;
}

/** The UTF-8 length of a string, as a contract's `bytes(s).length` counts it. */
export function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** "Use 1–20 bytes: a Latin letter, number or space is 1 byte, a Korean character 3." */
function bytesPhrase(min: number, maxBytes: number): string {
  const range = min > TEXT_DEFAULT_MIN ? `${min}–${maxBytes} bytes` : `up to ${maxBytes} bytes`;
  return `Use ${range}: a Latin letter, number or space is 1 byte, a Korean character 3.`;
}

/** What a pattern allows, when it is made only of character classes, groups and quantifiers. */
interface CharSet { lower: boolean; upper: boolean; digits: boolean; others: string[] }

const QUANT = /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/;

function addEscape(set: CharSet, c: string): boolean {
  if (c === 'd') { set.digits = true; return true; }
  if (c === 'w') { set.lower = set.upper = set.digits = true; add(set, '_'); return true; }
  if (/[A-Za-z0-9]/.test(c)) return false; // \s, \b, \D, \p{…}: not described
  add(set, c);
  return true;
}

function add(set: CharSet, c: string) {
  if (!set.others.includes(c)) set.others.push(c);
}

/** Parses `[...]` starting at i (just after the `[`); returns the index after `]`, or -1. */
function readClass(p: string, i: number, set: CharSet): number {
  if (p[i] === '^') return -1;
  let first = true;
  while (i < p.length) {
    const c = p[i];
    if (c === ']' && !first) return i + 1;
    first = false;
    if (c === '\\') {
      if (i + 1 >= p.length || !addEscape(set, p[i + 1])) return -1;
      i += 2;
      continue;
    }
    if (p[i + 1] === '-' && p[i + 2] !== undefined && p[i + 2] !== ']') {
      const range = `${c}-${p[i + 2]}`;
      if (range === 'a-z') set.lower = true;
      else if (range === 'A-Z') set.upper = true;
      else if (range === '0-9') set.digits = true;
      else return -1;
      i += 3;
      continue;
    }
    if (/[A-Za-z0-9]/.test(c)) return -1; // a single letter or digit: too specific to describe
    add(set, c);
    i += 1;
  }
  return -1;
}

function analyse(pattern: string): CharSet | null {
  const set: CharSet = { lower: false, upper: false, digits: false, others: [] };
  let i = 0;
  let depth = 0;
  let any = false;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '[') {
      const next = readClass(pattern, i + 1, set);
      if (next < 0) return null;
      i = next;
      any = true;
    } else if (c === '\\') {
      const e = pattern[i + 1];
      if (e !== 'd' && e !== 'w') return null;
      addEscape(set, e);
      i += 2;
      any = true;
    } else if (pattern.startsWith('(?:', i)) {
      depth += 1; i += 3; continue;
    } else if (c === '(') {
      if (pattern[i + 1] === '?') return null;
      depth += 1; i += 1; continue;
    } else if (c === ')') {
      if (depth === 0) return null;
      depth -= 1; i += 1;
    } else {
      return null; // a literal, `.`, `|`, an anchor: not described
    }
    const q = QUANT.exec(pattern.slice(i));
    if (q) i += q[0].length;
  }
  return depth === 0 && any ? set : null;
}

const NAMES: Record<string, [plural: string, one: string]> = {
  '-': ['hyphens', 'a hyphen'], _: ['underscores', 'an underscore'], '.': ['dots', 'a dot'], ' ': ['spaces', 'a space'],
};
const plural = (c: string) => NAMES[c]?.[0] ?? `"${c}"`;
const single = (c: string) => NAMES[c]?.[1] ?? `"${c}"`;

function list(parts: string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function fullMatch(pattern: string): RegExp | null {
  try {
    return new RegExp(`^(?:${pattern})$`);
  } catch {
    return null;
  }
}

/** Characters the pattern accepts only in the middle of the value (e.g. "a-b" but not "-ab"). */
function innerOnly(re: RegExp, set: CharSet, min: number, max: number): string[] {
  const base = set.lower ? 'a' : set.upper ? 'A' : set.digits ? '0' : '';
  const len = Math.min(Math.max(min, 3), max);
  if (!base || !re.test(base.repeat(len))) return [];
  const mid = base.repeat(len - 1);
  return set.others.filter((c) =>
    !re.test(c + mid) && !re.test(mid + c) && re.test(base.repeat(Math.max(1, Math.floor((len - 1) / 2))) + c + base.repeat(Math.max(1, Math.ceil((len - 1) / 2)))));
}

function lengthPhrase(min: number, max: number, always: boolean): string | null {
  const lo = min > TEXT_DEFAULT_MIN;
  const hi = max < TEXT_DEFAULT_MAX;
  if (lo && min === max) return `exactly ${min} characters`;
  if (lo && hi) return `${min}–${max} characters`;
  if (lo) return `at least ${min} characters`;
  if (hi || always) return `up to ${max} characters`;
  return null;
}

interface Described { set: CharSet | null; edges: string[]; re: RegExp | null; min: number; max: number; maxBytes?: number; hint: string | null }

function describe(rule: TextRule): Described {
  const min = rule.minLength ?? TEXT_DEFAULT_MIN;
  const max = rule.maxLength ?? TEXT_DEFAULT_MAX;
  const re = rule.pattern ? fullMatch(rule.pattern) : null;
  const set = rule.pattern && re ? analyse(rule.pattern) : null;
  const edges = set && re ? innerOnly(re, set, min, max) : [];
  const len = lengthPhrase(min, max, false);
  let hint: string | null = null;
  if (set) {
    const kinds: string[] = [];
    if (set.lower && set.upper) kinds.push('letters');
    else if (set.lower) kinds.push('lowercase letters');
    else if (set.upper) kinds.push('capital letters');
    if (set.digits) kinds.push('numbers');
    kinds.push(...set.others.map(plural));
    hint = `Use ${list(kinds)}${len ? `, ${len}` : ''}${edges.length ? `, not starting or ending with ${list(edges.map(single)).replace(/ and /g, ' or ')}` : ''}.`;
  } else if (!rule.pattern && rule.maxBytes !== undefined) {
    hint = bytesPhrase(min, rule.maxBytes);
  } else if (!rule.pattern && len) {
    hint = `Use ${len}.`;
  }
  return { set, edges, re, min, max, ...(rule.maxBytes !== undefined ? { maxBytes: rule.maxBytes } : {}), hint };
}

/**
 * One short sentence a person can follow ("Use lowercase letters, numbers and hyphens, 3–32
 * characters."), or null when the pattern is too intricate to put in words (or there is no rule
 * beyond the default length).
 */
export function textRuleHint(rule: TextRule): string | null {
  return describe(rule).hint;
}

/**
 * True when the pattern accepts lowercase letters but no capitals, so a card may lowercase what
 * is typed (a name typed "Alice" becomes "alice") instead of refusing it.
 */
export function textRuleLowercase(pattern: string | undefined): boolean {
  if (!pattern) return false;
  const set = fullMatch(pattern) ? analyse(pattern) : null;
  if (set) return set.lower && !set.upper;
  const plain = pattern.replace(/\\./g, '');
  return plain.includes('a-z') && !/[A-Z]/.test(plain);
}

/** "Your name (a-z, 0-9, -)" → "Your name". */
const shortLabel = (label: string) => label.replace(/\s*\([^)]*\)\s*$/, '').trim() || label;

/**
 * Why `value` breaks the rule, in plain words, or null when it is fine. An empty value is not
 * checked here (a missing input is reported on its own). The value is checked trimmed, as the
 * server reads it.
 */
export function textRuleError(rule: TextRule, value: string): string | null {
  const v = value.trim();
  if (v === '') return null;
  const d = describe(rule);
  const lengthOk = v.length >= d.min && v.length <= d.max && (d.maxBytes === undefined || utf8Length(v) <= d.maxBytes);
  const patternOk = !d.re || d.re.test(v);
  if (lengthOk && patternOk) return null;
  const fallback = `This doesn't match the required format: ${shortLabel(rule.label)}.`;
  if (!patternOk && d.set) {
    // Only repeat the hint when the value breaks something the hint says.
    const allowed = (c: string) =>
      (d.set!.lower && c >= 'a' && c <= 'z') || (d.set!.upper && c >= 'A' && c <= 'Z') ||
      (d.set!.digits && c >= '0' && c <= '9') || d.set!.others.includes(c);
    const charsOk = [...v].every(allowed);
    const edgesOk = !d.edges.some((c) => v.startsWith(c) || v.endsWith(c));
    if (charsOk && edgesOk && lengthOk) return fallback;
    return d.hint ?? fallback;
  }
  if (!patternOk) return fallback;
  // Only the length is off.
  if (d.maxBytes !== undefined && utf8Length(v) > d.maxBytes) {
    return `This is ${utf8Length(v)} bytes. ${bytesPhrase(d.min, d.maxBytes)}`;
  }
  return d.hint ?? `Use ${lengthPhrase(d.min, d.max, true)}.`;
}

/** The server's 400 message: the field named, then the same sentence ("Your name: use …"). */
export function textRuleServerError(rule: TextRule, value: string): string | null {
  const msg = textRuleError(rule, value);
  if (!msg) return null;
  if (msg.startsWith("This doesn't match")) return `${shortLabel(rule.label)}: this doesn't match the required format.`;
  return `${shortLabel(rule.label)}: ${msg.charAt(0).toLowerCase()}${msg.slice(1)}`;
}
