import { describe, expect, it } from 'vitest';
import { flashblocksRpc, raceReceipt, type ReceiptOutcome } from '../utils/flashblocks';
import { paymasterServiceFor, sendCallsRequest, supportsPaymasterService } from '../utils/wallets';

const after = (ms: number, v: ReceiptOutcome) => () => new Promise<ReceiptOutcome>((r) => setTimeout(() => r(v), ms));

describe('flashblocks', () => {
  it('is off unless an http(s) URL is configured', () => {
    expect(flashblocksRpc(undefined)).toBeUndefined();
    expect(flashblocksRpc('  ')).toBeUndefined();
    expect(flashblocksRpc('ftp://x')).toBeUndefined();
    expect(flashblocksRpc('not a url')).toBeUndefined();
    expect(flashblocksRpc('https://sepolia-rpc-flashblocks.giwa.io')).toBe('https://sepolia-rpc-flashblocks.giwa.io');
  });
  it('takes the first receipt; a fast timeout never decides', async () => {
    expect(await raceReceipt(after(5, 'success'), undefined)).toEqual({ outcome: 'success', source: 'canonical' });
    expect(await raceReceipt(after(50, 'success'), after(5, 'success'))).toEqual({ outcome: 'success', source: 'flashblocks' });
    expect(await raceReceipt(after(5, 'reverted'), after(50, 'success'))).toEqual({ outcome: 'reverted', source: 'canonical' });
    expect(await raceReceipt(after(30, 'success'), after(5, 'timeout'))).toEqual({ outcome: 'success', source: 'canonical' });
    expect(await raceReceipt(after(30, 'success'), () => Promise.reject(new Error('down')))).toEqual({ outcome: 'success', source: 'canonical' });
  });
  it('aborts the loser', async () => {
    let aborted = false;
    await raceReceipt(after(5, 'success'), (signal) => new Promise((r) => { signal.addEventListener('abort', () => { aborted = true; r('timeout'); }); }));
    expect(aborted).toBe(true);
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
