/** The signed won price (lib/krw-rate.ts) and the dKRW buy it goes into. */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeAbiParameters, decodeFunctionData, verifyTypedData, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { DEMO_KRW_ABI, NO_KRW_RATE, krwRateTypedData } from '@jebi/core';
import { PRESETS } from '@jebi/ui';
import { parseFeaturedCards } from '../../../contracts/scripts/lib/featured-cards';

const KEY = `0x${'11'.repeat(32)}` as Hex;
vi.mock('../src/lib/server-config', async (orig) => {
  const m = await orig<typeof import('../src/lib/server-config')>();
  m.CONFIG.kproof = { signerKey: `0x${'11'.repeat(32)}`, relayUrl: 'https://relay.test' };
  return m;
});
const { clearKrwRateCache, signedKrwRate } = await import('../src/lib/krw-rate');
const { ratePost, toPostResponse } = await import('../src/lib/call-logic');

let eth: unknown = '2950.5', usdt: unknown = 1480, krwEth: unknown = 4_370_000, calls = 0;
vi.stubGlobal('fetch', async (url: string) => {
  calls++;
  if (String(url).startsWith('https://data-api.binance.vision/')) return new Response(JSON.stringify({ symbol: 'ETHUSDT', price: eth }));
  if (String(url).startsWith('https://api.upbit.com/')) return new Response(JSON.stringify([{ market: 'KRW-USDT', trade_price: usdt }, { market: 'KRW-ETH', trade_price: krwEth }]));
  throw new Error(`unexpected ${url}`);
});
beforeEach(() => { clearKrwRateCache(); eth = '2950.5'; usdt = 1480; krwEth = 4_370_000; calls = 0; });

const ALICE = '0x18c9bC617aE03be5D877e49598c1485AE28EaC18';
const card = (stages: string[]) => ({
  shortId: 'abc', template: 'chain', creator: '0x664bB672e306DC304ADAE5F0d0663844fEB74984', title: 't', description: 'd', icon: '',
  params: JSON.stringify({ stages: stages.map((blockId) => ({ blockId, params: {} })) }),
});

describe('signedKrwRate', () => {
  it('multiplies ETH/USDT by Upbit KRW/USDT and signs it for ten minutes', async () => {
    const now = Date.now();
    const r = (await signedKrwRate(now))!;
    expect(r).toMatchObject({ krwPerEth: 4_366_740n, ethUsdt: 2950.5, krwUsdt: 1480 });
    const [krwPerEth, deadline, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'bytes' }], r.encoded);
    expect([krwPerEth, Number(deadline)]).toEqual([4_366_740n, Math.floor(now / 1000) + 600]);
    expect(await verifyTypedData({ address: privateKeyToAccount(KEY).address, signature, ...krwRateTypedData({ krwPerEth, deadline }) })).toBe(true);
    await signedKrwRate(now + 1000);
    expect(calls).toBe(2); // the second price came from the cache
  });
  it('signs nothing when a price is missing or the sources disagree', async () => {
    for (const set of [() => { eth = undefined; }, () => { usdt = 0; }, () => { krwEth = 'x'; }, () => { krwEth = 4_800_000; }]) {
      eth = '2950.5'; usdt = 1480; krwEth = 4_370_000;
      set();
      expect(await signedKrwRate()).toBeNull();
    }
  });
});

describe('a dKRW buy', () => {
  const opts = { baseUrl: 'https://jebi.app', stampSchemaUid: `0x${'0'.repeat(64)}` as Hex, now: 0n };
  it('reads a price for its own stage only, and says what the runner receives', async () => {
    const chain = card(['giwa.bridge.deposit-eth', 'jebi.dkrw.buy']);
    expect(await ratePost(chain, { stage: '0', amount: '1' }, signedKrwRate)).toBeUndefined();
    expect(calls).toBe(0);
    const query = { stage: '1', amount: '0.06' };
    const krwRate = await ratePost(chain, query, signedKrwRate);
    const res = toPostResponse(chain, query, ALICE, { ...opts, krwRate });
    expect(decodeFunctionData({ abi: DEMO_KRW_ABI, data: res.transaction.data }).args).toEqual([ALICE, chain.creator, krwRate!.encoded]);
    expect(res.review!.summary).toContain('262,004.4 dKRW를 받습니다. 1 ETH = 4,366,740원');
    expect(res.review!.receive).toMatchObject([{ symbol: 'dKRW', minimum: (4_366_740n * 6n * 10n ** 16n).toString() }]);
  });
  it('is refused without a price', () => {
    expect(() => toPostResponse(card(['jebi.dkrw.buy']), { amount: '0.06' }, ALICE, opts)).toThrow(NO_KRW_RATE);
  });
});

it('the demo cards fit what the API accepts', () => {
  const cards = parseFeaturedCards(JSON.parse(readFileSync(new URL('../../../contracts/demo-cards.json', import.meta.url), 'utf8')));
  expect(cards).toHaveLength(5);
  for (const c of cards) expect(PRESETS).toContain(c.picture);
});
