import { describe, it, expect } from 'vitest';
import { decodeFunctionData, getAddress, parseAbi, parseEther, toFunctionSelector } from 'viem';
import {
  BlockError, blockCreatorParams, blockQuoteCalls, blockUserParams, buildBlockApprovals, buildBlockTx, quoteBlock,
  resolveCreatorParams, resolveTokenRoute, validateBlockDef, type BlockDef, type QuoteClient,
} from '../src/blocks';
import { blockRegistry } from '../src/registry';
import {
  KNOWN_TOKEN_DECIMALS, KNOWN_TOKEN_SYMBOLS, PABAL_AGENTS, PABAL_BUY_ABI, PABAL_RACE_COATS, PARTNER_ADDRESSES, pabalAgentOf,
} from '../src/blocks.seed';
import { feeInclusiveParams, isRouted, isTokenRouted, routerCallsFor } from '../src/router';
import { PABAL_MESSAGES, hasPabalPrecheck, pabalPrecheck, pusdCooldownMessage } from '../src/pabal';
import type { PrecheckClient } from '../src/ammora';
import { textRuleError, textRuleHint, textRuleServerError, utf8Length } from '../src/text-rule';

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const CREATOR = '0x2222222222222222222222222222222222222222' as const;
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const get = (id: string) => blockRegistry.get(id)!;
const ctx = (over: Partial<Parameters<typeof buildBlockTx>[1]> = {}) => ({
  creatorParams: {}, userParams: {}, account: ACCOUNT, creator: CREATOR, now: 1_700_000_000n, ...over,
});
const MARKET = PARTNER_ADDRESSES.pabalCurveMarket;
const PUSD = PARTNER_ADDRESSES.pabalPusd;
const RACE = PARTNER_ADDRESSES.pabalRace;
const BUY = parseAbi([PABAL_BUY_ABI]);
const QUOTE = parseAbi(['function quoteBuy(uint256 agentId, uint256 quoteIn) view returns (uint256 tokensOut)']);
const ENTER = parseAbi(['function enter(string name, uint8 coat)']);
const SELL = toFunctionSelector('function sell(uint256,uint256,uint256)');

