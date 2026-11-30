import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { installKeyGuard, ISLAND_ATTR, islandEditableTarget } from '../utils/keyguard';

/** A page shortcut listener the way X could register it: capture phase on document. */
function pageShortcuts() {
  const seen: string[] = [];
  const onKey = (e: KeyboardEvent) => {
    seen.push(e.key);
    // A shortcut handler that thinks the user is not typing swallows the key.
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  };
  document.addEventListener('keydown', onKey, true);
  return { seen, off: () => document.removeEventListener('keydown', onKey, true) };
}

function island(marked = true) {
  const host = document.createElement('div');
  if (marked) host.setAttribute(ISLAND_ATTR, '');
  const root = host.attachShadow({ mode: 'open' });
  const input = document.createElement('input');
  root.appendChild(input);
  document.body.appendChild(host);
  return { host, root, input };
}

const key = (k: string, init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, composed: true, ...init });

describe('key guard', () => {
  let page: ReturnType<typeof pageShortcuts>;
  beforeEach(() => {
    installKeyGuard(window); // once per page; later calls are no-ops
    page = pageShortcuts();
  });
  afterEach(() => {
    page.off();
    document.body.innerHTML = '';
  });

  it('installs once', () => {
    expect(installKeyGuard(window)).toBe(false);
  });

  it('keeps a typed "." in a card input away from the page and does not cancel it', () => {
    const { input } = island();
    const e = key('.');
    input.dispatchEvent(e);
    expect(page.seen).toEqual([]);
    expect(e.defaultPrevented).toBe(false);
  });

  it('our own handlers inside the shadow root still get the key (a copy that stays inside)', () => {
    const { root, input } = island();
    const inside: string[] = [];
    root.addEventListener('keydown', (ev) => inside.push((ev as KeyboardEvent).key));
    input.dispatchEvent(key('5'));
    expect(inside).toEqual(['5']);
    expect(page.seen).toEqual([]);
  });

  it('a handler inside that cancels the copy cancels the real keystroke', () => {
    const { root, input } = island();
    root.addEventListener('keydown', (ev) => ev.preventDefault());
    const e = key('x');
    input.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  });

  it('leaves Escape, modified keys, other islands and the page alone', () => {
    const { input } = island();
    input.dispatchEvent(key('Escape'));
    input.dispatchEvent(key('c', { ctrlKey: true }));
    const other = island(false);
    other.input.dispatchEvent(key('j'));
    const plain = document.createElement('input');
    document.body.appendChild(plain);
    plain.dispatchEvent(key('k'));
    expect(page.seen).toEqual(['Escape', 'c', 'j', 'k']);
  });

  it('a button inside an island is not a typing target', () => {
    const { root } = island();
    const b = document.createElement('button');
    root.appendChild(b);
    const e = key('l');
    expect(islandEditableTarget(e)).toBeNull();
    b.dispatchEvent(e);
    expect(page.seen).toEqual(['l']);
  });
});
