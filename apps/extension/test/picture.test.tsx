import { beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { BakCard, THUMBS } from '@jebi/ui';
import { timelinePicture } from '../utils/picture';
import { hostOrigins } from '../utils/hosts';

const MARK = 'data:image/svg+xml;utf8,mark';
const ORIGINS = hostOrigins(['www.jebi.app', 'localhost:3310']);
const UPLOAD = 'https://www.jebi.app/api/images/Ab3dEf6hIj9kLm2n';
const DATA = 'data:image/webp;base64,UklGRg==';
const meta = {
  icon: '', title: 'Card', description: 'd', label: 'Run',
  links: { calls: [{ href: '/api/calls/x', label: 'Run', parameters: [] }] },
  creator: { address: '0x1111111111111111111111111111111111111111' as const, dojang: { verified: true, source: 'upbit' as const } },
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

/** Renders the compact timeline card exactly as runner.tsx wires it. */
function timelineCard(icon: string, fetched: string) {
  const p = timelinePicture(icon, fetched, MARK, ORIGINS);
  const container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    createRoot(container).render(<BakCard meta={{ ...meta, icon: p.icon }} picture={p.picture} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
  });
  const root = container.querySelector('.jebi-bak') as HTMLElement;
  return { p, root, src: container.querySelector('.jebi-bak__ph')!.getAttribute('src'), smallIcon: container.querySelector('[data-testid="bak-icon"]') };
}

describe('the compact timeline card picture', () => {
  it('a preset-picked card shows the embedded house thumbnail with no fetch', () => {
    const t = timelineCard('https://www.jebi.app/img/cards/stamp.jpg', MARK);
    expect(t.p.fetchUrl).toBeUndefined();
    expect(t.src).toBe(THUMBS.stamp);
    expect(t.root.getAttribute('data-picture')).toBe('preset');
    expect(t.root.classList.contains('jebi-bak--compact')).toBe(true);
    expect(t.smallIcon).toBeNull();
  });
  it('an upload-picked card fetches through the worker and shows the data: URL full-bleed', () => {
    const loading = timelineCard(UPLOAD, MARK);
    expect(loading.p.fetchUrl).toBe(UPLOAD);
    expect(loading.src).toBe(THUMBS.chain); // the call type's photograph until it arrives
    const t = timelineCard(UPLOAD, DATA);
    expect(t.src).toBe(DATA);
    expect(t.smallIcon).toBeNull();
  });
  it('a taken-down upload (the worker fetch fails → mark) keeps the call-type photograph', () => {
    const t = timelineCard(UPLOAD, MARK);
    expect(t.root.getAttribute('data-picture')).toBe('type');
  });
  it('a foreign icon stays the small creator icon', () => {
    const t = timelineCard('https://x.test/i.png', 'data:image/png;base64,AAAA');
    expect(t.src).toBe(THUMBS.chain);
    expect(t.smallIcon?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
  });
});