describe('Pabal seed blocks', () => {
  it('addresses are checksummed; two agents listed, each with its own buy block', () => {
    for (const a of [PUSD, MARKET, RACE, ...PABAL_AGENTS.map((x) => x.token)]) expect(getAddress(a)).toBe(a);
    expect(PABAL_AGENTS.map((a) => [a.agentId, a.symbol])).toEqual([['261', 'IBN'], ['58050', 'HBLMP']]);
    expect(blockRegistry.blocks.filter((b) => b.project.id === 'pabal').map((b) => [b.id, b.name])).toEqual([
      ['pabal.pusd.claim', 'Claim free PUSD from the Pabal faucet'],
      ['pabal.agent.buy-ibn', 'Buy IBN on Pabal'],
      ['pabal.agent.buy-hblmp', 'Buy HBLMP on Pabal'],
      ['pabalrace.horse.enter', 'Enter a horse in Pabal Race'],
      ['pabalrace.horse.spur', 'Spur your horse in Pabal Race'],
    ]);
    for (const b of blockRegistry.blocks.filter((x) => x.project.id === 'pabal')) {
      expect(() => validateBlockDef(b)).not.toThrow();
      expect(b.routable).toBe(false);
      expect(b.sponsorable).toBeUndefined();
      expect(`${b.name} ${b.description} ${b.label} ${b.message}`).not.toMatch(/\b(action|blink)s?\b/i);
    }
    expect(KNOWN_TOKEN_SYMBOLS[PUSD.toLowerCase()]).toBe('PUSD');
    expect(KNOWN_TOKEN_DECIMALS[PUSD.toLowerCase()]).toBe(18);
    for (const a of PABAL_AGENTS) {
      expect(KNOWN_TOKEN_SYMBOLS[a.token.toLowerCase()]).toBe(a.symbol);
      expect(KNOWN_TOKEN_DECIMALS[a.token.toLowerCase()]).toBe(18);
    }
  });

  it('claim, enter and spur are direct calls with no commission (they act for msg.sender)', () => {
    for (const id of ['pabal.pusd.claim', 'pabalrace.horse.enter', 'pabalrace.horse.spur']) {
      const b = get(id);
      expect(b.tokenRoute).toBeUndefined();
      expect(isRouted(b, ROUTER)).toBe(false);
      expect(isTokenRouted(b, ROUTER, {})).toBe(false);
    }
    expect(buildBlockTx(get('pabal.pusd.claim'), ctx())).toMatchObject({ to: PUSD, data: '0x4e71d92d', value: '0' });
    expect(buildBlockTx(get('pabalrace.horse.spur'), ctx())).toMatchObject({ to: RACE, data: '0x1272dc25', value: '0' });
  });

  for (const agent of PABAL_AGENTS) {
    it(`buy-${agent.slug}: agent id, quote and sweep are fixed together; the runner types only PUSD`, () => {
      const b = get(`pabal.agent.buy-${agent.slug}`);
      expect(pabalAgentOf(b.id)).toBe(agent);
      expect(blockCreatorParams(b)).toEqual([]);
      expect(blockUserParams(b).map((f) => [f.name, f.label, f.decimals])).toEqual([['amount', 'Amount (PUSD)', 18]]);
      expect(buildBlockApprovals(b, ctx({ userParams: { amount: '5' } }))).toEqual([]); // PUSD trusts the market
      const tx = buildBlockTx(b, { ...ctx({ userParams: { amount: '5' } }), quotes: { minTokensOut: 123n } });
      expect(tx.to).toBe(MARKET);
      expect(tx.data.slice(0, 10)).toBe('0x40993b26');
      expect(decodeFunctionData({ abi: BUY, data: tx.data }).args).toEqual([BigInt(agent.agentId), parseEther('5'), 123n]);
      expect(() => buildBlockTx(b, ctx({ userParams: { amount: '5' } }))).toThrow(/No minimum could be quoted/);
      // The quote reads quoteBuy for the same agent and amount on the market; the token is the agent's.
      const [q] = blockQuoteCalls(b, ctx({ userParams: { amount: '5' } }));
      expect(q.call.to).toBe(MARKET);
      expect(decodeFunctionData({ abi: QUOTE, data: q.call.data }).args).toEqual([BigInt(agent.agentId), parseEther('5')]);
      expect(q.outToken).toBe(agent.token);
      // Token route: PUSD in, fee-inclusive, sweep exactly this agent's token, pulled without allowance.
      expect(b.tokenRoute).toEqual({ tokenIn: PUSD, symbol: 'PUSD', amountParam: 'amount', sweep: [agent.token], pullsWithoutAllowance: true });
      expect(isTokenRouted(b, ROUTER, {})).toBe(true);
      expect(resolveTokenRoute(b, ctx({ userParams: { amount: '5' } }))).toEqual({ tokenIn: PUSD, symbol: 'PUSD', amount: parseEther('5'), decimals: 18, sweep: [agent.token] });
      expect(feeInclusiveParams(b, ROUTER, ROUTER, {})).toEqual([{ param: 'amount', mode: 'token', decimals: 18 }]);
    });
  }

  it('quoteBlock names the agent token from the block (fixed outToken) and applies 1% slippage', async () => {
    const b = get('pabal.agent.buy-ibn');
    const calls: string[] = [];
    const client: QuoteClient = {
      call: async ({ to, data }) => {
        calls.push(to);
        if (to === MARKET) return { data: `0x${(1000n * 10n ** 18n).toString(16).padStart(64, '0')}` };
        throw new Error('no metadata');
      },
    };
    const [q] = await quoteBlock(client, b, ctx({ userParams: { amount: '5' } }));
    expect(q).toMatchObject({ arg: 'minTokensOut', expected: 1000n * 10n ** 18n, minimum: 990n * 10n ** 18n, token: PABAL_AGENTS[0].token });
    expect(calls[0]).toBe(MARKET);
  });

  it('an outToken may be a fixed address, and nothing else besides { param } / { fn }', () => {
    const b = structuredClone(get('pabal.agent.buy-ibn')) as BlockDef;
    const quoted = b.args[2] as Extract<BlockDef['args'][number], { source: 'quoted' }>;
    quoted.quote.outToken = { address: 'nope' as `0x${string}` };
    expect(() => validateBlockDef(b)).toThrow(/outToken/);
    quoted.quote.outToken = { address: PUSD, fn: 'x' } as never;
    expect(() => validateBlockDef(b)).toThrow(/outToken/);
  });
});

