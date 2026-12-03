import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, keccak256, toBytes, type Hex } from 'viem';
import {
  AMMORA_CURVES, JEBI_DEPLOYMENTS, JEBI_NFT_ADDRESS, JEBI_ROUTER_ABI, KNOWN_TOKEN_SYMBOLS, PARTNER_ADDRESSES, SEED_BLOCKS, blockRegistry, cardIdOf,
} from '@jebi/core';
import {
  DAY_MS, aggregate, blockIndex, blockOfLedgerRun, blockOfRun, cardIdOfShortId, creatorEarnings, decodeRouterLog, seedAssetMeta, trendOf,
  type LedgerRun, type RawLog, type RouterRun, type StatsCard,
} from '../src/lib/stats';
import { REORG_WINDOW, ROUTER_DEPLOY_BLOCK, getLogsChunked, scanRouter, scanStart } from '../src/lib/stats-source';

const USER = '0x1111111111111111111111111111111111111111';
const CREATOR = '0x2222222222222222222222222222222222222222';
const RECIPIENT = '0x3333333333333333333333333333333333333333';
const ZERO = '0x0000000000000000000000000000000000000000';
const TX = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);

const ev = (name: string) => JEBI_ROUTER_ABI.find((x) => x.type === 'event' && x.name === name)!;

function paidLog(opts: { tx: number; block?: number; shortId: string; forwarded: bigint; fee: bigint; cut: bigint; creator?: string; ts?: number }): RawLog {
  return {
    topics: encodeEventTopics({ abi: [ev('Paid')], eventName: 'Paid', args: { sender: USER, recipient: RECIPIENT, creator: (opts.creator ?? CREATOR) as Hex } }) as Hex[],
    data: encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }], [cardIdOf(opts.shortId), opts.forwarded, opts.fee, opts.cut]),
    transactionHash: TX(opts.tx), logIndex: 0, blockNumber: BigInt(opts.block ?? 100), blockTimestamp: opts.ts === undefined ? undefined : BigInt(opts.ts),
  };
}

function routedLog(opts: { tx: number; target: string; selector: Hex; shortId: string; block?: number; ts?: number }): RawLog {
  return {
    topics: encodeEventTopics({ abi: [ev('CallRouted')], eventName: 'CallRouted', args: { sender: USER, target: opts.target as Hex, creator: CREATOR } }) as Hex[],
    data: encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes4' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
      [cardIdOf(opts.shortId), opts.selector, 0n, 0n, 0n],
    ),
    transactionHash: TX(opts.tx), logIndex: 1, blockNumber: BigInt(opts.block ?? 100), blockTimestamp: BigInt(opts.ts ?? NOW / 1000),
  };
}

function tokenLog(opts: { tx: number; target: string; selector: Hex; token: string; spent: bigint; fee: bigint; cut: bigint; ethSpent?: bigint; ethFee?: bigint; shortId: string }): RawLog {
  return {
    topics: encodeEventTopics({ abi: [ev('TokenCallRouted')], eventName: 'TokenCallRouted', args: { sender: USER, target: opts.target as Hex, creator: CREATOR } }) as Hex[],
    data: encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes4' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
      [cardIdOf(opts.shortId), opts.selector, opts.token as Hex, opts.spent, opts.fee, opts.cut, opts.ethSpent ?? 0n, opts.ethFee ?? 0n],
    ),
    transactionHash: TX(opts.tx), logIndex: 2, blockNumber: 100n, blockTimestamp: BigInt(NOW / 1000),
  };
}

const card = (shortId: string, blockIds: string[], creator = CREATOR, title = shortId): StatsCard => ({
  shortId, title, creator, createdAt: NOW - DAY_MS * 20, cardId: cardIdOfShortId(shortId),
  stages: blockIds.map((id) => ({ blockId: id, chainId: blockRegistry.get(id)!.chainId })),
});

