/** Card embeds: the env parsing, the attribution check, isEmbeddable and the claim's `via`. */
import { describe, it, expect } from 'vitest';
import type { CallGetResponse } from '@jebi/core';
import {
  attributedPartner, EMBED_PATH_RE, embedEnv, frameAncestors, isClaimVia, isPartnerOrigin, parseExclude, parsePartners, parseSlugList,
} from '../src/lib/embed-partners';
import { isEmbeddable } from '../src/lib/card-page';
import { EMBED_META } from './fixtures/embed-meta';

describe('JEBI_EMBED_PARTNERS', () => {
  it('accepts several origins per slug and several slugs', () => {
    const { partners, problems } = parsePartners('ammora=https://ammora.org https://www.ammora.org, demo=https://demo.example:8443', true);
    expect(problems).toEqual([]);
    expect([...partners.entries()]).toEqual([
      ['ammora', ['https://ammora.org', 'https://www.ammora.org']],
      ['demo', ['https://demo.example:8443']],
    ]);
    expect(frameAncestors(partners)).toBe('frame-ancestors https://ammora.org https://www.ammora.org https://demo.example:8443');
  });

  it('empty means no framing', () => {
    expect(frameAncestors(parsePartners(undefined, true).partners)).toBe("frame-ancestors 'none'");
    expect(frameAncestors(parsePartners('  ', true).partners)).toBe("frame-ancestors 'none'");
  });

  it.each([
    ['*', 'a=*'],
    ['a wildcard host', 'a=https://*.ammora.org'],
    ['a path', 'a1=https://ammora.org/page'],
    ['a trailing slash', 'a1=https://ammora.org/'],
    ['http in production', 'a1=http://ammora.org'],
    ['localhost in production', 'a1=http://localhost:4173'],
    ['a quote', "a1=https://ammora.org'"],
    ['a semicolon', 'a1=https://ammora.org;script-src'],
    ['a non-ASCII host', 'a1=https://ämmora.org'],
    ['a bad slug', 'Ammora=https://ammora.org'],
    ['a one-letter slug', 'a=https://ammora.org'],
    ['no origin', 'ammora'],
    ['a scheme only', 'ammora=https:'],
  ])('one bad entry (%s) turns framing off entirely', (_what, raw) => {
    const { partners, problems } = parsePartners(`good=https://good.example,${raw}`, true);
    expect(problems.length).toBeGreaterThan(0);
    expect(partners.size).toBe(0);
  });

  it('plain http only for localhost and 127.0.0.1, and only outside production', () => {
    expect(isPartnerOrigin('http://localhost:4173', false)).toBe(true);
    expect(isPartnerOrigin('http://127.0.0.1:4174', false)).toBe(true);
    expect(isPartnerOrigin('http://example.com', false)).toBe(false);
    expect(isPartnerOrigin('http://localhost:4173', true)).toBe(false);
    expect(isPartnerOrigin('https://ammora.org', true)).toBe(true);
  });

  it('a production server allows a loopback partner only with the dev-only JEBI_EMBED_ALLOW_LOOPBACK=true', () => {
    const local = { NODE_ENV: 'production', JEBI_EMBED_PARTNERS: 'demo=http://localhost:4173' };
    expect(embedEnv(local).partners.size).toBe(0);
    expect(embedEnv({ ...local, NEXT_PUBLIC_BASE_URL: 'http://localhost:3124' }).partners.size).toBe(0);
    expect(embedEnv({ ...local, JEBI_EMBED_ALLOW_LOOPBACK: '1' }).partners.size).toBe(0);
    expect(embedEnv({ ...local, JEBI_EMBED_ALLOW_LOOPBACK: 'true' }).partners.get('demo')).toEqual(['http://localhost:4173']);
  });

  it('origins are compared and sent lowercased', () => {
    const { partners, problems } = parsePartners('ammora=HTTPS://Ammora.ORG https://WWW.ammora.org', true);
    expect(problems).toEqual([]);
    expect(partners.get('ammora')).toEqual(['https://ammora.org', 'https://www.ammora.org']);
  });

  it('the framable path is exactly /embed/<shortId>', () => {
    expect(EMBED_PATH_RE.test('/embed/zgtf819e')).toBe(true);
    for (const p of ['/EMBED/zgtf819e', '/Embed/zgtf819e', '/embed/ZGTF819E', '/embed/a/b', '/embed%2Fzgtf819e', '/embed/zgtf819e/', '/embed/abc', '/embed', '/b/zgtf819e']) {
      expect(EMBED_PATH_RE.test(p)).toBe(false);
    }
  });

  it('embedEnv reads all three variables and follows a change', () => {
    const a = embedEnv({ NODE_ENV: 'production', JEBI_EMBED_PARTNERS: 'ammora=https://ammora.org', JEBI_EMBED_SPONSOR: 'ammora bad_slug', JEBI_EMBED_EXCLUDE: 'abcd1234' });
    expect(a.partners.get('ammora')).toEqual(['https://ammora.org']);
    expect(a.sponsor).toEqual(['ammora']);
    expect(a.problems).toEqual([expect.stringContaining('JEBI_EMBED_SPONSOR')]);
    const b = embedEnv({ NODE_ENV: 'production' });
    expect(b.partners.size).toBe(0);
    expect(b.sponsor).toEqual([]);
  });
});

