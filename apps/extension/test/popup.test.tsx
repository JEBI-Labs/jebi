import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Popup, type PopupProps } from '../entrypoints/popup/Popup';
import { freshAccount, type NotifyState, type RunItem } from '../utils/notify';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const NOW = Date.parse('2026-12-03T10:05:00.000Z');
const item = (n: number, moi: number, bonus = 0, isNew = true): RunItem => ({
  id: `0x${n.toString(16).padStart(64, '0')}`, shortId: `card000${n}`, title: `Card ${n}`, moi, bonus,
  createdAt: new Date(NOW - n * 60_000).toISOString(), new: isNew,
});
const withAccount = (patch: Partial<ReturnType<typeof freshAccount>>): NotifyState => ({
  current: A, byAccount: { [A]: { ...freshAccount(NOW), lastOkAt: NOW - 30_000, ...patch } },
});

let root: Root | null = null;
let host: HTMLDivElement;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});

function render(state: NotifyState | null, over: Partial<PopupProps> = {}) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const props: PopupProps = { state, now: NOW, apiBase: 'https://jebi.app', onMarkRead: vi.fn(), onStop: vi.fn(), onStart: vi.fn(), ...over };
  act(() => root!.render(<Popup {...props} />));
  return { host, props };
}

const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === label)!;

describe('Popup states', () => {
  it('no wallet yet', () => {
    render({ current: null, byAccount: {} });
    expect(host.textContent).toContain('Connect a wallet on x.com and runs of your cards will show here.');
    expect(host.querySelector('a[href="https://x.com"]')?.textContent).toContain('Open x.com');
  });

  it('stopped: only Turn on', () => {
    const onStart = vi.fn();
    render({ ...withAccount({}), disabled: true }, { onStart });
    expect(host.textContent).toContain('Notifications are off.');
    act(() => button('Turn on').click());
    expect(onStart).toHaveBeenCalledOnce();
    expect(button('Mark all as read')).toBeUndefined();
  });

  it('loading before the first poll', () => {
    render(withAccount({ lastOkAt: 0 }));
    expect(host.querySelector('[data-testid="skeleton"]')).not.toBeNull();
  });

  it('empty', () => {
    render(withAccount({}));
    expect(host.textContent).toContain('No one has run your cards yet. Share a card on X to get your first run.');
    expect(button('Mark all as read').disabled).toBe(true);
  });

  it('lists runs with MOI from the API, the bonus tag, links and the unread dot', () => {
    const onMarkRead = vi.fn();
    render(withAccount({ unread: 2, items: [item(1, 25, 20), item(2, 5), item(3, 5, 0, false)] }), { onMarkRead });
    const rows = host.querySelectorAll('[data-testid="run-row"]');
    expect(rows).toHaveLength(3);
    expect(rows[0].getAttribute('href')).toBe('https://jebi.app/b/card0001');
    expect(rows[0].getAttribute('target')).toBe('_blank');
    expect(rows[0].textContent).toContain('Someone ran your card · +25 MOI');
    expect(rows[0].querySelector('time')!.textContent).toBe('1 minute ago');
    expect(rows[0].textContent).toContain('creation bonus');
    expect(rows[1].textContent).not.toContain('creation bonus');
    expect(host.querySelectorAll('[aria-label="Unread"]')).toHaveLength(2);
    expect(host.textContent).toContain('Most recent runs');
    expect(host.textContent).toContain('2 unread');
    expect(host.textContent).toContain('Opening this list does not mark runs as read.');
    expect(host.querySelector('[data-testid="zero-moi"]')).toBeNull();
    act(() => button('Mark all as read').click());
    expect(onMarkRead).toHaveBeenCalledOnce();
  });

  it('zero-MOI runs get the X-link callout', () => {
    render(withAccount({ unread: 1, items: [item(1, 0)] }));
    expect(host.querySelector('[data-testid="run-row"]')!.textContent).toContain('No MOI');
    const callout = host.querySelector('[data-testid="zero-moi"]')!;
    expect(callout.textContent).toContain('Some runs paid you no MOI: your wallet had not linked X when they ran, or a daily limit was reached.');
    expect(callout.querySelector('a')!.getAttribute('href')).toBe('https://jebi.app/points');
  });

  it('error keeps the stale list', () => {
    render(withAccount({ unread: 1, items: [item(1, 5)], failures: 2, lastErrorAt: NOW - 1000, lastOkAt: NOW - 3 * 3_600_000 }));
    expect(host.querySelector('[data-testid="runs-error"]')!.textContent).toBe("Couldn't reach jebi.app. Last checked 3 hours ago.");
    expect(host.querySelectorAll('[data-testid="run-row"]')).toHaveLength(1);
  });

  it('Stop notifications calls onStop', () => {
    const onStop = vi.fn();
    render(withAccount({}), { onStop });
    act(() => button('Stop notifications').click());
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('never says "action" or "blink" in any state', () => {
    const states: Array<NotifyState | null> = [
      null,
      { current: null, byAccount: {} },
      { ...withAccount({}), disabled: true },
      withAccount({ lastOkAt: 0 }),
      withAccount({}),
      withAccount({ unread: 1, items: [item(1, 0), item(2, 25, 20)], failures: 1, lastErrorAt: NOW }),
    ];
    for (const s of states) {
      render(s);
      const text = `${host.textContent} ${[...host.querySelectorAll('[aria-label],[title]')].map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''}`).join(' ')}`;
      expect(text).not.toMatch(/\b(action|blink)/i);
      act(() => root?.unmount());
      root = null;
      host.remove();
    }
  });
});