describe('the router allowlist for Pabal', () => {
  it('adds exactly (CurveMarketV5, buy) with PUSD watched, and nothing for the claim or the race', () => {
    const calls = routerCallsFor(blockRegistry.blocks);
    const pabal = calls.filter((c) => c.blocks.some((id) => id.startsWith('pabal')));
    expect(pabal).toEqual([{
      target: MARKET, selector: '0x40993b26', watchToken: PUSD,
      blocks: PABAL_AGENTS.map((a) => `pabal.agent.buy-${a.slug}`),
    }]);
    expect(calls.some((c) => c.target.toLowerCase() === MARKET.toLowerCase() && c.selector !== '0x40993b26')).toBe(false);
    expect(calls.some((c) => c.selector === SELL)).toBe(false);
    expect(calls.some((c) => [PUSD, RACE].map((x) => x.toLowerCase()).includes(c.target.toLowerCase()))).toBe(false);
  });
});

describe('pabalrace.horse.enter: the name is 1–20 bytes, the coat a creator pick 0–3', () => {
  const b = get('pabalrace.horse.enter');
  it('offers four neutral coats; coat 0 is allowed; anything else is refused', () => {
    expect(PABAL_RACE_COATS.map((c) => c.label)).toEqual(['Coat 1', 'Coat 2', 'Coat 3', 'Coat 4']);
    expect(blockCreatorParams(b)[0]).toMatchObject({ name: 'coat', options: PABAL_RACE_COATS.map((c) => ({ ...c })) });
    expect(resolveCreatorParams(b, { coat: '0' })).toEqual({ coat: '0' });
    expect(() => resolveCreatorParams(b, { coat: '4' })).toThrow(/not one of the allowed values/);
    const tx = buildBlockTx(b, ctx({ creatorParams: { coat: '2' }, userParams: { name: 'JEBI Pony' } }));
    expect(tx.to).toBe(RACE);
    expect(tx.data.slice(0, 10)).toBe('0xbab3ec92');
    expect(decodeFunctionData({ abi: ENTER, data: tx.data }).args).toEqual(['JEBI Pony', 2]);
  });
  it('counts the name in UTF-8 bytes like the contract and says so (a Korean character is 3)', () => {
    const f = blockUserParams(b)[0];
    expect(f).toMatchObject({ name: 'name', label: 'Horse name (up to 20 bytes)', minLength: 1, maxLength: 20, maxBytes: 20 });
    const build = (name: string) => buildBlockTx(b, ctx({ creatorParams: { coat: '1' }, userParams: { name } }));
    expect(utf8Length('파발마의질주')).toBe(18);
    expect(() => build('파발마의질주')).not.toThrow(); // 6 characters, 18 bytes
    expect(() => build('a'.repeat(20))).not.toThrow();
    expect(() => build('파발마의질주다')).toThrow(BlockError); // 7 characters, 21 bytes
    expect(() => build('파발마의질주다')).toThrow('Horse name: this is 21 bytes. Use up to 20 bytes: a Latin letter, number or space is 1 byte, a Korean character 3.');
    expect(() => build('a'.repeat(21))).toThrow(/21 bytes/);
    expect(() => build('   ')).toThrow(/missing name/);
    const rule = { label: f.label, minLength: f.minLength, maxLength: f.maxLength, maxBytes: f.maxBytes };
    expect(textRuleHint(rule)).toBe('Use up to 20 bytes: a Latin letter, number or space is 1 byte, a Korean character 3.');
    expect(textRuleError(rule, '파발마의질주')).toBeNull();
    expect(textRuleServerError(rule, '파발마의질주다')).toMatch(/^Horse name: this is 21 bytes/);
  });
  it('maxBytes is only for string params and must be a positive integer', () => {
    const bad = structuredClone(b) as BlockDef;
    (bad.args[0] as { maxBytes?: number }).maxBytes = 0;
    expect(() => validateBlockDef(bad)).toThrow(/maxBytes/);
    const bad2 = structuredClone(get('pabal.agent.buy-ibn')) as BlockDef;
    (bad2.args[1] as { maxBytes?: number }).maxBytes = 5;
    expect(() => validateBlockDef(bad2)).toThrow(/maxBytes/);
  });
});

