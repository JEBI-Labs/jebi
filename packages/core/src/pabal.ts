/**
 * Live pre-checks for the Pabal blocks, run by the card server before it hands out a transaction
 * (like ammoraPrecheck), so a call the contract would reject shows a plain message on the card:
 *
 *  - `pabal.agent.buy-*`: the agent's curve must be trading. CurveMarketV5.curves(id).status:
 *    0 Trading, 1 Exhausted, 2 Swept, 3 Graduated, 4 Rescued; buy() and quoteBuy() revert unless 0.
 *  - `pabal.pusd.claim`: the faucet is not paused and the wallet's 24-hour cooldown is over
 *    (PUSD.nextClaimAt(account)).
 *  - `pabalrace.horse.enter`: the wallet has no horse yet (one per wallet).
 *
 * `pabalrace.horse.spur` has no pre-check on purpose: in a one-confirmation batch (enter, then
 * spur) every step is built before the horse exists, so a NoHorse check would refuse a valid run.
 *
 * Fail-open: if the chain cannot be read the check returns null and the wallet's own simulation
 * stays the backstop. Only a definite answer from the chain blocks the call.
 */
import { parseAbi } from 'viem';
import type { BlockDef } from './blocks';
import { PARTNER_ADDRESSES, pabalAgentOf } from './blocks.seed';
import type { PrecheckClient, PrecheckInput } from './ammora';

export const PABAL_MARKET_ABI = parseAbi([
  'function curves(uint256) view returns (address token, uint256 totalSupply, uint256 sold, uint256 realQuote, address creator, uint16 holderBps, uint8 status, uint64 exhaustedAt, uint64 sweptAt, address pool)',
]);
export const PABAL_PUSD_ABI = parseAbi([
  'function faucetPaused() view returns (bool)',
  'function nextClaimAt(address account) view returns (uint256)',
]);
export const PABAL_RACE_ABI = parseAbi([
  'function horseOf(address owner) view returns (bool exists, string name, uint8 coat, uint64 enteredAt, uint64 spurs, uint64 round, uint64 spursThisRound, uint64 endsAt)',
]);

/** CurveMarketV5.Status values. */
export const PABAL_CURVE_STATUS = { trading: 0, exhausted: 1, swept: 2, graduated: 3, rescued: 4 } as const;

export const PABAL_MESSAGES = {
  curveLeft: 'This agent token has sold out its Pabal curve (it is graduating to a regular pool), so it can no longer be bought with this card. Ask the card creator for a card with another agent.',
  curveMissing: 'Pabal has no curve for this agent, so it cannot be bought with this card.',
  faucetPaused: 'The PUSD faucet is paused by Pabal for now. Try again later.',
  horseExists: 'This wallet already has a horse in Pabal Race (one per wallet). Spur it instead.',
} as const;

/** "You claimed PUSD in the last 24 hours. You can claim again in about 3 h 5 min." */
export function pusdCooldownMessage(secondsLeft: number): string {
  const s = Math.max(60, Math.ceil(secondsLeft));
  const h = Math.floor(s / 3600);
  const m = Math.ceil((s % 3600) / 60);
  const wait = h > 0 ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
  return `This wallet claimed PUSD in the last 24 hours. It can claim again in about ${wait}.`;
}

/** Message for a curve status, or null when it is trading. */
export function pabalCurveStatusMessage(status: number): string | null {
  return status === PABAL_CURVE_STATUS.trading ? null : PABAL_MESSAGES.curveLeft;
}

/** True when `pabalPrecheck` has something to check for this block. */
export function hasPabalPrecheck(block: Pick<BlockDef, 'id'>): boolean {
  return !!pabalAgentOf(block.id) || block.id === 'pabal.pusd.claim' || block.id === 'pabalrace.horse.enter';
}

/** Null when the call may go ahead (or the chain could not be read); otherwise the card's message. */
export async function pabalPrecheck(client: PrecheckClient, input: PrecheckInput): Promise<string | null> {
  try {
    const agent = pabalAgentOf(input.block.id);
    if (agent) {
      const curve = await client.readContract({
        address: PARTNER_ADDRESSES.pabalCurveMarket, abi: PABAL_MARKET_ABI, functionName: 'curves', args: [BigInt(agent.agentId)],
      }) as readonly unknown[];
      const token = String(curve[0]).toLowerCase();
      if (token === '0x0000000000000000000000000000000000000000') return PABAL_MESSAGES.curveMissing;
      return pabalCurveStatusMessage(Number(curve[6]));
    }
    if (input.block.id === 'pabal.pusd.claim') {
      const pusd = PARTNER_ADDRESSES.pabalPusd as `0x${string}`;
      const [paused, next] = await Promise.all([
        client.readContract({ address: pusd, abi: PABAL_PUSD_ABI, functionName: 'faucetPaused' }),
        client.readContract({ address: pusd, abi: PABAL_PUSD_ABI, functionName: 'nextClaimAt', args: [input.account] }),
      ]);
      if (paused === true) return PABAL_MESSAGES.faucetPaused;
      const now = BigInt(input.now ?? Math.floor(Date.now() / 1000));
      if (typeof next === 'bigint' && next > now) return pusdCooldownMessage(Number(next - now));
      return null;
    }
    if (input.block.id === 'pabalrace.horse.enter') {
      const horse = await client.readContract({
        address: PARTNER_ADDRESSES.pabalRace, abi: PABAL_RACE_ABI, functionName: 'horseOf', args: [input.account],
      }) as readonly unknown[];
      return horse[0] === true ? PABAL_MESSAGES.horseExists : null;
    }
  } catch {
    return null;
  }
  return null;
}