describe('JEBI_EMBED_SPONSOR and JEBI_EMBED_EXCLUDE', () => {
  it('sponsor takes slugs only', () => {
    expect(parseSlugList('ammora, demo-2 X!').slugs).toEqual(['ammora', 'demo-2']);
  });

  it('exclude takes short ids and creator addresses (lowercased)', () => {
    const { exclude, problems } = parseExclude('zgtf819e 0x18c9bC617aE03be5D877e49598c1485AE28EaC18,not-an-id!');
    expect([...exclude.ids]).toEqual(['zgtf819e']);
    expect([...exclude.creators]).toEqual(['0x18c9bc617ae03be5d877e49598c1485ae28eac18']);
    expect(problems).toHaveLength(1);
  });
});

describe('attribution', () => {
  const partners = parsePartners('ammora=https://ammora.org https://www.ammora.org', true).partners;
  const ok = { partner: 'ammora', fetchDest: 'iframe', referer: 'https://www.ammora.org/some/page?x=1' };

  it('keeps a configured slug framed from one of its origins', () => {
    expect(attributedPartner(ok, partners)).toBe('ammora');
  });

  it.each([
    ['an unknown slug', { ...ok, partner: 'other' }],
    ['a malformed slug', { ...ok, partner: 'Ammora"' }],
    ['a top-level load', { ...ok, fetchDest: 'document' }],
    ['no referer', { ...ok, referer: null }],
    ['another origin', { ...ok, referer: 'https://evil.example/' }],
    ['a look-alike origin', { ...ok, referer: 'https://ammora.org.evil.example/' }],
  ])('logs null for %s', (_what, input) => {
    expect(attributedPartner(input, partners)).toBeNull();
  });
});

describe('isEmbeddable', () => {
  const none = parseExclude('').exclude;
  const card = { shortId: 'zgtf819e', legacy: false, meta: EMBED_META };
  const meta = (patch: Partial<CallGetResponse>) => ({ ...card, meta: { ...EMBED_META, ...patch } as CallGetResponse });

  it('a signed card by a Dojang-verified creator with registry blocks is embeddable', () => {
    expect(isEmbeddable(card, none)).toEqual({ ok: true });
  });

  it.each([
    ['unsigned', { ...card, legacy: true }],
    ['creator-unverified', meta({ creator: { ...EMBED_META.creator, dojang: { verified: false, source: null } } })],
    ['block-unregistered', meta({ trust: { ...EMBED_META.trust!, blocksVerified: false }, stages: EMBED_META.stages!.map((s, i) => (i === 1 ? { ...s, projectVerified: false } : s)) })],
    ['no-steps', meta({ stages: [] })],
  ])('refuses %s', (reason, input) => {
    expect(isEmbeddable(input, none)).toEqual({ ok: false, reason });
  });

  it('refuses an excluded short id and an excluded creator', () => {
    expect(isEmbeddable(card, parseExclude('zgtf819e').exclude)).toEqual({ ok: false, reason: 'excluded-card' });
    expect(isEmbeddable(card, parseExclude('0x18C9BC617AE03BE5D877E49598C1485AE28EAC18').exclude)).toEqual({ ok: false, reason: 'excluded-creator' });
  });
});

describe('claim via', () => {
  it('accepts embed and embed:<slug> only', () => {
    expect(isClaimVia('embed')).toBe(true);
    expect(isClaimVia('embed:ammora')).toBe(true);
    for (const bad of ['', 'embed:', 'embed:A', 'embedx', 'web', 'embed:ammora\n', 42, null]) expect(isClaimVia(bad)).toBe(false);
  });
});