const meta = seedAssetMeta(SEED_BLOCKS, KNOWN_TOKEN_SYMBOLS);
const assetMeta = (a: string) => meta.get(a) ?? { symbol: 'tokens', decimals: 0 };
const idx = blockIndex(SEED_BLOCKS);
const decode = (l: RawLog) => decodeRouterLog(l)!;

describe('router log decoding', () => {
  it('decodes Paid, CallRouted and TokenCallRouted with lowercase addresses and the card id', () => {
    const p = decode(paidLog({ tx: 1, shortId: 'tipcard1', forwarded: 10n ** 15n, fee: 10n ** 13n, cut: 7n * 10n ** 12n, ts: NOW / 1000 }));
    expect(p).toMatchObject({ kind: 'pay', sender: USER, target: RECIPIENT, creator: CREATOR, asset: 'eth', spent: 10n ** 15n, fee: 10n ** 13n, creatorCut: 7n * 10n ** 12n, selector: null, at: NOW });
    expect(p.cardId).toBe(cardIdOf('tipcard1'));
    const r = decode(routedLog({ tx: 2, target: JEBI_NFT_ADDRESS, selector: '0x6a627842', shortId: 'mintcard' }));
    expect(r).toMatchObject({ kind: 'route', target: JEBI_NFT_ADDRESS.toLowerCase(), selector: '0x6a627842', spent: 0n });
    const t = decode(tokenLog({ tx: 3, target: PARTNER_ADDRESSES.saeLaunchpad, selector: '0xa59ac6dd', token: PARTNER_ADDRESSES.saeTestEth, spent: 100n, fee: 1n, cut: 0n, shortId: 'sae' }));
    expect(t).toMatchObject({ kind: 'token', asset: PARTNER_ADDRESSES.saeTestEth.toLowerCase(), spent: 100n, fee: 1n });
  });

  it('a creator of address(0) is no creator; other router events are ignored', () => {
    expect(decode(paidLog({ tx: 1, shortId: 'x', forwarded: 1n, fee: 0n, cut: 0n, creator: ZERO, ts: 1 })).creator).toBe('');
    const withdrawn: RawLog = {
      topics: [keccak256(toBytes('Withdrawn(address,uint256)')), `0x${USER.slice(2).padStart(64, '0')}`],
      data: '0x', transactionHash: TX(9), logIndex: 0, blockNumber: 1n, blockTimestamp: 1n,
    };
    expect(decodeRouterLog(withdrawn)).toBeNull();
  });

  it('uses the block timestamp callback when the log has none', () => {
    const l = paidLog({ tx: 1, shortId: 'x', forwarded: 1n, fee: 0n, cut: 0n, block: 42 });
    expect(decodeRouterLog(l)).toBeNull();
    expect(decodeRouterLog(l, (n) => (n === 42 ? 5000 : undefined))!.at).toBe(5000);
  });
});

