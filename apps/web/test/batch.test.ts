import { describe, it, expect } from 'vitest';
import { batchGroup, callsId, claimBody, flattenCalls, isBatchUnavailable, readCallsStatus, sendCallsRequest, supportsAtomicBatch } from '../src/app/_lib/batch';

const A = '0x1111111111111111111111111111111111111111' as const;
const B = '0x2222222222222222222222222222222222222222' as const;

describe('EIP-5792 helpers', () => {
  it('reads atomic batching from capabilities (v2, legacy, keyed variants) and nothing else', () => {
    expect(supportsAtomicBatch({ '0x164ce': { atomic: { status: 'supported' } } }, 91342)).toBe(true);
    expect(supportsAtomicBatch({ '0x164CE': { atomic: { status: 'ready' } } }, 91342)).toBe(true);
    expect(supportsAtomicBatch({ '91342': { atomicBatch: { supported: true } } }, 91342)).toBe(true);
    expect(supportsAtomicBatch({ '0x0': { atomic: { status: 'supported' } } }, 91342)).toBe(true);
    expect(supportsAtomicBatch({ '0x164ce': { atomic: { status: 'unsupported' } } }, 91342)).toBe(false);
    expect(supportsAtomicBatch({ '0x1': { atomic: { status: 'supported' } } }, 91342)).toBe(false);
    expect(supportsAtomicBatch({ '0x164ce': { paymasterService: { supported: true } } }, 91342)).toBe(false);
    expect(supportsAtomicBatch(null, 91342)).toBe(false);
    expect(supportsAtomicBatch('yes', 91342)).toBe(false);
  });

  it('groups consecutive same-chain stages from the current one', () => {
    const stages = [{ chainId: 11155111 }, { chainId: 91342 }, { chainId: 91342 }];
    expect(batchGroup(stages, 0)).toEqual([0]);       // the bridge runs on its own
    expect(batchGroup(stages, 1)).toEqual([1, 2]);    // the rest batch after the wait
    expect(batchGroup([{ chainId: 91342 }, { chainId: 91342 }, { chainId: 91342 }], 0)).toEqual([0, 1, 2]);
    expect(batchGroup(undefined, 0)).toEqual([0]);
  });

  it('flattens approvals then the call for each stage, in order', () => {
    const calls = flattenCalls([
      { transaction: { to: A, data: '0x', value: '1000', chainId: 91342 } },
      { approvals: [{ to: B, data: '0x095ea7b3', value: '0', chainId: 91342 }], transaction: { to: A, data: '0xabcd', value: '0', chainId: 91342 } },
    ]);
    expect(calls).toEqual([
      { to: A, data: '0x', value: '0x3e8' },
      { to: B, data: '0x095ea7b3', value: '0x0' },
      { to: A, data: '0xabcd', value: '0x0' },
    ]);
    expect(sendCallsRequest(A, 91342, calls)).toEqual({ version: '2.0.0', from: A, chainId: '0x164ce', atomicRequired: true, calls });
    expect(callsId({ id: '0xid' })).toBe('0xid');
    expect(callsId('0xid')).toBe('0xid');
    expect(callsId({})).toBeUndefined();
  });

  it('reads the calls status until it is final', () => {
    expect(readCallsStatus({ status: 100 })).toEqual({ state: 'pending' });
    expect(readCallsStatus({ status: 'PENDING' })).toEqual({ state: 'pending' });
    expect(readCallsStatus({ status: 200, receipts: [{ transactionHash: '0xaa', status: '0x1' }] })).toEqual({ state: 'success', txHash: '0xaa' });
    expect(readCallsStatus({ status: 'CONFIRMED', receipts: [{ transactionHash: '0xaa' }] })).toEqual({ state: 'success', txHash: '0xaa' });
    expect(readCallsStatus({ status: 200, receipts: [{ transactionHash: '0xaa', status: '0x0' }] }).state).toBe('failed');
    expect(readCallsStatus({ status: 500, receipts: [{ transactionHash: '0xaa' }] })).toMatchObject({ state: 'failed', txHash: '0xaa' });
    expect(readCallsStatus({ status: 400 })).toMatchObject({ state: 'failed', reason: 'The wallet did not submit the batch.' });
    expect(readCallsStatus({ status: 200 }).state).toBe('failed');
  });

  it('falls back only when the method is unavailable, never on a user rejection', () => {
    expect(isBatchUnavailable({ code: -32601, message: 'Method not found' })).toBe(true);
    expect(isBatchUnavailable({ code: 4200 })).toBe(true);
    expect(isBatchUnavailable({ code: 5710, message: 'Unsupported chain' })).toBe(true);
    expect(isBatchUnavailable(new Error('wallet_sendCalls is not supported'))).toBe(true);
    expect(isBatchUnavailable({ code: 4001, message: 'User rejected the request' })).toBe(false);
    expect(isBatchUnavailable(new Error('User denied transaction signature'))).toBe(false);
    expect(isBatchUnavailable(new Error('insufficient funds'))).toBe(false);
  });

  it('builds one claim body for both API paths', () => {
    expect(claimBody('ab', '0x1', undefined)).toEqual({ shortId: 'ab', txHash: '0x1' });
    expect(claimBody('ab', '0x1', [2])).toEqual({ shortId: 'ab', txHash: '0x1', stage: 2 });
    expect(claimBody('ab', '0x1', [0, 1])).toEqual({ shortId: 'ab', txHash: '0x1', stage: 0, stages: [0, 1] });
  });
});
