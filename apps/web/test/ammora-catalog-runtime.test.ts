/**
 * The catalog in the running server (lib/ammora-catalog-runtime.ts): refreshes never stack and
 * never throw, and a failed one keeps the snapshot the server already has.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const refresh = vi.fn();
let failWith: Error | null = null;
vi.mock('../src/lib/ammora-catalog', async (orig) => ({
  ...(await orig<object>()),
  refreshAmmoraCatalog: async (...a: unknown[]) => { if (failWith) throw failWith; return refresh(...a); },
}));
vi.mock('../src/lib/db', () => ({ prisma: {} }));

const { refreshCatalog, currentSnapshot, currentScan } = await import('../src/lib/ammora-catalog-runtime');

const snap = (n: number) => ({ refreshedAt: `2026-12-02T00:00:0${n}.000Z`, head: String(n), offered: [], counts: {} });

describe('refreshCatalog', () => {
  beforeEach(() => refresh.mockReset());

  it('overlapping calls share one refresh', async () => {
    let done!: (v: unknown) => void;
    refresh.mockImplementation(() => new Promise((r) => { done = r; }));
    const a = refreshCatalog();
    const b = refreshCatalog();
    expect(a).toBe(b);
    expect(refresh).toHaveBeenCalledTimes(1);
    done({ snapshot: snap(1), scan: {}, known: 0, ms: 1 });
    await a;
    expect(currentSnapshot()?.head).toBe('1');
    // Finished: the next call starts a new one.
    refresh.mockResolvedValue({ snapshot: snap(2), scan: {}, known: 0, ms: 1 });
    await refreshCatalog();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(currentSnapshot()?.head).toBe('2');
  });

  it('a failed refresh resolves to null and keeps the snapshot', async () => {
    failWith = new Error('rpc down');
    await expect(refreshCatalog()).resolves.toBeNull();
    failWith = null;
    expect(currentSnapshot()?.head).toBe('2');
  });

  it('a backfill refresh (no snapshot yet) keeps the loaded snapshot and records the scan progress', async () => {
    refresh.mockResolvedValue({ snapshot: null, scan: { from: '5', to: '900', cursor: '300', complete: false }, known: 0, ms: 1 });
    await refreshCatalog();
    expect(currentSnapshot()?.head).toBe('2');
    expect(currentScan()).toEqual({ cursor: '300', head: '900', complete: false });
  });
});