describe('block ↔ router event mapping', () => {
  it('pay is the ETH-send block; route/routeToken map by (target, selector)', () => {
    expect(blockOfRun({ kind: 'pay', target: RECIPIENT, selector: null }, idx)).toBe('jebi.eth.transfer');
    expect(blockOfRun({ kind: 'route', target: JEBI_NFT_ADDRESS.toLowerCase(), selector: '0x6a627842' }, idx)).toBe('jebi.nft.mint');
    expect(blockOfRun({ kind: 'token', target: AMMORA_CURVES[0].value.toLowerCase(), selector: '0x7c3cefb4' }, idx)).toBe('ammora.curve.buy');
    expect(blockOfRun({ kind: 'token', target: PARTNER_ADDRESSES.saeLaunchpad.toLowerCase(), selector: '0xa59ac6dd' }, idx)).toBe('sae.launchpad.buy');
    expect(blockOfRun({ kind: 'token', target: PARTNER_ADDRESSES.giwaterEarnUsd.toLowerCase(), selector: '0x6e553f65' }, idx)).toBe('giwater.earn.deposit');
    expect(blockOfRun({ kind: 'token', target: PARTNER_ADDRESSES.giwaterSentUsd.toLowerCase(), selector: '0x6e553f65' }, idx)).toBe('giwater.sentusd.deposit');
    expect(blockOfRun({ kind: 'token', target: PARTNER_ADDRESSES.giwaterYzSyrup.toLowerCase(), selector: '0x6e553f65' }, idx)).toBe('giwater.yzsyrup.deposit');
    expect(blockOfRun({ kind: 'route', target: RECIPIENT, selector: '0x12345678' }, idx)).toBeNull();
  });

  it('exactly the router-capable blocks are measured with amounts', () => {
    expect([...idx.routed].sort()).toEqual(['ammora.curve.buy', 'ammora.swap.buy', 'ammora.tamm.buy', 'giwater.earn.deposit', 'giwater.sentusd.deposit', 'giwater.swap.eth-buy', 'giwater.yzsyrup.deposit', 'jebi.eth.transfer', 'jebi.nft.mint', 'pabal.agent.buy-hblmp', 'pabal.agent.buy-ibn', 'sae.launchpad.buy']);
  });

  it('ledger rows: the recorded stage, else the only stage, else the only unrouted stage on that chain', () => {
    const c = card('chain3', ['giwa.bridge.deposit-eth', 'giwa.weth.wrap', 'ammora.curve.buy']);
    const row = (stage: number | null, chainId = 91342): LedgerRun => ({ txHash: TX(1), shortId: 'chain3', executor: USER, chainId, at: NOW, stage });
    expect(blockOfLedgerRun(row(1), c, idx)).toBe('giwa.weth.wrap');
    expect(blockOfLedgerRun(row(null, 11155111), c, idx)).toBe('giwa.bridge.deposit-eth');
    expect(blockOfLedgerRun(row(null), c, idx)).toBe('giwa.weth.wrap');
    expect(blockOfLedgerRun(row(null), card('one', ['giwa.dojang.verify']), idx)).toBe('giwa.dojang.verify');
    expect(blockOfLedgerRun(row(null), undefined, idx)).toBeNull();
  });
});

