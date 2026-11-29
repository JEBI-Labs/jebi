/**
 * REGRESSION — cross-cutting findings (web audit O-1, O-2, production-readiness "config at boot",
 * R-1). R-1's fail-closed registry reader is covered in test/registry-onchain.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { createLimiter } from '../../src/lib/rate-limit';
import { loadConfig, featureFlags } from '../../src/lib/config';
import { errorReply, HttpError, readJson } from '../../src/lib/http';
import { CORS_HEADERS } from '../../src/lib/cors';

describe('REGRESSION operations (web audit O-1, O-2, config validation)', () => {
  it('O-1: the rate limiter refuses past the limit per key and resets per window; the key table stays bounded', () => {
    let t = 0;
    const l = createLimiter(() => t, 100);
    const hits = Array.from({ length: 25 }, () => l.hit('claim:ip:1.2.3.4', 20).ok);
    expect(hits.filter(Boolean).length).toBe(20);
    expect(l.hit('claim:ip:5.6.7.8', 20).ok).toBe(true); // another IP is unaffected
    t += 60_001;
    expect(l.hit('claim:ip:1.2.3.4', 20).ok).toBe(true);
    for (let i = 0; i < 1000; i++) l.hit(`k${i}`, 5);
    expect(l.size()).toBeLessThanOrEqual(100);
  });

  it('O-1: request bodies are capped (413) before parsing', async () => {
    const big = new Request('http://x/api', { method: 'POST', body: 'x'.repeat(40_000) });
    await expect(readJson(big, 32_768)).rejects.toMatchObject({ status: 413 });
    await expect(readJson(new Request('http://x/api', { method: 'POST', body: '{"a":1}' }), 1024)).resolves.toEqual({ a: 1 });
    await expect(readJson(new Request('http://x/api', { method: 'POST', body: '{bad' }), 1024)).rejects.toMatchObject({ status: 400 });
  });

  it('O-2: unexpected errors become a generic 500 (no Prisma / RPC internals reach the client)', async () => {
    const res = errorReply(new Error('Invalid `prisma.blink.findUnique()` invocation: connection to 10.0.0.3:5432 refused'), 'test');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal error' });
    const own = errorReply(new HttpError(429, 'too many requests', { 'Retry-After': '30' }), 'test');
    expect(own.status).toBe(429);
    expect(own.headers.get('Retry-After')).toBe('30');
  });

  it('security headers ride on every API response', () => {
    expect(CORS_HEADERS).toMatchObject({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': expect.stringContaining("default-src 'none'") });
  });

  it('config at boot: malformed values DISABLE their feature loudly instead of throwing on import', () => {
    const c = loadConfig({
      JEBI_RELAYER_KEY: '0xnot-a-key', JEBI_PAYMASTER: '0x3bbd9429295340fE252F9ceAD9aAFa4763da144a', JEBI_PAYMASTER_SIGNER_KEY: 'short',
      DEMO_ATTESTATIONS_JSON: '{not json', JEBI_ROUTER: '0x12', JEBI_REGISTRY: 'nope', JEBI_SPONSOR_DAILY_GLOBAL: '-1', GIWA_RPC_FALLBACK: 'ftp://x',
    });
    expect(featureFlags(c)).toMatchObject({ router: false, registry: false, sponsorship: false, paymaster: false, bundler: false, rpcFallback: false });
    expect(c.demoAttestations).toEqual({});
    expect(c.problems.map((p) => p.feature).sort()).toEqual(expect.arrayContaining(['dojang-demo', 'paymaster', 'registry', 'router', 'rpc', 'sponsorship']));
    // No secret value ever appears in a problem message.
    expect(JSON.stringify(c.problems)).not.toMatch(/not-a-key|short/);
    const good = loadConfig({
      JEBI_RELAYER_KEY: `0x${'1'.repeat(64)}`, JEBI_PAYMASTER: '0x3bbd9429295340fE252F9ceAD9aAFa4763da144a', JEBI_PAYMASTER_SIGNER_KEY: `0x${'2'.repeat(64)}`,
      JEBI_ROUTER: '0x7E05B723abf92141474b7cF6d54c4447828c6f65', GIWA_RPC_FALLBACK: 'https://rpc.example',
    });
    expect(good.problems).toEqual([]);
    expect(featureFlags(good)).toMatchObject({ router: true, sponsorship: true, paymaster: true, bundler: true, rpcFallback: true });
    expect(loadConfig({ JEBI_RELAYER_KEY: `0x${'1'.repeat(64)}`, JEBI_PAYMASTER: '0x3bbd9429295340fE252F9ceAD9aAFa4763da144a', JEBI_PAYMASTER_SIGNER_KEY: `0x${'2'.repeat(64)}`, JEBI_BUNDLER: 'false' }).bundler).toBe(false);
  });
});
