import { describe, it, expect, vi } from 'vitest';

import { JEBI_NFT_ADDRESS, MOI_POINTS, cardIdOf, buildMintTx } from '@jebi/core';
import { verifyExecution, verifyBatchExecution, NotABatchError, executionCredits, cardCreateCredit, PointsError, type ReceiptClient } from '../src/lib/points';
import { routerLog } from './regression/fixtures';

const CREATOR = '0x1111111111111111111111111111111111111111';
const EXEC = '0x2222222222222222222222222222222222222222';
const ROUTER = { address: '0x9999999999999999999999999999999999999999' as const, feeBps: 100 };
const TX = ('0x' + 'ab'.repeat(32)) as `0x${string}`;
const base = { shortId: 'ab12cd34', creator: CREATOR, title: 'T', description: 'D', icon: 'i' };
const card = { ...base, template: 'chain', params: JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }] }) };

function mockClient(receipt: unknown, tx?: unknown): ReceiptClient {
  return {
    getTransactionReceipt: vi.fn(async () => {
      if (receipt instanceof Error) throw receipt;
      return ({ blockHash: `0x${'b1'.repeat(32)}`, ...(receipt as object) }) as Awaited<ReturnType<ReceiptClient['getTransactionReceipt']>>;
    }),
    getTransaction: vi.fn(async () => tx as Awaited<ReturnType<ReceiptClient['getTransaction']>>),
    getBlock: vi.fn(async () => ({ timestamp: 0n })),
  };
}
const run = (client: ReceiptClient, over: Record<string, unknown> = {}) =>
  verifyExecution({ blink: card, txHash: TX, clientFor: () => client, ...over });
async function expectError(p: Promise<unknown>, status: number, msg: string) {
  try {
    await p;
    expect.unreachable();
  } catch (e) {
    expect(e).toBeInstanceOf(PointsError);
    expect((e as PointsError).status).toBe(status);
    expect((e as Error).message).toContain(msg);
  }
}

describe('point credits', () => {
  it('uses the constants module', () => {
    expect(MOI_POINTS).toEqual({ execute: 10, creatorExecute: 5, cardCreate: 20 });
    expect(executionCredits(EXEC, CREATOR)).toEqual([
      { account: EXEC, reason: 'execute', points: 10 },
      { account: CREATOR, reason: 'creator_execute', points: 5 },
    ]);
    expect(executionCredits(CREATOR.toUpperCase().replace('0X', '0x'), CREATOR)).toEqual([{ account: CREATOR, reason: 'execute', points: 10 }]);
    expect(cardCreateCredit('0xABCDEF0000000000000000000000000000000000')).toEqual({
      account: '0xabcdef0000000000000000000000000000000000', reason: 'card_create', points: 20,
    });
  });
});

