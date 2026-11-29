import { describe, expect, it } from 'vitest';
import {
  batchGroup, claimBody, flattenCalls, isBatchUnavailable, readCallsStatus, resolveChoice, sendCallsRequest, sortWallets,
  supportsAtomicBatch, walletKind, type WalletInfo,
} from '../utils/wallets';

const w = (id: string, name: string, kind: WalletInfo['kind']): WalletInfo => ({ id, name, icon: '', rdns: id, kind });

describe('wallet choice', () => {
  it('names MetaMask and OKX Wallet by rdns or name', () => {
    expect(walletKind('io.metamask')).toBe('metamask');
    expect(walletKind('io.metamask.flask')).toBe('metamask');
    expect(walletKind('com.okex.wallet')).toBe('okx');
    expect(walletKind('legacy.ethereum', 'OKX Wallet')).toBe('okx');
    expect(walletKind('io.rabby')).toBe('other');
  });
  it('lists MetaMask first, then OKX, then the rest, without duplicates', () => {
    const list = sortWallets([w('io.rabby', 'Rabby', 'other'), w('com.okex.wallet', 'OKX Wallet', 'okx'), w('io.metamask', 'MetaMask', 'metamask'), w('io.rabby', 'Rabby', 'other')]);
    expect(list.map((x) => x.name)).toEqual(['MetaMask', 'OKX Wallet', 'Rabby']);
  });
  it('uses the remembered wallet if still installed, the only one, or asks', () => {
    const both = [w('io.metamask', 'MetaMask', 'metamask'), w('com.okex.wallet', 'OKX Wallet', 'okx')];
    expect(resolveChoice(both, 'com.okex.wallet')).toBe('com.okex.wallet');
    expect(resolveChoice(both, 'io.rabby')).toBeNull();
    expect(resolveChoice(both, null)).toBeNull();
    expect(resolveChoice([both[0]], null)).toBe('io.metamask');
    expect(resolveChoice([], 'io.metamask')).toBeNull();
  });
});

describe('capability parsing (wallet_getCapabilities)', () => {
  it('accepts EIP-5792 v2 atomic status supported/ready', () => {
    expect(supportsAtomicBatch({ '0x164ce': { atomic: { status: 'supported' } } }, 91342)).toBe(true);
    expect(supportsAtomicBatch({ '0x164ce': { atomic: { status: 'ready' } } }, 91342)).toBe(true);
    expect(supportsAtomicBatch({ '0x164ce': { atomic: { status: 'unsupported' } } }, 91342)).toBe(false);
  });
  it('accepts the legacy atomicBatch flag, decimal keys and the all-chains key', () => {
    expect(supportsAtomicBatch({ '0x164ce': { atomicBatch: { supported: true } } }, 91342)).toBe(true);
    expect(supportsAtomicBatch({ '91342': { atomic: { status: 'supported' } } }, 91342)).toBe(true);
    expect(supportsAtomicBatch({ '0x0': { atomic: { status: 'supported' } } }, 91342)).toBe(true);
    expect(supportsAtomicBatch({ '0x164CE': { atomic: { status: 'supported' } } }, 91342)).toBe(true);
  });
  it('says no for other chains, junk and errors', () => {
    expect(supportsAtomicBatch({ '0xaa36a7': { atomic: { status: 'supported' } } }, 91342)).toBe(false);
    expect(supportsAtomicBatch({ '0x164ce': { atomicBatch: { supported: 'yes' } } }, 91342)).toBe(false);
    expect(supportsAtomicBatch(null, 91342)).toBe(false);
    expect(supportsAtomicBatch('nope', 91342)).toBe(false);
    expect(supportsAtomicBatch({}, 91342)).toBe(false);
  });
});