describe('pabalPrecheck', () => {
  const reader = (values: Record<string, unknown>, fail = false): PrecheckClient => ({
    readContract: async ({ functionName }) => {
      if (fail) throw new Error('rpc down');
      if (!(functionName in values)) throw new Error(`unexpected ${functionName}`);
      return values[functionName];
    },
  });
  const curve = (status: number, token: string = PABAL_AGENTS[0].token) => [token, 0n, 0n, 0n, CREATOR, 5000, status, 0n, 0n, CREATOR];
  const input = (id: string) => ({ block: { id }, target: MARKET, account: ACCOUNT, now: 1_000_000 });

  it('runs for the buys, the claim and enter only (not spur: a batch builds it before the horse exists)', () => {
    expect(['pabal.pusd.claim', 'pabal.agent.buy-ibn', 'pabal.agent.buy-hblmp', 'pabalrace.horse.enter'].every((id) => hasPabalPrecheck({ id }))).toBe(true);
    expect(hasPabalPrecheck({ id: 'pabalrace.horse.spur' })).toBe(false);
    expect(hasPabalPrecheck({ id: 'sae.launchpad.buy' })).toBe(false);
  });
  it('a buy needs the agent\'s curve trading (status 0)', async () => {
    expect(await pabalPrecheck(reader({ curves: curve(0) }), input('pabal.agent.buy-ibn'))).toBeNull();
    for (const s of [1, 2, 3, 4]) expect(await pabalPrecheck(reader({ curves: curve(s) }), input('pabal.agent.buy-ibn'))).toBe(PABAL_MESSAGES.curveLeft);
    expect(await pabalPrecheck(reader({ curves: curve(0, '0x0000000000000000000000000000000000000000') }), input('pabal.agent.buy-ibn'))).toBe(PABAL_MESSAGES.curveMissing);
    expect(await pabalPrecheck(reader({}, true), input('pabal.agent.buy-ibn'))).toBeNull(); // fail-open
  });
  it('the claim: paused faucet, then the 24-hour cooldown', async () => {
    expect(await pabalPrecheck(reader({ faucetPaused: false, nextClaimAt: 0n }), input('pabal.pusd.claim'))).toBeNull();
    expect(await pabalPrecheck(reader({ faucetPaused: false, nextClaimAt: 1_000_000n }), input('pabal.pusd.claim'))).toBeNull();
    expect(await pabalPrecheck(reader({ faucetPaused: true, nextClaimAt: 0n }), input('pabal.pusd.claim'))).toBe(PABAL_MESSAGES.faucetPaused);
    expect(await pabalPrecheck(reader({ faucetPaused: false, nextClaimAt: 1_000_000n + 3n * 3600n + 300n }), input('pabal.pusd.claim')))
      .toBe('This wallet claimed PUSD in the last 24 hours. It can claim again in about 3 h 5 min.');
    expect(pusdCooldownMessage(30)).toMatch(/about 1 min\.$/);
  });
  it('enter: one horse per wallet', async () => {
    expect(await pabalPrecheck(reader({ horseOf: [false, '', 0, 0n, 0n, 0n, 0n, 0n] }), input('pabalrace.horse.enter'))).toBeNull();
    expect(await pabalPrecheck(reader({ horseOf: [true, 'x', 0, 1n, 0n, 0n, 0n, 0n] }), input('pabalrace.horse.enter'))).toBe(PABAL_MESSAGES.horseExists);
  });
});
