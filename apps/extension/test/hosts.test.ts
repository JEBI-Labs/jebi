import { describe, expect, it } from 'vitest';
import { cardHosts, cardLink, hostPermissionPatterns, normalizeHost, postIntentUrl, shareText } from '../utils/hosts';
import { extractShortId, textMentionsHost } from '../utils/detect';

describe('cardHosts', () => {
  it('puts the API host first and appends extra hosts', () => {
    expect(cardHosts('https://www.jebi.app', 'jebi.app,jebi.onrender.com')).toEqual([
      'www.jebi.app', 'jebi.app', 'jebi.onrender.com',
    ]);
  });
  it('defaults to localhost:3000 and tolerates a missing extra list', () => {
    expect(cardHosts(undefined, undefined)).toEqual(['localhost:3000']);
    expect(cardHosts('', '')).toEqual(['localhost:3000']);
  });
  it('normalises, de-duplicates and drops junk entries', () => {
    expect(cardHosts('https://www.jebi.app/', ' https://JEBI.app/b/x , www.jebi.app,, not a host ,jebi.onrender.com ')).toEqual([
      'www.jebi.app', 'jebi.app', 'jebi.onrender.com',
    ]);
  });
  it('falls back to the default when the API base is malformed', () => {
    expect(cardHosts('::nope', 'jebi.app')).toEqual(['localhost:3000', 'jebi.app']);
  });
  it('keeps ports', () => {
    expect(normalizeHost('localhost:3000')).toBe('localhost:3000');
    expect(normalizeHost('')).toBeNull();
  });
});

describe('production host permissions (the run badge adds none)', () => {
  it('stays the four JEBI hosts from deploy/env/extension.production.env.example', () => {
    const hosts = cardHosts('https://jebi.app', 'www.jebi.app,api.jebi.app,jebi-app.onrender.com');
    expect(hostPermissionPatterns(hosts)).toEqual([
      'https://jebi.app/*', 'https://www.jebi.app/*', 'https://api.jebi.app/*', 'https://jebi-app.onrender.com/*',
    ]);
  });
});

describe('hostPermissionPatterns', () => {
  it('uses https for public hosts and http for localhost, without ports', () => {
    expect(hostPermissionPatterns(['www.jebi.app', 'jebi.app', 'localhost:3000'])).toEqual([
      'https://www.jebi.app/*', 'https://jebi.app/*', 'http://localhost/*',
    ]);
  });
});

describe('detection across configured hosts', () => {
  const HOSTS = cardHosts('https://www.jebi.app', 'jebi.app,jebi.onrender.com');
  it('matches the link X displays (scheme and www stripped)', () => {
    expect(extractShortId('jebi.app/b/ab12cd34', HOSTS)).toBe('ab12cd34');
    expect(extractShortId('https://www.jebi.app/b/ab12cd34', HOSTS)).toBe('ab12cd34');
    expect(extractShortId('jebi.onrender.com/b/zz99yy88', HOSTS)).toBe('zz99yy88');
  });
  it('does not match a host that merely ends with a configured one', () => {
    expect(extractShortId('evil-jebi.app/b/ab12cd34', HOSTS)).toBeNull();
    expect(extractShortId('notjebi.app/b/ab12cd34', HOSTS)).toBeNull();
    expect(extractShortId('x.evil.jebi.app.co/b/ab12cd34', HOSTS)).toBeNull();
  });
  it('still refuses truncated ids', () => {
    expect(extractShortId('jebi.app/b/ab12…', HOSTS)).toBeNull();
  });
  it('flags a truncated Render host as worth resolving', () => {
    expect(textMentionsHost('jebi.onrender.co…', HOSTS)).toBe(true);
  });
});

describe('share helpers', () => {
  it('builds card links and the post intent', () => {
    expect(cardLink('https://www.jebi.app/', 'ab12cd34')).toBe('https://www.jebi.app/b/ab12cd34');
    const text = shareText('https://www.jebi.app/b/ab12cd34', 'Mint a GOURD');
    expect(text).toBe('Mint a GOURD — run it in one tap on JEBI https://www.jebi.app/b/ab12cd34');
    const url = new URL(postIntentUrl(text));
    expect(url.origin + url.pathname).toBe('https://x.com/intent/post');
    expect(url.searchParams.get('text')).toBe(text);
  });
});

describe('card pictures in the timeline', () => {
  it('the card hosts are the origins whose preset and upload icons become the card picture', async () => {
    const { hostOrigins } = await import('../utils/hosts');
    const { jebiPicture } = await import('@jebi/ui');
    const origins = hostOrigins(cardHosts('https://staging.jebi.test', 'localhost:3310'));
    expect(origins).toEqual(['https://staging.jebi.test', 'http://localhost:3310']);
    expect(jebiPicture('https://staging.jebi.test/api/images/Ab3dEf6hIj9kLm2n', origins)).toEqual({ kind: 'upload', id: 'Ab3dEf6hIj9kLm2n' });
    expect(jebiPicture('http://localhost:3310/img/cards/stamp.jpg', origins)).toEqual({ kind: 'preset', name: 'stamp' });
    // the production hosts are always allowed; anything else stays a small icon
    expect(jebiPicture('https://www.jebi.app/img/cards/seed.jpg', origins)).toEqual({ kind: 'preset', name: 'seed' });
    expect(jebiPicture('https://evil.test/api/images/Ab3dEf6hIj9kLm2n', origins)).toBeNull();
  });
});
