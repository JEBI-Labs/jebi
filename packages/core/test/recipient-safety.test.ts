/**
 * Recipient safety (restricted card embeds): every seed block classified from its definition,
 * and every approval in the seed checked for an exact amount.
 */
import { describe, it, expect } from 'vitest';
import { SEED_BLOCKS, approvalIsExact, cardRecipientSafety, recipientSafety, type BlockDef } from '../src';

/** The expected verdict per seed block; a new or changed block must be classified here on purpose. */
const EXPECTED: Record<string, 'safe' | 'refused'> = {
  'jebi.eth.transfer': 'refused', // creator-picked recipient, plain ETH send
  'jebi.nft.mint': 'safe',
  'jebi.eas.stamp': 'safe',
  'jebi.names.claim': 'safe',
  'giwa.bridge.deposit-eth': 'safe',
  'giwa.weth.wrap': 'safe',
  'giwa.dojang.verify': 'safe',
  'giwa.upname.register': 'safe',
  'giwa.faucet.test-token': 'safe',
  'ammora.curve.buy': 'refused', // creator-picked curve from a live catalog, creator referrer
  'ammora.swap.buy': 'refused', // live-catalog curve, creator referrer
  'ammora.tamm.buy': 'refused', // creator referrer
  'ammora.tamm.stake': 'safe',
  'sae.teth.claim': 'safe',
  'sae.launchpad.buy': 'refused', // creator-chosen token address
  'giwater.earn.deposit': 'safe',
  'giwater.sentusd.deposit': 'safe',
  'giwater.yzsyrup.deposit': 'safe',
  'giwater.swap.eth-buy': 'safe',
  'quadrix.qduo.faucet': 'safe',
  'quadrix.qduo.create': 'safe',
  'quadrix.qduo.redeem': 'safe',
};

describe('recipient safety of the seed blocks', () => {
  it('classifies every seed block as expected', () => {
    const table = SEED_BLOCKS.map((b) => {
      const v = recipientSafety(b);
      return { id: b.id, verdict: v.safe ? 'safe' : 'refused', reasons: v.reasons.join('; ') };
    });
    if (process.env.JEBI_PRINT_CLASSIFIER) console.table(table);
    expect(Object.fromEntries(table.map((r) => [r.id, r.verdict]))).toEqual(EXPECTED);
  });

  it('gives the reasons that matter', () => {
    const byId = (id: string) => recipientSafety(SEED_BLOCKS.find((b) => b.id === id)!).reasons;
    expect(byId('jebi.eth.transfer')).toEqual(expect.arrayContaining(['creator-picked target (recipient)', 'plain ETH send to its target']));
    expect(byId('ammora.tamm.buy')).toEqual([expect.stringContaining("pays the card creator's address")]);
    expect(byId('sae.launchpad.buy')).toEqual(['creator-chosen address (token)']);
    expect(byId('ammora.swap.buy')).toEqual(expect.arrayContaining([expect.stringContaining('live catalog')]));
  });

  it('every approval in the seed is an exact amount, never unlimited', () => {
    let n = 0;
    for (const b of SEED_BLOCKS) {
      for (const a of b.approvals ?? []) {
        n++;
        expect(approvalIsExact(a, b), `${b.id} approval of ${a.token}`).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(0);
  });

  it('refuses an unlimited or missing approval amount', () => {
    const base = SEED_BLOCKS.find((b) => b.id === 'ammora.tamm.stake')!;
    const max = (2n ** 256n - 1n).toString();
    const withApproval = (a: object): BlockDef => ({ ...base, approvals: [{ ...base.approvals![0], amountParam: undefined, amount: undefined, ...a }] });
    expect(recipientSafety(withApproval({ amount: max })).safe).toBe(false);
    expect(recipientSafety(withApproval({})).safe).toBe(false);
    expect(recipientSafety(withApproval({ amount: '1000' })).safe).toBe(true);
  });

  it('a card is safe only when every step is', () => {
    const get = (id: string) => SEED_BLOCKS.find((b) => b.id === id);
    expect(cardRecipientSafety([get('giwa.weth.wrap'), get('jebi.nft.mint')]).safe).toBe(true);
    expect(cardRecipientSafety([get('giwa.weth.wrap'), get('ammora.swap.buy')]).safe).toBe(false);
    expect(cardRecipientSafety([get('giwa.weth.wrap'), undefined]).reasons).toEqual(['step 2: unknown block']);
    expect(cardRecipientSafety([]).safe).toBe(false);
  });
});
