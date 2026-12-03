/**
 * Recipient safety of a block, for cards shown on sites JEBI does not know (open card embeds,
 * "restricted mode"). A block is recipient-safe when everything it sends (ETH, tokens, approvals,
 * NFTs) can only go to the runner's own account or to a contract fixed in the seed: no address
 * the card's creator chooses, and no free address at all, can receive anything.
 *
 * Read from the block definition itself, never from its id:
 *  - target: a fixed address, or a runner pick from a static (seed-defined) closed list. A
 *    creator-picked target or one from a live catalog is refused.
 *  - a plain ETH send (empty ABI) is refused: its target receives the value outright.
 *  - args: fixed values, `account`, deadlines, quotes and closed-list choices are fine. A
 *    `creatorAddress` arg, or any creator/user address or bytes input without a static closed
 *    list, is refused.
 *  - approvals: an exact amount (a numeric param or a fixed amount below the unlimited value) to a
 *    fixed spender or the (already vetted) target.
 * JEBI router commission (a fixed router contract, a capped fee shown on the card) is allowed.
 */
import { blockPersonInputs, type ArgSpec, type BlockDef } from './blocks';

export interface RecipientVerdict {
  safe: boolean;
  /** Why it is refused (empty when safe). */
  reasons: string[];
}

/** 2^256 - 1 and anything from 2^255 up: "unlimited" allowances. */
const UNLIMITED_FROM = 2n ** 255n;

function walk(specs: ArgSpec[], visit: (s: ArgSpec) => void): void {
  for (const s of specs) {
    visit(s);
    if (s.source === 'tuple') walk(s.components, visit);
    else if (s.source === 'array') walk(s.items, visit);
    else if (s.source === 'encoded') walk(s.args, visit);
  }
}

/** True when an approval's allowance is exact: never unlimited, never missing. */
export function approvalIsExact(a: NonNullable<BlockDef['approvals']>[number], block: BlockDef): boolean {
  if (a.amountParam !== undefined && a.amount !== undefined) return false;
  if (a.amount !== undefined) {
    try {
      const n = BigInt(a.amount);
      return n > 0n && n < UNLIMITED_FROM;
    } catch {
      return false;
    }
  }
  if (a.amountParam === undefined) return false;
  const input = blockPersonInputs(block).find((i) => i.param === a.amountParam);
  if (!input) return false;
  const u = input.unit;
  return typeof u === 'object' || u === 'ether' || u === 'raw';
}

export function recipientSafety(block: BlockDef): RecipientVerdict {
  const reasons: string[] = [];
  const t = block.target;
  if (typeof t === 'object') {
    if (t.source === 'creator') reasons.push(`creator-picked target (${t.param})`);
    else if (t.optionsFrom) reasons.push(`target from a live catalog (${t.optionsFrom}), not seed-defined`);
    else if (!t.options?.length) reasons.push(`free runner-typed target (${t.param})`);
  }
  if (!block.abi && !block.builtin) reasons.push('plain ETH send to its target');

  walk(block.args, (s) => {
    if (s.source === 'creatorAddress') reasons.push(`pays the card creator's address (${s.name ?? 'creatorAddress'})`);
  });
  for (const i of blockPersonInputs(block)) {
    if (i.role !== 'arg') continue;
    if (i.unit !== 'address' && i.unit !== 'hex') continue;
    if (i.staticOptions && !i.liveOptions) continue;
    reasons.push(`${i.source}-chosen ${i.unit === 'address' ? 'address' : 'bytes'} (${i.param})`);
  }
  for (const a of block.approvals ?? []) {
    if (!approvalIsExact(a, block)) reasons.push(`approval of ${a.token} is not an exact amount`);
  }
  return { safe: reasons.length === 0, reasons: [...new Set(reasons)] };
}

/** A card is recipient-safe when every one of its steps' blocks is. */
export function cardRecipientSafety(blocks: readonly (BlockDef | undefined)[]): RecipientVerdict {
  if (!blocks.length) return { safe: false, reasons: ['no steps'] };
  const reasons: string[] = [];
  blocks.forEach((b, i) => {
    if (!b) {
      reasons.push(`step ${i + 1}: unknown block`);
      return;
    }
    for (const r of recipientSafety(b).reasons) reasons.push(`step ${i + 1} (${b.name}): ${r}`);
  });
  return { safe: reasons.length === 0, reasons };
}
