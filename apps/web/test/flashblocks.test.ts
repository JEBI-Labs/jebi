import { describe, it, expect, vi } from 'vitest';
import { flashblocksRpc, raceReceipts, pollReceipt } from '../src/app/_lib/flashblocks';

const later = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const laterFail = (ms: number, msg: string) => new Promise<never>((_r, j) => setTimeout(() => j(new Error(msg)), ms));

describe('flashblocksRpc', () => {
  it('is off unless a valid http(s) URL is set', () => {
    expect(flashblocksRpc(undefined)).toBeUndefined();
    expect(flashblocksRpc('  ')).toBeUndefined();
    expect(flashblocksRpc('not a url')).toBeUndefined();
    expect(flashblocksRpc('ws://x.test')).toBeUndefined();
    expect(flashblocksRpc('https://sepolia-rpc-flashblocks.giwa.io')).toBe('https://sepolia-rpc-flashblocks.giwa.io');
  });
});

describe('raceReceipts', () => {
  it('without a fast source it is exactly the canonical wait', async () => {
    const canonical = vi.fn(() => later(5, { ok: true }));
    await expect(raceReceipts(canonical, undefined)).resolves.toEqual({ ok: true, source: 'canonical' });
    await expect(raceReceipts(() => laterFail(1, 'boom'), undefined)).rejects.toThrow('boom');
  });

  it('the first receipt wins, from either side', async () => {
    await expect(raceReceipts(() => later(50, { ok: true }), () => later(5, { ok: true }))).resolves.toEqual({ ok: true, source: 'flashblocks' });
    await expect(raceReceipts(() => later(5, { ok: true }), () => later(50, { ok: true }))).resolves.toEqual({ ok: true, source: 'canonical' });
    // A reverted receipt is still a receipt: the UI shows the revert immediately.
    await expect(raceReceipts(() => later(50, { ok: true }), () => later(5, { ok: false }))).resolves.toEqual({ ok: false, source: 'flashblocks' });
  });

  it('aborts the fast poll once the canonical receipt arrives', async () => {
    let signal: AbortSignal | undefined;
    await raceReceipts(() => later(5, { ok: true }), (s) => { signal = s; return later(100, { ok: true }); });
    expect(signal?.aborted).toBe(true);
  });

  it('one failing source does not decide; both failing rejects with the canonical error', async () => {
    await expect(raceReceipts(() => later(20, { ok: true }), () => laterFail(1, 'fb down'))).resolves.toEqual({ ok: true, source: 'canonical' });
    await expect(raceReceipts(() => laterFail(1, 'rpc down'), () => later(20, { ok: true }))).resolves.toEqual({ ok: true, source: 'flashblocks' });
    await expect(raceReceipts(() => laterFail(10, 'rpc down'), () => laterFail(1, 'fb down'))).rejects.toThrow('rpc down');
  });
});

describe('pollReceipt', () => {
  const reply = (result: unknown) => ({ ok: true, json: async () => ({ result }) });

  it('polls until a receipt appears, retrying RPC errors', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(reply(null))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(reply({ status: '0x1' }));
    await expect(pollReceipt('https://fb.test', '0xabc', { fetchFn, intervalMs: 1 })).resolves.toEqual({ ok: true });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toMatchObject({ method: 'eth_getTransactionReceipt', params: ['0xabc'] });
  });

  it('reports a reverted receipt, stops on abort, and times out', async () => {
    await expect(pollReceipt('https://fb.test', '0x1', { fetchFn: vi.fn().mockResolvedValue(reply({ status: '0x0' })), intervalMs: 1 })).resolves.toEqual({ ok: false });
    const c = new AbortController();
    c.abort();
    await expect(pollReceipt('https://fb.test', '0x1', { fetchFn: vi.fn().mockResolvedValue(reply(null)), signal: c.signal })).rejects.toThrow('aborted');
    await expect(pollReceipt('https://fb.test', '0x1', { fetchFn: vi.fn().mockResolvedValue(reply(null)), intervalMs: 1, timeoutMs: 10 })).rejects.toThrow('timeout');
  });
});
