/**
 * Card embeds: only /embed/* may be framed, and only by the configured partners. next.config.ts
 * headers (fixed at build) and proxy.ts (read at runtime) are checked with Next's own test helpers.
 */
import { afterEach, describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch, unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import nextConfig from '../next.config';
import { config as proxyConfig, proxy } from '../src/proxy';

const saved = { partners: process.env.JEBI_EMBED_PARTNERS, env: process.env.NODE_ENV };
afterEach(() => {
  process.env.JEBI_EMBED_PARTNERS = saved.partners;
  (process.env as Record<string, string | undefined>).NODE_ENV = saved.env;
});

async function configHeaders(path: string) {
  const res = await unstable_getResponseFromNextConfig({ url: `https://jebi.app${path}`, nextConfig });
  return res.headers;
}

describe('next.config.ts headers', () => {
  it.each(['/', '/b/zgtf819e', '/points', '/embed', '/embed.js', '/compose'])('%s refuses framing', async (path) => {
    const h = await configHeaders(path);
    expect(h.get('x-frame-options')).toBe('DENY');
    expect(h.get('content-security-policy')).toBe("frame-ancestors 'none'");
  });

  it('/embed/<id> gets neither header from the config (the proxy sets its CSP)', async () => {
    const h = await configHeaders('/embed/zgtf819e');
    expect(h.get('x-frame-options')).toBeNull();
    expect(h.get('content-security-policy')).toBeNull();
    expect(h.get('strict-transport-security')).toContain('max-age=');
    expect(h.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('proxy.ts', () => {
  it('runs on /embed/* only', () => {
    const match = (url: string) => unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig, url });
    expect(match('/embed/zgtf819e')).toBe(true);
    expect(match('/embed/zgtf819e?partner=ammora')).toBe(true);
    for (const url of ['/', '/embed', '/b/zgtf819e', '/points', '/api/calls/zgtf819e', '/embedded']) expect(match(url)).toBe(false);
  });

  const run = (env: string | undefined, production = true) => {
    if (env === undefined) delete process.env.JEBI_EMBED_PARTNERS;
    else process.env.JEBI_EMBED_PARTNERS = env;
    (process.env as Record<string, string | undefined>).NODE_ENV = production ? 'production' : 'test';
    return proxy(new NextRequest('https://jebi.app/embed/zgtf819e?partner=ammora'));
  };

  it('allows the configured partners', () => {
    const res = run('ammora=https://ammora.org https://www.ammora.org,demo=https://b.example');
    expect(res.headers.get('content-security-policy')).toBe('frame-ancestors https://ammora.org https://www.ammora.org https://b.example');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['malformed', 'ammora=https://ammora.org,x=*'],
    ['http in production', 'demo=http://localhost:4173'],
  ])('%s gives frame-ancestors none', (_what, env) => {
    const res = run(env);
    expect(res.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('a local test origin works outside production only', () => {
    expect(run('demo=http://localhost:4173', false).headers.get('content-security-policy')).toBe('frame-ancestors http://localhost:4173');
  });
});
