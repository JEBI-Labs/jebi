/**
 * POST /api/calls/{id} pre-check (precheckPost): a graduated Ammora curve, or a wallet Ammora
 * staking does not admit, gets a plain 409 message before any transaction is handed out.
 */
import { describe, it, expect } from 'vitest';
import { AMMORA_CURVES, AMMORA_MESSAGES, PARTNER_ADDRESSES, type PrecheckClient } from '@jebi/core';
import { precheckPost, CallError } from '../src/lib/call-logic';

const CREATOR = '0x1111111111111111111111111111111111111111';
const ACCT = '0x2222222222222222222222222222222222222222' as const;
const base = { shortId: 'amm12345', creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png' };
const chain = (stages: unknown[]) => ({ ...base, template: 'chain', params: JSON.stringify({ stages }) });
const NEXIUM = AMMORA_CURVES[0].value;
const DEXGATE = AMMORA_CURVES.find((c) => 'retired' in c)!.value;

function fake(answers: Record<string, unknown> | 'down'): PrecheckClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async readContract({ address, functionName }) {
      calls.push(`${address}.${functionName}`);
      if (answers === 'down') throw new Error('rpc down');
      return answers[functionName];
    },
  };
}
const STAKE_OK = { excluded: false, depositsPaused: false, periodEnd: 99_999_999_999n, revoked: false, eligible: true };

async function errorOf(p: Promise<void>): Promise<CallError | null> {
  try { await p; return null; } catch (e) { return e as CallError; }
}

describe('precheckPost', () => {
  it('refuses a buy on a curve that left trading with a 409 and the plain message', async () => {
    const e = await errorOf(precheckPost(chain([{ blockId: 'ammora.curve.buy', params: { curve: DEXGATE } }]), { amount: '0.01' }, ACCT, fake({ status: 2 })));
    expect(e).toBeInstanceOf(CallError);
    expect(e!.status).toBe(409);
    expect(e!.message).toBe(AMMORA_MESSAGES.curveLeft);
  });
  it('lets a trading curve through, reading the picked curve', async () => {
    const c = fake({ status: 1 });
    await expect(precheckPost(chain([{ blockId: 'ammora.curve.buy', params: { curve: NEXIUM } }]), {}, ACCT, c)).resolves.toBeUndefined();
    expect(c.calls).toEqual([`${NEXIUM}.status`]);
  });
  it('checks the stage the POST builds (stage=1 of a chain card)', async () => {
    const card = chain([{ blockId: 'giwa.weth.wrap', params: {} }, { blockId: 'ammora.curve.buy', params: { curve: DEXGATE } }]);
    const c = fake({ status: 3 });
    await expect(precheckPost(card, {}, ACCT, c)).resolves.toBeUndefined(); // stage 0: wrap, nothing to check
    expect(c.calls).toEqual([]);
    expect((await errorOf(precheckPost(card, { stage: '1' }, ACCT, c)))!.message).toBe(AMMORA_MESSAGES.curveLeft);
  });
  it('stake: a wallet that is not admitted is told to sign up on ammora.org first', async () => {
    const card = chain([{ blockId: 'ammora.tamm.stake', params: {} }]);
    await expect(precheckPost(card, { amount: '10' }, ACCT, fake(STAKE_OK))).resolves.toBeUndefined();
    const e = await errorOf(precheckPost(card, { amount: '10' }, ACCT, fake({ ...STAKE_OK, eligible: false })));
    expect(e!.status).toBe(409);
    expect(e!.message).toBe(AMMORA_MESSAGES.stakeNotAdmitted);
    const c = fake(STAKE_OK);
    await precheckPost(card, {}, ACCT, c);
    expect(c.calls).toContain(`${PARTNER_ADDRESSES.ammoraIdentity}.eligible`);
  });
  it('fails open (chain unreadable, legacy templates, broken stage index)', async () => {
    await expect(precheckPost(chain([{ blockId: 'ammora.curve.buy', params: { curve: DEXGATE } }]), {}, ACCT, fake('down'))).resolves.toBeUndefined();
    await expect(precheckPost({ ...base, template: 'mint', params: '{}' }, {}, ACCT, fake({}))).resolves.toBeUndefined();
    await expect(precheckPost(chain([{ blockId: 'ammora.curve.buy', params: { curve: DEXGATE } }]), { stage: '7' }, ACCT, fake({ status: 2 }))).resolves.toBeUndefined();
  });
});
