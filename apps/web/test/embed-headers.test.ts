/**
 * Card embeds: only exactly /embed/<shortId> may be framed, and only by the configured partners.
 * next.config.ts headers (fixed at build) and proxy.ts (read at runtime) are checked with Next's
 * own test helpers, and together: the proxy runs after the config headers and its values win.
 */
import { afterEach, describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch, unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import nextConfig from '../next.config';
import { config as proxyConfig, proxy } from '../src/proxy';

const saved = { partners: process.env.JEBI_EMBED_PARTNERS, env: process.env.NODE_ENV, loop: process.env.JEBI_EMBED_ALLOW_LOOPBACK };
const restore = (k: string, v: string | undefined) => {
  if (v === undefined) delete process.env[k];
  else process.env[k] = v;
};
afterEach(() => {
  restore('JEBI_EMBED_PARTNERS', saved.partners);
  restore('NODE_ENV', saved.env);
  restore('JEBI_EMBED_ALLOW_LOOPBACK', saved.loop);
});

const setEnv = (partners: string | undefined, production = true) => {
  restore('JEBI_EMBED_PARTNERS', partners);
  restore('NODE_ENV', production ? 'production' : 'test');
};

async function configHeaders(path: string) {
  const res = await unstable_getResponseFromNextConfig({ url: `https://jebi.app${path}`, nextConfig });
  return res.headers;
}

/** What a browser receives: the config headers, then the proxy's on top when it runs. */
async function served(path: string) {
  // Next's helper throws on some mixed-case paths ("extracting params from path failed"); assume
  // the worst there (no config header at all), so the proxy alone must refuse the frame.
  const h = new Headers(await configHeaders(path).catch(() => new Headers()));
  if (unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig, url: path })) {
    const res = proxy(new NextRequest(`https://jebi.app${path}`));
    for (const [k, v] of res.headers) if (!k.startsWith('x-middleware')) h.set(k, v);
  }
  return h;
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
  it('runs on every path except build assets', () => {
    const match = (url: string) => unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig, url });
    for (const url of ['/', '/embed/zgtf819e', '/EMBED/zgtf819e', '/b/zgtf819e', '/api/calls/zgtf819e', '/API/x', '/img/cards/chain.jpg']) expect(match(url)).toBe(true);
    for (const url of ['/_next/static/chunks/a.js', '/_next/image?url=x']) expect(match(url)).toBe(false);
  });

  it('allows the configured partners on /embed/<id> only', () => {
    setEnv('ammora=https://ammora.org https://www.ammora.org,demo=https://b.example');
    const res = proxy(new NextRequest('https://jebi.app/embed/zgtf819e?partner=ammora'));
    expect(res.headers.get('content-security-policy')).toBe('frame-ancestors https://ammora.org https://www.ammora.org https://b.example');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-frame-options')).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['malformed', 'ammora=https://ammora.org,x=*'],
    ['http in production', 'demo=http://localhost:4173'],
  ])('%s gives frame-ancestors none', (_what, env) => {
    setEnv(env);
    const res = proxy(new NextRequest('https://jebi.app/embed/zgtf819e'));
    expect(res.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('plain-http loopback partners: outside production, or with the dev-only JEBI_EMBED_ALLOW_LOOPBACK=true', () => {
    setEnv('demo=http://localhost:4173', false);
    expect(proxy(new NextRequest('https://jebi.app/embed/zgtf819e')).headers.get('content-security-policy')).toBe('frame-ancestors http://localhost:4173');
    setEnv('demo=http://localhost:4173', true);
    expect(proxy(new NextRequest('https://jebi.app/embed/zgtf819e')).headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    process.env.JEBI_EMBED_ALLOW_LOOPBACK = 'true';
    expect(proxy(new NextRequest('https://jebi.app/embed/zgtf819e')).headers.get('content-security-policy')).toBe('frame-ancestors http://localhost:4173');
  });
});

describe('what the browser receives', () => {
  it('/embed/<id>: the partners, no X-Frame-Options, no-store', async () => {
    setEnv('ammora=https://ammora.org');
    const h = await served('/embed/zgtf819e');
    expect(h.get('content-security-policy')).toBe('frame-ancestors https://ammora.org');
    expect(h.get('x-frame-options')).toBeNull();
    expect(h.get('cache-control')).toBe('private, no-store');
  });

  it.each(['/', '/b/zgtf819e', '/embed', '/EMBED/zgtf819e', '/Embed/zgtf819e', '/eMbed/zgtf819e', '/embed/a/b', '/embed%2Fzgtf819e', '/embed/zgtf819e/', '/embed/ZGTF819E', '/API/x'])(
    '%s refuses framing even with partners configured',
    async (path) => {
      setEnv('ammora=https://ammora.org');
      const h = await served(path);
      expect(h.get('x-frame-options')).toBe('DENY');
      expect(h.get('content-security-policy')).toBe("frame-ancestors 'none'");
    },
  );

  it('/api/* keeps its own CSP (lib/cors.ts) and gets X-Frame-Options from the proxy', async () => {
    setEnv('ammora=https://ammora.org');
    const h = await served('/api/calls/zgtf819e');
    expect(h.get('x-frame-options')).toBe('DENY');
    expect(h.get('content-security-policy')).toBeNull();
  });
});
