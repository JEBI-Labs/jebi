import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from 'viem';

/**
 * MOI (모이, bird feed) — the codec for tipping a tweet author.
 *
 * An X handle is not a JEBI name, but it maps onto one deterministically, so the tip button
 * can ask the JebiNames registrar "who is this?" without any server round-trip. Encoding and
 * decoding live here; the eth_call itself goes through the background worker (utils/messages).
 */

const JEBI_NAMES_ABI = parseAbi(['function resolve(string name) view returns (address)']);

/**
 * Kept in lockstep with JebiNames._isValidName (and @jebi/core's buildRegisterNameTx):
 * 3-32 chars of a-z, 0-9 and hyphen, never starting or ending with a hyphen.
 */
const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/**
 * Turn an X handle into the JEBI name it would claim, or null when no such name can exist.
 *
 * X allows underscores, which JebiNames does not, so they become hyphens — the one
 * substitution that keeps the name readable. A null result means the button is never worth
 * injecting: the registrar could not hold this name under any circumstances.
 */
export function normalizeHandle(handle: string): string | null {
  const name = handle.replace(/^@/, '').toLowerCase().replace(/_/g, '-');
  return NAME_RE.test(name) ? name : null;
}

/** Calldata for `resolve(string)` — feed it to eth_call against the registrar. */
export function resolveCalldata(name: string): Hex {
  return encodeFunctionData({ abi: JEBI_NAMES_ABI, functionName: 'resolve', args: [name] });
}

/**
 * Read an eth_call result back as an address.
 *
 * The registrar answers with the zero address for an unclaimed name, which is a "no" rather
 * than an error — both that and undecodable junk come back as null.
 */
export function decodeResolved(hex: string): `0x${string}` | null {
  try {
    const address = decodeFunctionResult({
      abi: JEBI_NAMES_ABI,
      functionName: 'resolve',
      data: hex as Hex,
    });
    return address === ZERO_ADDRESS ? null : address;
  } catch {
    return null;
  }
}

/** 1,234 rather than 1234 — no locale APIs, so the format never drifts across environments. */
function withThousandsCommas(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** A stable, non-negative integer read from a slice of an address's hex digits. */
function seedFrom(hex: string, start: number, end: number): number {
  return parseInt(hex.slice(start, end) || '0', 16) || 0;
}

/**
 * Placeholder on-chain stats for the MOI tip card.
 *
 * There is no real indexer or points service yet, so this derives three pseudo-metrics
 * straight from the recipient address's own hex bytes — deterministic and Math.random-free,
 * so a demo shows the same numbers on every render instead of jittering. Swap this out once
 * a real backend can answer "how much has this address earned/acted on-chain".
 */
export function mockOnchainStats(address: string): Array<{ label: string; value: string }> {
  const hex = address.toLowerCase().replace(/^0x/, '').padEnd(40, '0');

  const points = 800 + (seedFrom(hex, 0, 4) % (9999 - 800 + 1));
  const score = 55 + (seedFrom(hex, 4, 8) % (99 - 55 + 1));
  const actions = 5 + (seedFrom(hex, 8, 12) % (120 - 5 + 1));

  return [
    { label: 'JEBI Points', value: withThousandsCommas(points) },
    { label: 'On-chain Score', value: `${score}/100` },
    { label: 'JEBI Calls', value: String(actions) },
  ];
}