describe('aggregation', () => {
  const cards = [card('tip1', ['jebi.eth.transfer']), card('tip2', ['jebi.eth.transfer'], USER), card('verify', ['giwa.dojang.verify']), card('sae2', ['sae.teth.claim', 'sae.launchpad.buy'])];
  const runs: RouterRun[] = [
    decode(paidLog({ tx: 1, shortId: 'tip1', forwarded: 1000n, fee: 10n, cut: 7n, ts: NOW / 1000 - 3600 })),
    decode(paidLog({ tx: 2, shortId: 'tip1', forwarded: 2000n, fee: 20n, cut: 14n, ts: NOW / 1000 - 3 * 86400 })),
    decode(paidLog({ tx: 3, shortId: 'nocard', forwarded: 500n, fee: 5n, cut: 3n, ts: NOW / 1000 - 10 * 86400 })),
    decode(tokenLog({ tx: 4, target: PARTNER_ADDRESSES.saeLaunchpad, selector: '0xa59ac6dd', token: PARTNER_ADDRESSES.saeTestEth, spent: 10n ** 18n, fee: 10n ** 16n, cut: 7n * 10n ** 15n, ethSpent: 100n, ethFee: 10n, shortId: 'sae2' })),
  ];
  const ledger: LedgerRun[] = [
    { txHash: TX(1), shortId: 'tip1', executor: USER, chainId: 91342, at: NOW - 3600_000, stage: 0 }, // also a router event: not twice
    { txHash: TX(50), shortId: 'verify', executor: RECIPIENT, chainId: 91342, at: NOW - 60_000, stage: 0 },
    { txHash: TX(51), shortId: 'sae2', executor: USER, chainId: 91342, at: NOW - 8 * DAY_MS, stage: 0 },
  ];
  const a = aggregate({ blocks: SEED_BLOCKS, routerRuns: runs, ledgerRuns: ledger, cards, now: NOW, assetMeta, creatorShareBps: 7000, routerChainId: 91342 });
  const b = (id: string) => a.blocks.find((x) => x.id === id)!;

  it('counts each run once, from the router event when there is one', () => {
    expect(a.totals).toMatchObject({ cardsPublished: 4, creators: 2, verifiedRuns: 3, routerRuns: 4, runs: 6, wallets: 2, blocks: SEED_BLOCKS.length, blocksWithRuns: 4 });
    expect(b('jebi.eth.transfer').runs).toEqual({ total: 3, last24h: 1, last7d: 2, router: 3, ledger: 0 });
    expect(b('giwa.dojang.verify')).toMatchObject({ measured: 'ledger', runs: { total: 1, last24h: 1, router: 0, ledger: 1 }, amounts: [] });
    expect(b('sae.teth.claim').runs.total).toBe(1);
    expect(b('giwater.earn.deposit')).toMatchObject({ measured: 'router', runs: { total: 0 }, lastRun: null, cards: { count: 0, top: [] } });
  });

  it('sums amounts, commission and creator share per asset, the ETH leg of a token route included', () => {
    expect(b('jebi.eth.transfer').amounts).toEqual([{ asset: 'eth', symbol: 'ETH', decimals: 18, spent: '3500', commission: '35', creatorShare: '24' }]);
    expect(b('sae.launchpad.buy').amounts).toEqual([
      { asset: 'eth', symbol: 'ETH', decimals: 18, spent: '100', commission: '10', creatorShare: '7' },
      { asset: PARTNER_ADDRESSES.saeTestEth.toLowerCase(), symbol: 'tETH', decimals: 18, spent: String(10n ** 18n), commission: String(10n ** 16n), creatorShare: String(7n * 10n ** 15n) },
    ]);
    expect(a.amounts.find((x) => x.asset === 'eth')).toMatchObject({ spent: '3600', commission: '45', creatorShare: '31' });
  });

  it('cards using a block, top cards by runs, the last run and recent runs', () => {
    const t = b('jebi.eth.transfer');
    expect(t.cards).toEqual({ count: 2, top: [{ shortId: 'tip1', title: 'tip1', runs: 2 }] });
    expect(t.lastRun).toMatchObject({ txHash: TX(1), chainId: 91342 });
    const recent = a.recent.get('jebi.eth.transfer')!;
    expect(recent.map((r) => r.shortId)).toEqual(['tip1', 'tip1', null]);
    expect(recent[0]).toMatchObject({ source: 'router', amount: { symbol: 'ETH', spent: '1000', commission: '10' } });
    expect(a.allCards.get('jebi.eth.transfer')!.map((c) => [c.shortId, c.runs])).toEqual([['tip1', 2], ['tip2', 0]]);
  });

  it('trend: 14 UTC days ending today, oldest first', () => {
    const tr = b('jebi.eth.transfer').trend;
    expect(tr.start).toBe('2026-11-16');
    expect(tr.counts).toHaveLength(14);
    expect(tr.counts[13]).toBe(1);
    expect(tr.counts[10]).toBe(1);
    expect(tr.counts[3]).toBe(1);
    expect(trendOf([NOW + DAY_MS, NOW - 30 * DAY_MS], NOW).counts.every((n) => n === 0)).toBe(true);
  });

  it('creator earnings: lifetime share per asset and per card, only for that creator', () => {
    const e = creatorEarnings(CREATOR, runs, cards, assetMeta, 7000);
    expect(e.runs).toBe(4);
    expect(e.earned).toEqual([
      { asset: 'eth', symbol: 'ETH', decimals: 18, amount: '31' },
      { asset: PARTNER_ADDRESSES.saeTestEth.toLowerCase(), symbol: 'tETH', decimals: 18, amount: String(7n * 10n ** 15n) },
    ]);
    expect(e.cards[0]).toMatchObject({ shortId: 'tip1', runs: 2, earned: [{ asset: 'eth', amount: '21' }] });
    expect(e.cards.find((c) => c.shortId === null)).toMatchObject({ runs: 1, earned: [{ amount: '3' }] });
    expect(creatorEarnings(RECIPIENT, runs, cards, assetMeta, 7000)).toMatchObject({ runs: 0, earned: [], cards: [] });
  });

  it('seed token metadata carries the right decimals', () => {
    expect(meta.get(PARTNER_ADDRESSES.giwaterMockUsdc.toLowerCase())).toEqual({ symbol: 'USDC', decimals: 6 });
    expect(meta.get(PARTNER_ADDRESSES.weth.toLowerCase())).toEqual({ symbol: 'WETH', decimals: 18 });
  });
});

