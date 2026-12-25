/** POST /api/images: requests per IP are limited before the wallet session is checked. */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db', () => ({ prisma: {} }));

describe('POST /api/images', () => {
  const post = async (ip: string) => {
    const { POST } = await import('../src/app/api/images/route');
    return POST(new NextRequest('https://jebi.app/api/images', { method: 'POST', body: 'x', headers: { 'cf-connecting-ip': ip } }));
  };

  it('answers 429 with a code and Retry-After past the per-IP limit, per address', async () => {
    const { DEFAULT_RATE_LIMITS } = await import('../src/lib/config');
    for (let i = 0; i < DEFAULT_RATE_LIMITS.writePerMinute; i++) expect((await post('203.0.113.1')).status).toBe(401);
    const res = await post('203.0.113.1');
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ code: 'rate_limited' });
    expect((await post('203.0.113.2')).status).toBe(401);
  });
});
