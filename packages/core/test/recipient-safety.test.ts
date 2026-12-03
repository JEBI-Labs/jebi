/**
 * Recipient safety (restricted card embeds): every seed block classified from its definition,
 * and every approval in the seed checked for an exact amount.
 */
import { describe, it, expect } from 'vitest';
import { PAYEE_SAFE_INPUTS, SEED_BLOCKS, approvalIsExact, blockSpecHash, cardRecipientSafety, recipientSafety, type BlockDef } from '../src';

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
    expect(byId('ammora.tamm.buy')).toEqual(expect.arrayContaining([expect.stringContaining("pays the card creator's address")]));
    expect(byId('sae.launchpad.buy')).toEqual(expect.arrayContaining(['creator-chosen address (token)']));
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
    const fixed = withApproval({ amount: '1000' });
    expect(approvalIsExact(fixed.approvals![0], fixed)).toBe(true);
  });

  it('an un-reviewed free uint or string input makes a block unsafe', () => {
    const stake = SEED_BLOCKS.find((b) => b.id === 'ammora.tamm.stake')!;
    // A creator-set number the block definition does not opt in (e.g. a tip size or a token id).
    const withUint: BlockDef = { ...stake, abi: 'function deposit(uint256 amount, uint256 extra)', args: [...stake.args, { source: 'creator', name: 'extra', param: 'extra', label: 'Extra', unit: 'raw' }] };
    expect(recipientSafety(withUint).reasons).toContain('free creator input not reviewed as payee-safe (extra)');
    const names = SEED_BLOCKS.find((b) => b.id === 'jebi.names.claim')!;
    const withString: BlockDef = { ...names, args: [{ ...(names.args[0] as object), param: 'memo' } as BlockDef['args'][number]] };
    expect(recipientSafety(withString).safe).toBe(false);
  });

  it('an opt-in is bound to the exact definition: any change to the block drops it', () => {
    const wrap = SEED_BLOCKS.find((b) => b.id === 'giwa.weth.wrap')!;
    expect(recipientSafety(wrap).safe).toBe(true);
    expect(recipientSafety({ ...wrap, label: 'Wrap it' }).reasons).toEqual(['free user input not reviewed as payee-safe (amount)']);
  });

  it('every payee-safe opt-in matches a seed block as it is today', () => {
    for (const [id, entry] of Object.entries(PAYEE_SAFE_INPUTS)) {
      const block = SEED_BLOCKS.find((b) => b.id === id);
      expect(block, id).toBeDefined();
      expect(blockSpecHash(block), id).toBe(entry.specHash);
    }
  });

  it('a card is safe only when every step is', () => {
    const get = (id: string) => SEED_BLOCKS.find((b) => b.id === id);
    expect(cardRecipientSafety([get('giwa.weth.wrap'), get('jebi.nft.mint')]).safe).toBe(true);
    expect(cardRecipientSafety([get('giwa.weth.wrap'), get('ammora.swap.buy')]).safe).toBe(false);
    expect(cardRecipientSafety([get('giwa.weth.wrap'), undefined]).reasons).toEqual(['step 2: unknown block']);
    expect(cardRecipientSafety([]).safe).toBe(false);
  });
});
