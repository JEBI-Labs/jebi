import { describe, it, expect } from 'vitest';
import { extractShortId, isTcoHref, textMentionsHost } from '../utils/detect';

const HOSTS = ['jebi.link', 'localhost:3000'];

describe('extractShortId', () => {
  it('matches full display text', () => {
    expect(extractShortId('jebi.link/b/ab12cd34', HOSTS)).toBe('ab12cd34');
  });
  it('matches with scheme and trailing junk', () => {
    expect(extractShortId('https://jebi.link/b/ab12cd34?x=1', HOSTS)).toBe('ab12cd34');
  });
  it('returns null for truncated ids', () => {
    expect(extractShortId('jebi.link/b/ab12…', HOSTS)).toBeNull();
  });
  it('ignores other hosts', () => {
    expect(extractShortId('evil.com/b/ab12cd34', HOSTS)).toBeNull();
  });
});

describe('isTcoHref', () => {
  it('detects t.co wrappers', () => {
    expect(isTcoHref('https://t.co/AbC123')).toBe(true);
    expect(isTcoHref('https://jebi.link/b/x')).toBe(false);
  });
});

describe('textMentionsHost', () => {
  const TUNNEL_HOSTS = [...HOSTS, 'fish-surrounded-anybody-whom.trycloudflare.com'];

  it('matches when the full host is visible', () => {
    expect(textMentionsHost('jebi.link/b/ab12cd34', TUNNEL_HOSTS)).toBe(true);
  });
  it('matches a long host truncated mid-way by the X ellipsis', () => {
    expect(textMentionsHost('fish-surrounded-anybody-w…', TUNNEL_HOSTS)).toBe(true);
  });
  it('matches a truncated host with a scheme prefix', () => {
    expect(textMentionsHost('https://fish-surrounded-any…', TUNNEL_HOSTS)).toBe(true);
  });
  it('rejects prefixes shorter than 10 chars', () => {
    expect(textMentionsHost('fish-surr…', TUNNEL_HOSTS)).toBe(false);
  });
  it('rejects non-matching prefixes and untruncated other hosts', () => {
    expect(textMentionsHost('evil-tunnel-somewhere-el…', TUNNEL_HOSTS)).toBe(false);
    expect(textMentionsHost('evil.com/b/ab12cd34', TUNNEL_HOSTS)).toBe(false);
  });
});
