import { describe, expect, it, vi } from 'vitest';
import { flashblocksRpc, waitForSealedReceipt, type RpcReceipt } from '../utils/flashblocks';
import { paymasterServiceFor, sendCallsRequest, supportsPaymasterService } from '../utils/wallets';

const hash = `0x${'a'.repeat(64)}` as const;
const provisionalHash = `0x${'b'.repeat(64)}` as const;
const blockHash = `0x${'c'.repeat(64)}` as const;

describe('flashblocks', () => {
  it('is off unless an http(s) URL is configured', () => {
    expect(flashblocksRpc(undefined)).toBeUndefined();
    expect(flashblocksRpc('  ')).toBeUndefined();
    expect(flashblocksRpc('ftp://x')).toBeUndefined();
    expect(flashblocksRpc('not a url')).toBeUndefined();
    expect(flashblocksRpc('https://sepolia-rpc-flashblocks.giwa.io')).toBe('https://sepolia-rpc-flashblocks.giwa.io');
  });
  it.each([
    ['0x1', '0x0', 'reverted'],
    ['0x0', '0x1', 'success'],
  ])('shows early progress when %s arrives and uses sealed %s to report %s', async (early, final, outcome) => {
    const onPreconfirmed = vi.fn();
    const getTransactionReceipt = vi.fn<() => Promise<RpcReceipt | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ blockHash, status: final });
    const getBlock = vi.fn().mockResolvedValue({ hash: blockHash });
    const result = await waitForSealedReceipt(hash, { getTransactionReceipt, getBlock }, {
      fast: async () => ({ blockHash: provisionalHash, status: early }),
      onPreconfirmed,
      intervalMs: 0,
      attempts: 2,
    });
    expect(onPreconfirmed).toHaveBeenCalledTimes(1);
    expect(getBlock).toHaveBeenCalledExactlyOnceWith({ blockHash });
    expect(result).toBe(outcome);
  });

  it('keeps waiting when the standard RPC returns provisional receipts or a transient error', async () => {
    const onPreconfirmed = vi.fn();
    const getTransactionReceipt = vi.fn<() => Promise<RpcReceipt | null>>()
      .mockRejectedValueOnce(new Error('RPC temporarily unavailable'))
      .mockResolvedValueOnce({ blockHash: provisionalHash, status: '0x1' })
      .mockResolvedValueOnce({ blockHash: provisionalHash, status: '0x1' })
      .mockResolvedValue({ blockHash, status: '0x1' });
    const getBlock = vi.fn(async ({ blockHash: requested }) => requested === blockHash ? { hash: blockHash } : null);
    expect(await waitForSealedReceipt(hash, { getTransactionReceipt, getBlock }, {
      onPreconfirmed, intervalMs: 0, attempts: 4,
    })).toBe('success');
    expect(onPreconfirmed).toHaveBeenCalledTimes(1);
    expect(getBlock.mock.calls).toEqual([[{ blockHash: provisionalHash }], [{ blockHash: provisionalHash }], [{ blockHash }]]);
  });

  it('times out if only a fast receipt is available', async () => {
    const onPreconfirmed = vi.fn();
    expect(await waitForSealedReceipt(hash, {
      getTransactionReceipt: async () => null,
      getBlock: vi.fn(),
    }, {
      fast: async () => ({ status: '0x1' }),
      onPreconfirmed,
      attempts: 1,
    })).toBe('timeout');
    expect(onPreconfirmed).toHaveBeenCalledTimes(1);
  });

  it('ignores early progress received after the sealed outcome', async () => {
    const onPreconfirmed = vi.fn();
    const fast = Promise.withResolvers<RpcReceipt>();
    expect(await waitForSealedReceipt(hash, {
      getTransactionReceipt: async () => ({ blockHash, status: '0x1' }),
      getBlock: async () => ({ hash: blockHash }),
    }, { fast: () => fast.promise, onPreconfirmed, attempts: 1 })).toBe('success');
    fast.resolve({ blockHash: provisionalHash, status: '0x0' });
    await fast.promise;
    await Promise.resolve();
    expect(onPreconfirmed).not.toHaveBeenCalled();
  });
});

describe('paymaster service (same decision as the site)', () => {
  const caps = { '0x164ce': { paymasterService: { supported: true }, atomic: { status: 'supported' } } };
  it('needs both a configured URL and wallet support on the chain', () => {
    expect(supportsPaymasterService(caps, 91342)).toBe(true);
    expect(supportsPaymasterService({ '0x164CE': { paymasterService: { supported: true } } }, 91342)).toBe(true);
    expect(supportsPaymasterService({ '0x0': { paymasterService: { supported: true } } }, 91342)).toBe(true);
    expect(supportsPaymasterService({ '0x164ce': { atomic: { status: 'supported' } } }, 91342)).toBe(false);
    expect(supportsPaymasterService(null, 91342)).toBe(false);
    expect(paymasterServiceFor(caps, 91342, 'https://www.jebi.app/api/paymaster')).toBe('https://www.jebi.app/api/paymaster');
    expect(paymasterServiceFor(caps, 91342, undefined)).toBeUndefined();
    expect(paymasterServiceFor(caps, 91342, 'javascript:alert(1)')).toBeUndefined();
    expect(paymasterServiceFor({}, 91342, 'https://www.jebi.app/api/paymaster')).toBeUndefined();
  });
  it('adds capabilities.paymasterService to wallet_sendCalls only when chosen', () => {
    const calls = [{ to: '0x0000000000000000000000000000000000000001' as const, data: '0x' as const, value: '0x0' as const }];
    expect(sendCallsRequest('0xabc', 91342, calls)).not.toHaveProperty('capabilities');
    expect(sendCallsRequest('0xabc', 91342, calls, 'https://www.jebi.app/api/paymaster')).toMatchObject({
      version: '2.0.0', chainId: '0x164ce', atomicRequired: true, capabilities: { paymasterService: { url: 'https://www.jebi.app/api/paymaster' } },
    });
  });
});

describe('paymaster decision matches the site', async () => {
  const site = await import('../../web/src/app/_lib/batch');
  it('agrees on every capability shape', () => {
    const shapes: unknown[] = [null, {}, { '0x164ce': { paymasterService: { supported: true } } }, { '0x0': { paymasterService: { supported: true } } },
      { '91342': { paymasterService: { supported: true } } }, { '0x164ce': { paymasterService: { supported: false } } }];
    for (const caps of shapes) {
      for (const url of [undefined, '', 'https://www.jebi.app/api/paymaster', 'ftp://x']) {
        expect(paymasterServiceFor(caps, 91342, url)).toBe(site.paymasterServiceFor(caps, 91342, url));
      }
    }
  });
});
