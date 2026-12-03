import { describe, it, expect } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { BakCard } from '../src/BakCard';
import { THUMBS } from '../src/thumbs';
import { PRESETS, imageOrigins, isJebiPicture, jebiPicture, presetUrl } from '../src/picture';

const ID = 'Ab3dEf6hIj9kLm2n';
const meta = {
  icon: 'https://x.test/i.png', title: 'Send me ETH', description: 'demo card', label: 'Send',
  links: { calls: [{ href: '/api/calls/x', label: 'Send', parameters: [] }] },
  creator: { address: '0x1111111111111111111111111111111111111111' as const, dojang: { verified: true, source: 'upbit' as const } },
};
const card = (icon: string, extra: Record<string, unknown> = {}) =>
  render(<BakCard meta={{ ...meta, icon }} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} variant="full" pictureBase="/img/cards" {...extra} />);
const root = (c: HTMLElement) => c.querySelector('.jebi-bak') as HTMLElement;
const photo = (c: HTMLElement) => c.querySelector('.jebi-bak__ph')!.getAttribute('src');

describe('picture rule', () => {
  it('recognises presets and uploads on the JEBI origins and the page origin', () => {
    expect(jebiPicture('https://www.jebi.app/img/cards/stamp.jpg')).toEqual({ kind: 'preset', name: 'stamp' });
    expect(jebiPicture('https://jebi.app/img/cards/seed.jpg')).toEqual({ kind: 'preset', name: 'seed' });
    expect(jebiPicture(`https://jebi-app.onrender.com/api/images/${ID}`)).toEqual({ kind: 'upload', id: ID });
    expect(jebiPicture(`${window.location.origin}/api/images/${ID}`)).toEqual({ kind: 'upload', id: ID });
    expect(jebiPicture(`https://staging.example/img/cards/mint.jpg`, ['https://staging.example'])).toEqual({ kind: 'preset', name: 'mint' });
    expect(imageOrigins(['https://staging.example/a/b'])).toContain('https://staging.example');
    expect(presetUrl('https://www.jebi.app/', 'tip')).toBe('https://www.jebi.app/img/cards/tip.jpg');
    for (const p of PRESETS) expect(THUMBS[p], p).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('rejects foreign hosts, unknown presets, other paths, queries, credentials and bad ids', () => {
    for (const u of [
      `https://evil.example/api/images/${ID}`, 'https://evil.example/img/cards/tip.jpg',
      `https://jebi.app.evil.example/api/images/${ID}`, `http://jebi.app/api/images/${ID}`,
      'https://jebi.app/img/cards/hero.jpg', 'https://jebi.app/img/cards/tip.png', 'https://jebi.app/img/cards/../tip.jpg',
      'https://jebi.app/img/cards/tip.jpg?v=2', `https://jebi.app/api/images/${ID}#f`, `https://u:p@jebi.app/api/images/${ID}`,
      `https://jebi.app/api/images/${ID}/x`, 'https://jebi.app/api/images/short', 'https://jebi.app/card-icon.png',
      'data:image/webp;base64,AAAA', `/api/images/${ID}`, '',
    ]) expect(isJebiPicture(u), u).toBe(false);
    expect(isJebiPicture(undefined)).toBe(false);
  });

  it('a preset icon picks that house photograph (site file, embedded thumbnail behind) and no small icon', () => {
    const { container, queryByTestId } = card('https://www.jebi.app/img/cards/stamp.jpg');
    expect(root(container).getAttribute('data-picture')).toBe('preset');
    expect(photo(container)).toBe('/img/cards/stamp.jpg');
    expect(root(container).style.backgroundImage).toBe('');
    expect((container.querySelector('.jebi-bak__ph') as HTMLElement).style.backgroundImage).toContain(THUMBS.stamp.slice(0, 40));
    expect(queryByTestId('bak-icon')).toBeNull();
  });

  it('without a pictureBase (inside X) a preset uses the embedded thumbnail: no network, no CSP issue', () => {
    const { container } = render(<BakCard meta={{ ...meta, icon: 'https://www.jebi.app/img/cards/seed.jpg' }} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(photo(container)).toBe(THUMBS.seed);
  });

  it('an upload icon fills the card on the ink ground and is not repeated as the small icon', () => {
    const icon = `https://www.jebi.app/api/images/${ID}`;
    const { container, queryByTestId } = card(icon);
    expect(root(container).getAttribute('data-picture')).toBe('upload');
    expect(root(container).style.backgroundImage).toBe('');
    expect((container.querySelector('.jebi-bak__ph') as HTMLElement).style.backgroundImage).toBe('');
    expect(photo(container)).toBe(icon);
    expect(queryByTestId('bak-icon')).toBeNull();
  });

  it('a taken-down (failing) upload falls back to the call-type photograph', () => {
    const { container } = card(`https://jebi.app/api/images/${ID}`);
    fireEvent.error(container.querySelector('.jebi-bak__ph')!);
    expect(photo(container)).toBe('/img/cards/tip.jpg');
    expect(root(container).getAttribute('data-picture')).toBe('type');
  });

  it('a house photograph that cannot load leaves the embedded thumbnail in the photograph box', () => {
    const { container, queryByTestId, getByTestId } = card('https://www.jebi.app/img/cards/stamp.jpg');
    fireEvent.error(container.querySelector('.jebi-bak__ph')!);
    expect(queryByTestId('bak-photo')).toBeNull();
    expect(getByTestId('bak-thumb').style.backgroundImage).toContain(THUMBS.stamp.slice(0, 40));
    expect(root(container).style.backgroundImage).toBe('');
  });

  it('a foreign icon keeps today: call-type photograph plus the small creator icon', () => {
    const { container, getByTestId } = card('https://x.test/i.png');
    expect(root(container).getAttribute('data-picture')).toBe('type');
    expect(photo(container)).toBe('/img/cards/tip.jpg');
    expect(getByTestId('bak-icon')).toBeTruthy();
  });

  it('an explicit picture prop wins (the extension passes the fetched upload as a data: URL)', () => {
    const { container } = card(`https://jebi.app/api/images/${ID}`, { picture: 'data:image/webp;base64,AAAA' });
    expect(photo(container)).toBe('data:image/webp;base64,AAAA');
    expect(root(container).getAttribute('data-picture')).toBe('custom');
  });
});
