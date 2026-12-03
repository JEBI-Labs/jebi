/**
 * POST /api/points/claim accepts an optional, self-reported `via` ("embed" or "embed:<partner>");
 * anything else, and any unknown key, is refused before the database is touched.
 */
import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/points/claim/route';

const TX = `0x${'ab'.repeat(32)}`;
const claim = (body: unknown) =>
  POST(new NextRequest('https://jebi.app/api/points/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));

describe('claim via', () => {
  it.each(['embed:', 'embed:Ammora', 'web', 'embed\nforged', 7])('refuses via %j', async (via) => {
    const res = await claim({ shortId: 'zgtf819e', txHash: TX, via });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid via' });
  });

  it('still refuses unknown keys', async () => {
    const res = await claim({ shortId: 'zgtf819e', txHash: TX, via: 'embed', partner: 'ammora' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid body' });
  });
});
