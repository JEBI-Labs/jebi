/**
 * Typing in a JEBI input on x.com must reach the input, never X's single-key shortcuts
 * ("." loads new posts, "j"/"k" move, "l" likes…).
 *
 * Our UI lives in shadow roots. Each host already stops key events in the bubble phase, which
 * keeps them from X's bubble listeners. But a listener X registers in the CAPTURE phase on
 * window or document runs before the event ever reaches our host, and it sees the event retargeted
 * to the host <div> (not an <input>), so its "is the user typing?" test says no: the shortcut runs
 * and may preventDefault the keystroke, which then never lands in the field.
 *
 * The guard: a capture listener on window, installed at document_start (before X's own scripts
 * run, so it is first in line). For a printable key (no Ctrl/Meta) whose real target
 * (composedPath()[0]) is an editable field inside one of our island shadow roots, it stops the
 * event right there, so no page listener sees it. Stopping propagation never cancels the default
 * action, so the character is still inserted and `input` (React's onChange) still fires. Our own
 * key handlers inside the shadow root get an identical copy dispatched on the field with
 * `composed: false`, so the copy cannot leave the shadow root (the page never sees it either); if
 * one of them cancels the copy, the real event is cancelled too. Escape, Tab, Enter, arrows and
 * shortcuts with modifiers are left alone, so the existing Esc-to-close listeners keep working.
 */

/** Marks a shadow host whose inputs the guard protects. */
export const ISLAND_ATTR = 'data-jebi-island';

const KEY_EVENTS = ['keydown', 'keypress', 'keyup'] as const;
const relayed = new WeakSet<Event>();

function isEditable(n: EventTarget | undefined): n is HTMLElement {
  if (!n || typeof (n as Element).tagName !== 'string') return false;
  const el = n as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'image', 'color', 'range'].includes(type);
  }
  return el.isContentEditable === true;
}

/** The editable field inside one of our islands that the event really targets, or null. */
export function islandEditableTarget(e: Event): HTMLElement | null {
  const path = e.composedPath();
  const first = path[0];
  if (!isEditable(first)) return null;
  for (const n of path) {
    const host = (n as ShadowRoot).host;
    if (n && (n as Node).nodeType === 11 && host && host.hasAttribute(ISLAND_ATTR)) return first;
  }
  return null;
}

/** A key that types a character and could be a page shortcut: one character, no Ctrl/Meta. */
export function isTypingKey(e: KeyboardEvent): boolean {
  return typeof e.key === 'string' && e.key.length === 1 && !e.ctrlKey && !e.metaKey;
}

export function guardKey(e: Event): void {
  if (relayed.has(e)) return;
  const k = e as KeyboardEvent;
  if (!isTypingKey(k)) return;
  const target = islandEditableTarget(e);
  if (!target) return;
  e.stopImmediatePropagation();
  const View = (target.ownerDocument?.defaultView ?? window) as Window & typeof globalThis;
  const copy = new View.KeyboardEvent(e.type, {
    key: k.key, code: k.code, location: k.location, repeat: k.repeat, isComposing: k.isComposing,
    ctrlKey: k.ctrlKey, shiftKey: k.shiftKey, altKey: k.altKey, metaKey: k.metaKey,
    bubbles: true, cancelable: true, composed: false,
  });
  relayed.add(copy);
  if (!target.dispatchEvent(copy)) e.preventDefault();
}

const FLAG = '__jebiKeyGuard';

/** Installs the guard once per page (both content scripts call it; the first one wins). */
export function installKeyGuard(win: Window = window): boolean {
  const w = win as Window & { [FLAG]?: boolean };
  if (w[FLAG]) return false;
  w[FLAG] = true;
  for (const type of KEY_EVENTS) win.addEventListener(type, guardKey, true);
  return true;
}
