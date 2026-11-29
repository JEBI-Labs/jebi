/** Pure parts of scripts/test-runs.mjs (docs/handover/06-showcase-and-test-data.md). */
import { describe, it, expect } from 'vitest';
import * as lib from '../../scripts/test-runs-lib.mjs';

const A = '0x' + '11'.repeat(20);
const B = '0x' + '22'.repeat(20);

describe('test-runs parseArgs', () => {
  it('defaults to the tip and mint showcase cards', () => {
    const o = lib.parseArgs(['https://jebi-app.onrender.com/']);
    expect(o).toMatchObject({ base: 'https://jebi-app.onrender.com', cards: ['qpanskaf', 'cqkd3ecv'], paceMs: 4000, dryRun: false, runs: undefined });
  });
  it('reads every option', () => {
    const o = lib.parseArgs(['http://localhost:3000', '--runs', '5', '--cards', 'abcd1234,zz99yy88', '--amounts', '0.001,0.002', '--pace', '0', '--dry-run', '--fund-from', '--fund-target', '0.003', '--addresses', A]);
    expect(o).toMatchObject({ runs: 5, cards: ['abcd1234', 'zz99yy88'], amounts: ['0.001', '0.002'], paceMs: 0, dryRun: true, fundFrom: true, fundTarget: '0.003', addresses: [A] });
  });
  it('refuses bad input', () => {
    expect(() => lib.parseArgs([])).toThrow(/baseUrl/);
    expect(() => lib.parseArgs(['http://example.com'])).toThrow(/https/);
    expect(() => lib.parseArgs(['https://x.io', '--runs', '0'])).toThrow(/runs/);
    expect(() => lib.parseArgs(['https://x.io', '--amounts', '-1'])).toThrow(/amounts/);
    expect(() => lib.parseArgs(['https://x.io', '--cards', 'BAD!'])).toThrow(/cards/);
    expect(() => lib.parseArgs(['https://x.io', '--fund-target', '5'])).toThrow(/fund-target/);
    expect(() => lib.parseArgs(['https://x.io', '--addresses', A])).toThrow(/dry-run/);
    expect(() => lib.parseArgs(['https://x.io', '--nope'])).toThrow(/unknown/);
  });
});

describe('test-runs parseKeys', () => {
  it('splits and validates without echoing the value', () => {
    const k = '0x' + 'ab'.repeat(32);
    expect(lib.parseKeys(` ${k} ,`)).toEqual([k]);
    expect(lib.parseKeys(undefined)).toEqual([]);
    try { lib.parseKeys('0xdeadbeef'); throw new Error('no throw'); } catch (e) {
      expect((e as Error).message).toMatch(/entry 1/);
      expect((e as Error).message).not.toContain('deadbeef');
    }
    expect(() => lib.parseKeys(`${k},${k.toUpperCase().replace('0X', '0x')}`)).toThrow(/duplicate/);
  });
});

describe('test-runs planRuns / overCap', () => {
  it('defaults to runners × cards × 2 and rotates cards, runners and amounts', () => {
    const plan = lib.planRuns({ runs: undefined, cards: ['tip', 'mint'], amounts: ['1', '2'], runners: [A, B], needsAmount: (id: string) => id === 'tip' });
    expect(plan).toHaveLength(8);
    expect(plan.slice(0, 4).map((r) => [r.shortId, r.runner, r.amount])).toEqual([
      ['tip', A, '1'], ['mint', A, undefined], ['tip', B, '2'], ['mint', B, undefined],
    ]);
    expect(lib.overCap(plan)).toEqual([]);
  });
  it('flags runs beyond the per-card daily credit', () => {
    const plan = lib.planRuns({ runs: 3, cards: ['tip'], amounts: ['1'], runners: [A] });
    expect(lib.overCap(plan)).toEqual([{ runner: A, shortId: 'tip', runs: 3, over: 1 }]);
  });
});

describe('test-runs fillHref / unsupportedStage', () => {
  it('fills {amount} and posts to the server we talk to', () => {
    expect(lib.fillHref('https://jebi.app/api/calls/qpanskaf?amount={amount}', 'http://localhost:3000', { amount: '0.0001' }))
      .toBe('http://localhost:3000/api/calls/qpanskaf?amount=0.0001');
    expect(lib.fillHref('https://jebi.app/api/calls/cqkd3ecv', 'https://x.io', {})).toBe('https://x.io/api/calls/cqkd3ecv');
    expect(() => lib.fillHref('https://jebi.app/api/calls/a?stage=1&name={name}', 'https://x.io', { amount: '1' })).toThrow(/name/);
  });
  it('accepts plain GIWA stages only', () => {
    expect(lib.unsupportedStage({ chainId: 91342 }, { parameters: [{ name: 'amount' }] })).toBeNull();
    expect(lib.unsupportedStage({ chainId: 11155111 }, {})).toMatch(/chain/);
    expect(lib.unsupportedStage({ chainId: 91342, approve: [{}] }, {})).toMatch(/approvals/);
    expect(lib.unsupportedStage({ chainId: 91342 }, { parameters: [{ name: 'shares' }] })).toMatch(/shares/);
  });
});

describe('test-runs retry and claim classification', () => {
  it('retries 429, 5xx and a receipt not yet visible, not other errors', () => {
    expect(lib.isTransient(429, {})).toBe(true);
    expect(lib.isTransient(502, {})).toBe(true);
    expect(lib.isTransient(409, { error: 'transaction receipt not available yet — retry shortly' })).toBe(true);
    expect(lib.isTransient(409, { error: 'this transaction was already credited to another card' })).toBe(false);
    expect(lib.isTransient(400, { error: 'transaction does not match this card' })).toBe(false);
    expect(lib.backoffMs(0)).toBe(2000);
    expect(lib.backoffMs(10)).toBe(60_000);
    expect(lib.backoffMs(0, '7')).toBe(7000);
  });
  it('classifies claim replies', () => {
    expect(lib.classifyClaim({ credited: [{ reason: 'execute', points: 10 }], capped: [] })).toBe('credited');
    expect(lib.classifyClaim({ credited: [{ reason: 'execute', points: 10 }], capped: ['creator daily limit reached'] })).toBe('capped');
    expect(lib.classifyClaim({ credited: [], capped: ['executor daily limit reached'] })).toBe('capped');
    expect(lib.classifyClaim({ alreadyClaimed: true, credited: [] })).toBe('already');
  });
});

describe('test-runs gas accounting', () => {
  it('adds the L1 fee when present and sums results', () => {
    expect(lib.gasCost({ gasUsed: 100n, effectiveGasPrice: 3n })).toBe(300n);
    expect(lib.gasCost({ gasUsed: 100n, effectiveGasPrice: 3n, l1Fee: '0x10' })).toBe(316n);
    expect(lib.topUp(5n, 10n)).toBe(5n);
    expect(lib.topUp(15n, 10n)).toBe(0n);
    const s = lib.summarize([
      { status: 'ok', gasWei: 1n, valueWei: 2n, claim: 'credited' },
      { status: 'ok', gasWei: 1n, claim: 'capped' },
      { status: 'failed' },
      { status: 'skipped' },
    ]);
    expect(s).toMatchObject({ ok: 2, failed: 1, skipped: 1, gasWei: 2n, valueWei: 2n, credited: 1, capped: 1 });
  });
});
