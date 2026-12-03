/**
 * Open card embeds (JEBI_EMBED_OPEN): request classification from the Referer, the frame policy
 * per class, restricted-mode card rules, and the embed snippet.
 */
import { afterEach, describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import type { CallGetResponse } from '@jebi/core';
import { classifyFrame, embedEnv, frameAncestorsFor, parseExclude } from '../src/lib/embed-partners';
import { isEmbeddable, restrictedSafety } from '../src/lib/card-page';
import { proxy } from '../src/proxy';
import { EMBED_HEIGHT, embedSnippet, escapeAttr } from '../src/app/_lib/embed-snippet';
import { EMBED_META } from './fixtures/embed-meta';

const PARTNERS = 'ammora=https://ammora.org https://www.ammora.org,demo=https://demo.example';
const env = (extra: Record<string, string> = {}) => embedEnv({ NODE_ENV: 'production', JEBI_EMBED_PARTNERS: PARTNERS, ...extra });

describe('classification', () => {
  it('off: every request is closed and the allowlist is served as before', () => {
    const e = env();
    expect(e.open).toBe(false);
    expect(classifyFrame('https://ammora.org/x', e)).toEqual({ mode: 'closed' });
    expect(classifyFrame('https://evil.example/', e)).toEqual({ mode: 'closed' });
    expect(frameAncestorsFor({ mode: 'closed' }, e)).toBe('frame-ancestors https://ammora.org https://www.ammora.org https://demo.example');
  });

  it('on: a partner Referer gets that partner only; anything else is restricted to https', () => {
    const e = env({ JEBI_EMBED_OPEN: 'true' });
    const partner = classifyFrame('https://www.ammora.org/page?x=1', e);
    expect(partner).toEqual({ mode: 'partner', slug: 'ammora', origins: ['https://ammora.org', 'https://www.ammora.org'] });
    expect(frameAncestorsFor(partner, e)).toBe('frame-ancestors https://ammora.org https://www.ammora.org');
    for (const ref of ['https://evil.example/a', 'https://ammora.org.evil.example/', 'http://ammora.org/']) {
      const c = classifyFrame(ref, e);
      expect(c.mode).toBe('restricted');
      expect(frameAncestorsFor(c, e)).toBe('frame-ancestors https:');
    }
    expect(classifyFrame(null, e)).toEqual({ mode: 'restricted', site: null });
    expect(classifyFrame('', e)).toEqual({ mode: 'restricted', site: null });
    expect(classifyFrame('not a url', e)).toEqual({ mode: 'restricted', site: null });
    expect(classifyFrame('https://evil.example/path?q=1', e)).toEqual({ mode: 'restricted', site: 'https://evil.example' });
  });

  it('restricted never allows *, http: or data:; loopback only for local testing', () => {
    const csp = frameAncestorsFor({ mode: 'restricted', site: null }, env({ JEBI_EMBED_OPEN: 'true' }));
    expect(csp).toBe('frame-ancestors https:');
    expect(frameAncestorsFor({ mode: 'restricted', site: null }, env({ JEBI_EMBED_OPEN: 'true', JEBI_EMBED_ALLOW_LOOPBACK: 'true' })))
      .toBe('frame-ancestors https: http://localhost:* http://127.0.0.1:*');
  });

  it('only "true" turns it on', () => {
    expect(env({ JEBI_EMBED_OPEN: '1' }).open).toBe(false);
    expect(env({ JEBI_EMBED_OPEN: 'yes' }).problems).toEqual([expect.stringContaining('JEBI_EMBED_OPEN')]);
  });
});

describe('proxy with open embeds', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of ['JEBI_EMBED_PARTNERS', 'JEBI_EMBED_OPEN', 'NODE_ENV']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  const served = (referer?: string, path = '/embed/zgtf819e') => {
    Object.assign(process.env, { JEBI_EMBED_PARTNERS: PARTNERS, JEBI_EMBED_OPEN: 'true', NODE_ENV: 'production' });
    return proxy(new NextRequest(`https://jebi.app${path}?partner=ammora`, referer ? { headers: { referer } } : undefined)).headers;
  };

  it('partner Referer: that partner only; others and a spoofed ?partner: https:', () => {
    expect(served('https://ammora.org/').get('content-security-policy')).toBe('frame-ancestors https://ammora.org https://www.ammora.org');
    expect(served('https://evil.example/').get('content-security-policy')).toBe('frame-ancestors https:');
    expect(served().get('content-security-policy')).toBe('frame-ancestors https:');
  });

  it('varies by Referer and is never cached', () => {
    const h = served('https://evil.example/');
    expect(h.get('vary')).toBe('Referer');
    expect(h.get('cache-control')).toBe('private, no-store');
  });

  it('other paths keep refusing framing', () => {
    const h = served('https://ammora.org/', '/EMBED/zgtf819e');
    expect(h.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(h.get('x-frame-options')).toBe('DENY');
  });
});

describe('restricted mode cards', () => {
  const none = parseExclude('').exclude;
  const wrapOnly = { ...EMBED_META, stages: [EMBED_META.stages![0]] } as CallGetResponse;

  it('keeps a card whose every block is recipient-safe, refuses one that pays a creator address', () => {
    expect(isEmbeddable({ shortId: 'wrap1234', legacy: false, meta: wrapOnly }, none, true)).toEqual({ ok: true });
    expect(isEmbeddable({ shortId: 'zgtf819e', legacy: false, meta: EMBED_META }, none, true)).toEqual({ ok: false, reason: 'recipient-unsafe' });
    expect(isEmbeddable({ shortId: 'zgtf819e', legacy: false, meta: EMBED_META }, none, false)).toEqual({ ok: true });
  });

  it('an unknown block is never safe, and the base rules still apply first', () => {
    const odd = { ...wrapOnly, stages: [{ ...wrapOnly.stages![0], blockId: 'nobody.knows' }] } as CallGetResponse;
    expect(restrictedSafety(odd).safe).toBe(false);
    expect(isEmbeddable({ shortId: 'wrap1234', legacy: true, meta: wrapOnly }, none, true)).toEqual({ ok: false, reason: 'unsigned' });
    expect(isEmbeddable({ shortId: 'wrap1234', legacy: false, meta: wrapOnly }, parseExclude('0x18c9bc617ae03be5d877e49598c1485ae28eac18').exclude, true))
      .toEqual({ ok: false, reason: 'excluded-creator' });
  });
});

describe('embed snippet', () => {
  it('escapes the title and validates the short id', () => {
    const s = embedSnippet({ origin: 'https://jebi.app/b/x', shortId: 'zgtf819e', title: `"><script>alert('x')</script>&` })!;
    expect(s).toBe(`<iframe src="https://jebi.app/embed/zgtf819e" title="JEBI card: &quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&amp;" width="100%" height="${EMBED_HEIGHT}" style="max-width:500px;border:0;border-radius:24px;color-scheme:light" loading="lazy"></iframe>`);
    for (const bad of ['ZGTF819E', 'zg', 'zgtf819e/../x', 'zgtf"819e', 'a'.repeat(17)]) expect(embedSnippet({ origin: 'https://jebi.app', shortId: bad, title: 't' })).toBeNull();
    expect(embedSnippet({ origin: 'not a url', shortId: 'zgtf819e', title: 't' })).toBeNull();
    expect(escapeAttr(`<&"'>`)).toBe('&lt;&amp;&quot;&#39;&gt;');
  });

  it('adds a valid partner slug only', () => {
    expect(embedSnippet({ origin: 'https://jebi.app', shortId: 'zgtf819e', title: 't', partner: 'ammora' })).toContain('src="https://jebi.app/embed/zgtf819e?partner=ammora"');
    expect(embedSnippet({ origin: 'https://jebi.app', shortId: 'zgtf819e', title: 't', partner: 'X"y' })).toContain('src="https://jebi.app/embed/zgtf819e"');
  });
});
