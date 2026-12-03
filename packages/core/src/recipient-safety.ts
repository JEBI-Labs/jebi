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
 *    `creatorAddress` arg is refused. Every creator/runner input (an amount, a number, a string,
 *    an address, bytes) is refused unless it is a static closed list, or it is opted in as
 *    payee-safe below (never an address or bytes).
 *  - approvals: an exact amount (a numeric param or a fixed amount below the unlimited value) to a
 *    fixed spender or the (already vetted) target.
 * JEBI router commission (a fixed router contract, a capped fee shown on the card) is allowed.
 */
import { blockPersonInputs, type ArgSpec, type BlockDef } from './blocks';
import { blockSpecHash } from './onchain';

/**
 * Inputs reviewed as payee-safe: they set how much the runner spends or what they name, never who
 * receives it. An opt-in is bound to the block's exact definition (its spec hash, the hash the
 * on-chain registry pins), so any change to the block drops it and the block is refused until it is
 * reviewed again. Kept beside the definitions, not in them, so the pinned spec hashes stay as they are.
 */
export const PAYEE_SAFE_INPUTS: Readonly<Record<string, { specHash: `0x${string}`; params: readonly string[] }>> = {
  'jebi.eas.stamp': { specHash: '0x7fa595bf7eff848740de0d193d877ed695249550f957428d9dcc3d6b84bf2fff', params: ['eventId'] },
  'jebi.names.claim': { specHash: '0xd78914f9eff2b0964fa29ef4d0436c818ed809b8ef7f0d2f14046fd179df4d67', params: ['name'] },
  'giwa.bridge.deposit-eth': { specHash: '0xaf81fd871c26114114255ff3266ff70237f3857bd28ed8c68eb0e7d90a98799e', params: ['amount'] },
  'giwa.weth.wrap': { specHash: '0x2aa3ee5544d73c8dd0326ff11230db4498a03af25d5677490a23b8c306cc0617', params: ['amount'] },
  'giwa.upname.register': { specHash: '0x4e7c52541a2daa4e4c1a4059ba523691cd58225e7eb749606a03ee969a91e45f', params: ['name'] },
  'ammora.tamm.stake': { specHash: '0x9363e1f774701006e69c6b3048f99ecc56b5b368ddd44af56aff93f97205a96b', params: ['amount'] },
  'giwater.earn.deposit': { specHash: '0xd14d3ccdbea9ad1d7bd487d0d2867b0e67db57b66acc019f9177bdeff982d9ed', params: ['amount'] },
  'giwater.sentusd.deposit': { specHash: '0x9638f663d72dd7edc63854d6a7f966d6bf7783bf1dfd87b849d4d64dbe5689b2', params: ['amount'] },
  'giwater.yzsyrup.deposit': { specHash: '0x1c91ebedbbdbfa95cb88e9218828a45a9b3faf071bc2727daad1d672fefccf9f', params: ['amount'] },
  'giwater.swap.eth-buy': { specHash: '0xf5aa0a5d761231af92571d45ec42ea3cad856dfa17f9b5babdb5a1c5b031a937', params: ['amount'] },
  'quadrix.qduo.redeem': { specHash: '0x2758675330b0bee803c7ca67f157bb25a80b1a7ab373d27e83fbc3a62fe1258f', params: ['shares'] },
};

function payeeSafeParams(block: BlockDef): ReadonlySet<string> {
  const entry = PAYEE_SAFE_INPUTS[block.id];
  if (!entry || entry.specHash !== blockSpecHash(block)) return new Set();
  return new Set(entry.params);
}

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
  const optedIn = payeeSafeParams(block);
  for (const i of blockPersonInputs(block)) {
    if (i.role === 'target') continue;
    if (i.staticOptions && !i.liveOptions) continue;
    if (i.unit === 'address' || i.unit === 'hex') {
      reasons.push(`${i.source}-chosen ${i.unit === 'address' ? 'address' : 'bytes'} (${i.param})`);
    } else if (!optedIn.has(i.param)) {
      reasons.push(`free ${i.source} input not reviewed as payee-safe (${i.param})`);
    }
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
