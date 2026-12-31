import { describe, expect, it, vi } from 'vitest';
import { hexToBytes, keccak256, numberToHex, pad, toHex, type Hex } from 'viem';
import {
  ADULT_GATE, BLOCK_GATES, JEBI_TICKET_ADDRESS, KPROOF, answerProblem, blockGate, blockRegistry, buildBlockTx, conditionsHash, gatePrecheck, gateScopeHash, inputWord,
} from '../src';

const NOW = Date.parse('2026-12-31T06:00:00Z');
const spread = (w: Hex) => [...hexToBytes(w)].map((b) => numberToHex(b, { size: 32 }));
const word = (s: string) => keccak256(toHex(s));
const answer = (over: { scope?: Hex; question?: Hex; date?: number; key?: Hex } = {}) => [
  ...spread(over.scope ?? gateScopeHash(ADULT_GATE)), ...spread(word('person')), ...spread(over.question ?? conditionsHash(ADULT_GATE.conditions)), ...spread(word('holder')),
  numberToHex(over.date ?? 20261231, { size: 32 }), over.key ?? KPROOF.statusKey,
];

describe('kproof', () => {
  it('hashes conditions exactly as KProof does', () => {
    const r = (from: string, to: string, group: number) => ({ kind: 'range', digits: 'YYYYMMDD', from, to, group }) as const;
    // Values computed with the input code of demo.koreanproof.com (2026-12-31).
    expect(conditionsHash([r('00000000', '20071231', 0)])).toBe('0xa28fbedec05196746bccf0df17f3278af1b97f21af170433ae099b80460d7d7f');
    expect(conditionsHash([r('19870101', '20071231', 0), r('20100101', '20101231', 3)])).toBe('0x3c606d579228d6272dc78cabcf10b47ad0327cdb181583ac1221c1a56778683c');
    expect(ADULT_GATE.conditions).toEqual([r('00000000', '20081231', 0)]);
    for (const bad of [[], [r('2007', '20071231', 0)], [r('00000000', '20071231', 16)], Array(17).fill(r('00000000', '20071231', 0))]) expect(() => conditionsHash(bad)).toThrow();
  });

  it('accepts the answer to this question only', () => {
    expect(answerProblem(ADULT_GATE, answer(), '0x600d', NOW)).toBeNull();
    expect(answerProblem(ADULT_GATE, answer({ scope: word('x') }), '0x600d', NOW)).toBe('scope');
    expect(answerProblem(ADULT_GATE, answer({ question: word('x') }), '0x600d', NOW)).toBe('question');
    expect(answerProblem(ADULT_GATE, answer({ key: word('staging') }), '0x600d', NOW)).toBe('status key');
    for (const v of [null, [], answer().slice(1), answer().map((x, i) => (i === 5 ? '0x1' : x))]) expect(answerProblem(ADULT_GATE, v, '0x600d', NOW)).toBe('public inputs');
    for (const p of [undefined, '0x', '0x1', 'zz', `0x${'00'.repeat(20_000)}`]) expect(answerProblem(ADULT_GATE, answer(), p, NOW)).toBe('proof');
    const wide = answer();
    wide[40] = pad('0x0100', { size: 32 });
    expect(answerProblem(ADULT_GATE, wide, '0x600d', NOW)).toBe('person');
    expect(inputWord(wide, 32)).toBeNull();
  });

  it('counts days in Korea, one either side', () => {
    // 2026-12-31 23:30 in Korea, then half an hour past midnight.
    for (const [t, ok] of [['2026-12-31T14:30:00Z', [20261230, 20261231, 20270101]], ['2026-12-31T15:30:00Z', [20261231, 20270101, 20270102]]] as const) {
      for (const date of [20261229, 20261230, 20261231, 20270101, 20270102, 20270103]) {
        expect(answerProblem(ADULT_GATE, answer({ date }), '0x600d', Date.parse(t)), `${t} ${date}`).toBe((ok as readonly number[]).includes(date) ? null : 'date');
      }
    }
    expect(answerProblem(ADULT_GATE, answer({ date: 0 }), '0x600d', NOW)).toBe('date');
  });

  it('the ticket block calls claim() on the gated contract', () => {
    for (const id of Object.keys(BLOCK_GATES)) expect(blockRegistry.get(id)).toBeDefined();
    expect(blockGate('jebi.nft.mint')).toBeUndefined();
    expect(blockGate('constructor')).toBeUndefined();
    const block = blockRegistry.get('jebi.ticket.claim')!;
    const account = '0x18c9bC617aE03be5D877e49598c1485AE28EaC18';
    expect(buildBlockTx(block, { creatorParams: {}, userParams: {}, account, creator: account, now: 0n })).toMatchObject({ to: JEBI_TICKET_ADDRESS, data: '0x4e71d92d' });
  });

  it('says why a wallet cannot take the ticket before a transaction is built', async () => {
    const chain = (passed: boolean, tickets: bigint) => ({ readContract: vi.fn(async ({ functionName }: { functionName: string }) => (functionName === 'passed' ? passed : tickets)) });
    const ask = (c: { readContract: Function }, id = 'jebi.ticket.claim') => gatePrecheck(c, id, '0x18c9bC617aE03be5D877e49598c1485AE28EaC18');
    expect(await ask(chain(false, 0n))).toMatch(/born in 2008 or earlier\. Open it on jebi\.app/);
    expect(await ask(chain(true, 0n))).toBeNull();
    expect(await ask(chain(true, 1n))).toMatch(/already has its ticket/);
    expect(await ask({ readContract: async () => { throw new Error('rpc'); } })).toBeNull();
    const none = chain(false, 0n);
    expect(await ask(none, 'jebi.nft.mint')).toBeNull();
    expect(none.readContract).not.toHaveBeenCalled();
  });
});