describe('verifyExecution', () => {
  const mintTx = (to: string) => ({ input: buildMintTx({ nftContract: JEBI_NFT_ADDRESS, account: to }).data, to: JEBI_NFT_ADDRESS, from: EXEC });
  it('direct call to the block target with the card’s own calldata credits executor and creator', async () => {
    const res = await run(mockClient({ status: 'success', from: EXEC, to: JEBI_NFT_ADDRESS }, mintTx(EXEC)));
    expect(res).toEqual({
      txHash: TX, executor: EXEC, stage: 0, chainId: 91342, routed: false, free: true,
      credits: executionCredits(EXEC, CREATOR),
    });
    await expectError(run(mockClient({ status: 'success', from: EXEC, to: JEBI_NFT_ADDRESS }, mintTx(CREATOR))), 400, 'does not match the card');
  });
  it('pending receipt → 409 so the client retries', async () => {
    const e = Object.assign(new Error('Transaction receipt with hash "0x…" could not be found.'), { name: 'TransactionReceiptNotFoundError' });
    await expectError(run(mockClient(e)), 409, 'retry');
  });
  it('RPC failure → 502', async () => {
    await expectError(run(mockClient(new Error('fetch failed'))), 502, 'rpc error');
  });
  it('reverted → 400', async () => {
    await expectError(run(mockClient({ status: 'reverted', from: EXEC, to: JEBI_NFT_ADDRESS })), 400, 'reverted');
  });
  it('wrong target → 400', async () => {
    await expectError(run(mockClient({ status: 'success', from: EXEC, to: EXEC })), 400, 'does not match this card');
  });
  it('bad txHash / stage → 400', async () => {
    const c = mockClient({ status: 'success', from: EXEC, to: JEBI_NFT_ADDRESS });
    await expectError(run(c, { txHash: '0x12' }), 400, 'invalid txHash');
    await expectError(run(c, { stage: 1 }), 400, 'invalid stage');
  });
  it('unsupported chain → 400', async () => {
    await expectError(verifyExecution({ blink: card, txHash: TX, clientFor: () => undefined }), 400, 'unsupported chain');
  });
  const routed = (shortId: string) => routerLog(ROUTER.address, 'CallRouted', {
    sender: EXEC, target: JEBI_NFT_ADDRESS, creator: CREATOR, cardId: cardIdOf(shortId), selector: '0x6a627842', spent: 0n, fee: 0n, creatorCut: 0n,
  });
  it('routed: accepts the router event naming this card, the target and the selector', async () => {
    const res = await run(mockClient({ status: 'success', from: EXEC, to: ROUTER.address, logs: [routed('ab12cd34')] }), { router: ROUTER });
    expect(res.routed).toBe(true);
    expect(res.credits).toHaveLength(2);
  });
  it('routed: refuses another card’s routed tx', async () => {
    await expectError(run(mockClient({ status: 'success', from: EXEC, to: ROUTER.address, logs: [routed('zzzzzzzz')] }), { router: ROUTER }), 400, 'no JebiRouter event');
  });
  it('routed: refuses router txs when no router is configured', async () => {
    await expectError(run(mockClient({ status: 'success', from: EXEC, to: ROUTER.address })), 400, 'does not match');
  });
  it('legacy cards verify against their stored contract', async () => {
    const legacy = { ...base, template: 'mint', params: JSON.stringify({ nftContract: JEBI_NFT_ADDRESS }) };
    const res = await verifyExecution({ blink: legacy, txHash: TX, clientFor: () => mockClient({ status: 'success', from: CREATOR, to: JEBI_NFT_ADDRESS }, { ...mintTx(CREATOR), from: CREATOR }) });
    expect(res.credits).toEqual([{ account: CREATOR, reason: 'execute', points: 10 }]);
  });
});

