/**
 * GIWA's RPC returns a preconfirmed (Flashblocks) receipt before its block is sealed. Its
 * blockHash is provisional and its status can still change, so the server must not act on it: a
 * claim is "not yet" (409, which the site and the extension retry; a 502 here lost MOI for a real
 * run, 2026-12-01) and a relayer transaction stays pending. Runs a real viem client over a fake
 * transport, so viem's own errors are what is tested.
 */
import { describe, it, expect, vi } from 'vitest';
import { createPublicClient, custom, numberToHex, type Hex } from 'viem';
import { giwaSepolia } from '@jebi/core';
import { verifyBatchExecution, verifyExecution, PointsError, type ReceiptClient } from '../src/lib/points';
import { lookupReceipt } from '../src/lib/sealed-receipt';

/** The node: what each RPC method answers now (an Error is thrown). */
const node = vi.hoisted(() => ({ receipt: null as unknown, blocks: {} as Record<string, unknown>, calls: [] as { method: string; params: unknown }[] }));
const client = createPublicClient({
  chain: giwaSepolia,
  transport: custom({
    request: async ({ method, params }: { method: string; params: unknown[] }) => {
      node.calls.push({ method, params });
      const answer = method === 'eth_getTransactionReceipt' ? node.receipt
        : method === 'eth_getBlockByHash' ? node.blocks[params[0] as string] ?? null
          : method === 'eth_getTransactionByHash' ? tx : new Error(`unexpected ${method}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  }, { retryCount: 0 }),
});
vi.mock('../src/lib/server-config', () => ({ CONFIG: { relayerTx: {} }, get giwaClient() { return client; } }));
vi.mock('../src/lib/db', () => ({ prisma: {} }));
vi.mock('../src/lib/relayer', () => ({ relayerAccount: undefined }));
const { relayerChain } = await import('../src/lib/relayer-runtime');

const TX = `0x${'ab'.repeat(32)}` as Hex;
const PROVISIONAL = `0x${'01'.repeat(32)}` as Hex;
const SEALED = `0x${'02'.repeat(32)}` as Hex;
const WETH = '0x4200000000000000000000000000000000000006';
const RUNNER = '0x2222222222222222222222222222222222222222';
const createdAt = new Date('2026-11-29T00:00:00Z');
const blink = {
  shortId: 'wrap0001', template: 'chain', creator: '0x1111111111111111111111111111111111111111', title: 't', description: 'd',
  icon: 'https://j.test/i.png', params: JSON.stringify({ stages: [{ blockId: 'giwa.weth.wrap', params: {} }] }), createdAt,
};
const tx = { hash: TX, type: '0x2', from: RUNNER, to: WETH, input: '0xd0e30db0', value: '0x1', nonce: '0x0', gas: '0x1', blockNumber: '0x1', blockHash: SEALED, transactionIndex: '0x0', chainId: '0x164ce' };
const receipt = (blockHash: Hex | null, status: 'success' | 'reverted' = 'success', to = WETH) =>
  ({ status: status === 'success' ? '0x1' : '0x0', from: RUNNER, to, blockHash, blockNumber: '0x1', transactionHash: TX, transactionIndex: '0x0', type: '0x2', logs: [] });
const block = { hash: SEALED, number: '0x1', timestamp: numberToHex(createdAt.getTime() / 1000 + 60), transactions: [] };
const set = (r: unknown, blocks: Record<string, unknown> = { [SEALED]: block }) => Object.assign(node, { receipt: r, blocks, calls: [] });

const claim = () => verifyExecution({ blink, txHash: TX, clientFor: () => client as unknown as ReceiptClient });
const batchClaim = () => verifyBatchExecution({ blink, txHash: TX, stages: [0], clientFor: () => client as unknown as ReceiptClient });
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => { expect(e).toBeInstanceOf(PointsError); return (e as PointsError).status; });

describe('a claim counts only a sealed receipt', () => {
  it('preconfirmed: 409 "retry shortly", even when a block at that height is sealed', async () => {
    set(receipt(PROVISIONAL));
    await expect(claim()).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/retry shortly/) });
    set(receipt(PROVISIONAL, 'success', RUNNER));
    expect(await status(batchClaim())).toBe(409);
  });
  it('sealed: credited, with the time of that block', async () => {
    set(receipt(SEALED));
    const v = await claim();
    expect(v.credits).toHaveLength(2);
    expect(v.minedAt).toEqual(new Date(createdAt.getTime() + 60_000));
    expect(node.calls.filter((c) => c.method.startsWith('eth_getBlock'))).toEqual([{ method: 'eth_getBlockByHash', params: [SEALED, false] }]);
  });
  it('no receipt: 409; a failed receipt or block request: 502', async () => {
    set(null);
    expect(await status(claim())).toBe(409);
    set(new Error('socket hang up'));
    expect(await status(claim())).toBe(502);
    set(receipt(SEALED), { [SEALED]: new Error('socket hang up') });
    expect(await status(claim())).toBe(502);
    expect(await status(batchClaim())).toBe(502);
  });
  it('preconfirmed success that seals as reverted is never credited; the reverse is not refused early', async () => {
    set(receipt(PROVISIONAL, 'success'));
    expect(await status(claim())).toBe(409);
    set(receipt(SEALED, 'reverted'));
    await expect(claim()).rejects.toMatchObject({ status: 400, message: 'transaction reverted' });
    set(receipt(PROVISIONAL, 'reverted'));
    expect(await status(claim())).toBe(409);
    set(receipt(SEALED, 'success'));
    expect(await status(claim())).toBe(200);
  });
  it('a receipt without a block hash is not sealed (viem would read the latest block)', async () => {
    set(receipt(null));
    expect(await lookupReceipt(client, TX)).toEqual({ state: 'preconfirmed' });
    expect(node.calls.map((c) => c.method)).toEqual(['eth_getTransactionReceipt']);
  });
});

describe('the relayer reads the same rule', () => {
  it('preconfirmed, sealed, missing, failed request', async () => {
    set(receipt(PROVISIONAL));
    expect(await relayerChain.receipt(TX)).toBe('preconfirmed');
    set(receipt(SEALED, 'reverted'));
    expect(await relayerChain.receipt(TX)).toBe('reverted');
    set(null);
    expect(await relayerChain.receipt(TX)).toBeNull();
    set(receipt(SEALED), { [SEALED]: new Error('socket hang up') });
    await expect(relayerChain.receipt(TX)).rejects.toThrow();
  });
});
