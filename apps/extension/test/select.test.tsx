import { describe, expect, it, beforeAll } from 'vitest';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Select } from '../entrypoints/x.content/ui/kit';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no layout; the listbox only asks for it.
  Element.prototype.scrollIntoView = function scrollIntoView() {};
});

const OPTIONS = [
  { value: '', label: 'All' },
  { value: 'bridge', label: 'Bridge' },
  { value: 'mint', label: 'Mint' },
  { value: 'swap', label: 'Swap' },
];

function Harness({ onValue }: { onValue: (v: string) => void }) {
  const [value, setValue] = useState('');
  return <Select id="cat" label="Category" value={value} options={OPTIONS} onChange={(v) => { setValue(v); onValue(v); }} />;
}

function key(el: Element, k: string) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  });
}

describe('Select (designed listbox)', () => {
  it('opens from the keyboard, moves with arrows/Home/End, chooses with Enter, closes with Esc', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    let last = '';
    const root = createRoot(host);
    act(() => root.render(<Harness onValue={(v) => (last = v)} />));
    const trigger = host.querySelector('button[role="combobox"]')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toContain('All');

    key(trigger, 'ArrowDown');
    const list = host.querySelector('[role="listbox"]')!;
    expect(list).toBeTruthy();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(list.getAttribute('aria-activedescendant')).toBe('cat-opt-0');

    key(list, 'ArrowDown');
    key(list, 'ArrowDown');
    expect(list.getAttribute('aria-activedescendant')).toBe('cat-opt-2');
    key(list, 'End');
    expect(list.getAttribute('aria-activedescendant')).toBe('cat-opt-3');
    key(list, 'Home');
    expect(list.getAttribute('aria-activedescendant')).toBe('cat-opt-0');
    key(list, 'ArrowUp'); // clamps at the top
    expect(list.getAttribute('aria-activedescendant')).toBe('cat-opt-0');
    key(list, 'm'); // type-ahead
    expect(list.getAttribute('aria-activedescendant')).toBe('cat-opt-2');
    key(list, 'Enter');
    expect(last).toBe('mint');
    await act(() => new Promise((r) => setTimeout(r, 150)));
    expect(host.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger.textContent).toContain('Mint');

    key(trigger, 'Enter');
    const again = host.querySelector('[role="listbox"]')!;
    expect(again.querySelector('[aria-selected="true"]')?.textContent).toBe('Mint');
    key(again, 'Escape');
    await act(() => new Promise((r) => setTimeout(r, 150)));
    expect(host.querySelector('[role="listbox"]')).toBeNull();
    expect(last).toBe('mint');
    act(() => root.unmount());
  });
});