describe('verifyBatchExecution (one-confirmation chain call)', () => {
  const FAUCET = '0x4a8a000000000000000000000000000000007add';
  const VAULT = '0xa40b000000000000000000000000000000003162';
  const RECIPIENT = '0x3333333333333333333333333333333333333333';
  const registry = (() => {
    const mk = (id: string, target: string) => ({
      id, project: { id: 'p', name: 'P', verified: true }, name: id, description: id, category: 'other' as const,
      chainId: 91342, target: target as `0x${string}`, abi: 'function go()', args: [], routable: false, label: id,
    });
    const blocks = [mk('p.a', FAUCET), mk('p.b', VAULT)];
    return { blocks, get: (id: string) => blocks.find((b) => b.id === id), search: () => blocks };
  })();
  const chain = (stages: unknown[]) => ({ ...base, template: 'chain', params: JSON.stringify({ stages }) });
  const two = chain([{ blockId: 'p.a', params: {} }, { blockId: 'p.b', params: {} }]);
  const self = (logs: unknown[], over: Record<string, unknown> = {}) => mockClient({ status: 'success', from: EXEC, to: EXEC, logs, ...over });
  const batch = (blink: typeof two, client: ReceiptClient, stages: number[], over: Record<string, unknown> = {}) =>
    verifyBatchExecution({ blink, txHash: TX, stages, clientFor: () => client, registry: registry as never, ...over });

  const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const pad = (a: string) => '0x' + a.slice(2).toLowerCase().padStart(64, '0');
  const mintLog = (to: string) => ({ address: JEBI_NFT_ADDRESS, topics: [TRANSFER, pad('0x0000000000000000000000000000000000000000'), pad(to), pad('0x01')], data: '0x' });
  const mints = chain([{ blockId: 'jebi.nft.mint', params: {} }, { blockId: 'jebi.nft.mint', params: {} }]);
  it('credits each stage evidenced by its exact event for the executor (web audit M-3)', async () => {
    const res = await verifyBatchExecution({ blink: mints, txHash: TX, stages: [0, 1], clientFor: () => self([mintLog(EXEC), mintLog(EXEC)]) });
    expect(res.stages).toEqual([{ stage: 0, credited: true }, { stage: 1, credited: true }]);
    expect(res.credits).toEqual([
      { account: EXEC, reason: 'execute', points: 20 },
      { account: CREATOR, reason: 'creator_execute', points: 10 },
    ]);
    expect(res).toMatchObject({ txHash: TX, executor: EXEC, chainId: 91342 });
  });
  it('any log from the target is NOT evidence; a block without a strict event is not credited, and says why', async () => {
    await expectError(batch(two, self([{ address: FAUCET, topics: [], data: '0x' }, { address: VAULT, topics: [], data: '0x' }]), [0, 1]), 400, 'no claimed stage is evidenced');
    const res = await verifyBatchExecution({ blink: mints, txHash: TX, stages: [0, 1], clientFor: () => self([mintLog(EXEC)]) });
    expect(res.stages[1]).toMatchObject({ credited: false });
    expect(res.stages[1].reason).toContain('event');
  });
  it('refuses when no claimed stage is evidenced', async () => {
    await expectError(batch(two, self([{ address: RECIPIENT }]), [0, 1]), 400, 'no claimed stage is evidenced');
    await expectError(batch(two, self([]), [0, 1]), 400, 'no claimed stage is evidenced');
  });
  it('an ordinary transaction (to is not the sender) is not a batch', async () => {
    const p = batch(two, mockClient({ status: 'success', from: EXEC, to: FAUCET, logs: [{ address: FAUCET }] }), [0, 1]);
    await expect(p).rejects.toBeInstanceOf(NotABatchError);
  });
  it('reverted, pending, bad input', async () => {
    await expectError(batch(two, self([], { status: 'reverted' }), [0, 1]), 400, 'reverted');
    const e = Object.assign(new Error('could not be found'), { name: 'TransactionReceiptNotFoundError' });
    await expectError(batch(two, mockClient(e), [0, 1]), 409, 'retry');
    await expectError(batch(two, self([]), []), 400, 'invalid stages');
    await expectError(batch(two, self([]), [0, 0]), 400, 'invalid stages');
    await expectError(batch(two, self([]), [0, 2]), 400, 'invalid stages');
    await expectError(batch(two, self([]), [0, 1], { txHash: '0x1' }), 400, 'invalid txHash');
  });
  it('routed stages need the JebiRouter event naming this card, the target and the selector (V2-04)', async () => {
    const routedCard = chain([{ blockId: 'jebi.nft.mint', params: {} }, { blockId: 'jebi.eth.transfer', params: { recipient: RECIPIENT } }]);
    const call = (shortId: string) => routerLog(ROUTER.address, 'CallRouted', { sender: EXEC, target: JEBI_NFT_ADDRESS, creator: CREATOR, cardId: cardIdOf(shortId), selector: '0x6a627842', spent: 0n, fee: 0n, creatorCut: 0n });
    const paid = (shortId: string) => routerLog(ROUTER.address, 'Paid', { sender: EXEC, recipient: RECIPIENT, creator: CREATOR, cardId: cardIdOf(shortId), forwarded: 5n, fee: 0n, creatorCut: 0n });
    const ok = await verifyBatchExecution({ blink: routedCard, txHash: TX, stages: [0, 1], router: ROUTER, clientFor: () => self([call('ab12cd34'), paid('ab12cd34')]) });
    expect(ok.stages.every((s) => s.credited)).toBe(true);
    const other = await verifyBatchExecution({ blink: routedCard, txHash: TX, stages: [0, 1], router: ROUTER, clientFor: () => self([call('zzzzzzzz'), mintLog(EXEC), paid('ab12cd34')]) });
    expect(other.stages.map((s) => s.credited)).toEqual([false, true]);
    // Without the router, the plain ETH send cannot be evidenced; the mint is, by its Transfer event.
    const direct = await verifyBatchExecution({ blink: routedCard, txHash: TX, stages: [0, 1], clientFor: () => self([mintLog(EXEC)]) });
    expect(direct.stages[0].credited).toBe(true);
    expect(direct.stages[1]).toMatchObject({ credited: false });
    expect(direct.stages[1].reason).toContain('plain ETH send');
  });
  it('a batch covers one chain only', async () => {
    const cross = chain([{ blockId: 'giwa.bridge.deposit-eth', params: {} }, { blockId: 'jebi.nft.mint', params: {} }]);
    await expectError(verifyBatchExecution({ blink: cross, txHash: TX, stages: [0, 1], clientFor: () => self([]) }), 400, 'one chain');
  });
});