describe('scanning the router', () => {
  it('starts at the deployment block from the manifest', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../../contracts/deployments/giwa-sepolia.json', import.meta.url), 'utf8'));
    expect(manifest.contracts.JebiRouter.address).toBe(JEBI_DEPLOYMENTS.router);
    expect(manifest.contracts.JebiRouter.block).toBe(ROUTER_DEPLOY_BLOCK);
    expect(scanStart(JEBI_DEPLOYMENTS.router.toLowerCase(), {})).toBe(ROUTER_DEPLOY_BLOCK);
    expect(scanStart('0x9999999999999999999999999999999999999999', {})).toBeNull();
    expect(scanStart('0x9999999999999999999999999999999999999999', { JEBI_STATS_FROM_BLOCK: '1200' })).toBe(1200);
    expect(scanStart(undefined)).toBeNull();
  });

  function fakeClient(logs: RawLog[], opts: { head: number; failAbove?: number }) {
    const calls: Array<[number, number]> = [];
    return {
      calls,
      getBlockNumber: async () => BigInt(opts.head),
      getBlock: async () => ({ timestamp: 1n }),
      getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
        const a = Number(fromBlock), z = Number(toBlock);
        calls.push([a, z]);
        if (opts.failAbove && z - a + 1 > opts.failAbove) throw new Error('range too large');
        return logs.filter((l) => Number(l.blockNumber) >= a && Number(l.blockNumber) <= z);
      },
    };
  }

  it('chunks the range and halves a chunk the RPC refuses', async () => {
    const c = fakeClient([], { head: 0, failAbove: 2500 });
    await getLogsChunked(c as never, JEBI_DEPLOYMENTS.router, 0, 9999, 10_000);
    expect(c.calls[0]).toEqual([0, 9999]);
    expect(c.calls.filter(([a, z]) => z - a + 1 <= 2500).reduce((n, [a, z]) => n + z - a + 1, 0)).toBe(10_000);
  });

  it('is incremental: the next scan starts a reorg window below the last head and drops nothing twice', async () => {
    const logs = [paidLog({ tx: 1, block: 1000, shortId: 'a', forwarded: 1n, fee: 0n, cut: 0n, ts: 10 }), paidLog({ tx: 2, block: 1990, shortId: 'a', forwarded: 1n, fee: 0n, cut: 0n, ts: 11 })];
    const c1 = fakeClient(logs, { head: 2000 });
    const s1 = await scanRouter(c1 as never, JEBI_DEPLOYMENTS.router, 900, { runs: [], scannedTo: null, at: null }, 1);
    expect(s1.runs).toHaveLength(2);
    expect(s1.scannedTo).toBe(2000);
    const later = [...logs, paidLog({ tx: 3, block: 2050, shortId: 'a', forwarded: 1n, fee: 0n, cut: 0n, ts: 12 })];
    const c2 = fakeClient(later, { head: 2100 });
    const s2 = await scanRouter(c2 as never, JEBI_DEPLOYMENTS.router, 900, s1, 2);
    expect(c2.calls[0][0]).toBe(2000 - REORG_WINDOW + 1);
    expect(s2.runs.map((r) => r.txHash)).toEqual([TX(1), TX(2), TX(3)]);
  });
});