describe('stage grouping', () => {
  const S = 11155111;
  const G = 91342;
  it('groups consecutive same-chain stages from the current one', () => {
    expect(batchGroup([{ chainId: G }, { chainId: G }, { chainId: G }], 0)).toEqual([0, 1, 2]);
    expect(batchGroup([{ chainId: G }, { chainId: G }, { chainId: G }], 1)).toEqual([1, 2]);
  });
  it('stops at a stage on another chain; a cross-chain stage runs alone', () => {
    expect(batchGroup([{ chainId: S }, { chainId: G }, { chainId: G }], 0)).toEqual([0]);
    expect(batchGroup([{ chainId: S }, { chainId: G }, { chainId: G }], 1)).toEqual([1, 2]);
    expect(batchGroup([{ chainId: G }, { chainId: S }, { chainId: G }], 0)).toEqual([0]);
  });
  it('copes with single-stage and missing lists', () => {
    expect(batchGroup([{ chainId: G }], 0)).toEqual([0]);
    expect(batchGroup([], 0)).toEqual([0]);
  });
});

describe('call flattening and the request', () => {
  const tx = (to: string, value: string, data = '0x') => ({ to: to as `0x${string}`, data: data as `0x${string}`, value });
  it("puts each stage's approvals before its call, in stage order, values as hex", () => {
    const calls = flattenCalls([
      { approvals: [tx('0xa1', '0', '0x095ea7b3')], transaction: tx('0xc1', '1000000000000000000', '0x1234') },
      { transaction: tx('0xc2', '255') },
    ]);
    expect(calls).toEqual([
      { to: '0xa1', data: '0x095ea7b3', value: '0x0' },
      { to: '0xc1', data: '0x1234', value: '0xde0b6b3a7640000' },
      { to: '0xc2', data: '0x', value: '0xff' },
    ]);
  });
  it('builds an atomic v2 wallet_sendCalls request', () => {
    expect(sendCallsRequest('0xabc', 91342, [])).toEqual({ version: '2.0.0', from: '0xabc', chainId: '0x164ce', atomicRequired: true, calls: [] });
  });
});

describe('wallet_getCallsStatus', () => {
  it('reads v2 numeric codes and takes the last receipt hash', () => {
    expect(readCallsStatus({ status: 100 })).toEqual({ state: 'pending' });
    expect(readCallsStatus({ status: 200, receipts: [{ transactionHash: '0x1', status: '0x1' }] })).toEqual({ state: 'success', txHash: '0x1' });
    expect(readCallsStatus({ status: 200, receipts: [{ transactionHash: '0x1', status: '0x0' }] }).state).toBe('failed');
    expect(readCallsStatus({ status: 400 })).toMatchObject({ state: 'failed', reason: 'The wallet did not submit the batch.' });
    expect(readCallsStatus({ status: 500, receipts: [{ transactionHash: '0x9', status: '0x0' }] })).toMatchObject({ state: 'failed', txHash: '0x9' });
  });
  it('reads draft string statuses', () => {
    expect(readCallsStatus({ status: 'PENDING' })).toEqual({ state: 'pending' });
    expect(readCallsStatus({ status: 'CONFIRMED', receipts: [{ transactionHash: '0x2' }] })).toEqual({ state: 'success', txHash: '0x2' });
    expect(readCallsStatus(null)).toEqual({ state: 'pending' });
  });
});

describe('fallback decision', () => {
  it('falls back when the method is missing or unsupported, never on a rejection', () => {
    expect(isBatchUnavailable({ code: 4200, message: 'x' })).toBe(true);
    expect(isBatchUnavailable({ code: -32601, message: 'x' })).toBe(true);
    expect(isBatchUnavailable({ code: 5710, message: 'x' })).toBe(true);
    expect(isBatchUnavailable(new Error('Method wallet_sendCalls is not supported'))).toBe(true);
    expect(isBatchUnavailable({ code: 4001, message: 'not supported' })).toBe(false);
    expect(isBatchUnavailable(new Error('insufficient funds'))).toBe(false);
  });
  it('claims several stages in both API shapes at once', () => {
    expect(claimBody('ab12cd34', '0xh', [1, 2])).toEqual({ shortId: 'ab12cd34', txHash: '0xh', stage: 1, stages: [1, 2] });
    expect(claimBody('ab12cd34', '0xh', [3])).toEqual({ shortId: 'ab12cd34', txHash: '0xh', stage: 3 });
    expect(claimBody('ab12cd34', '0xh', undefined)).toEqual({ shortId: 'ab12cd34', txHash: '0xh' });
  });
});
