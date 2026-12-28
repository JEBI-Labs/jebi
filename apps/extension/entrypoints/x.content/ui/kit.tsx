import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { explorerTxUrl, GIWA_ID, shortAddress } from '../../../utils/chains';
import { TOKENS } from '../theme';
import { UI_CSS } from './css';

/**
 * The extension's port of the site's UI kit (apps/web/src/app/_components/ui): one icon set,
 * callouts, the designed Select, toasts, skeleton rows and the pending strip. Everything renders
 * inside our shadow roots; colours come from theme.ts tokens, layout from ./css.ts.
 */

// ---- icons: 16px grid, 1.5px round strokes, currentColor ---------------------------------

const PATHS = {
  'chevron-down': 'm4 6 4 4 4-4',
  'arrow-left': 'M10 3 5 8l5 5',
  open: 'M5 11l6-6M6 5h5v5',
  check: 'M3.5 8.5l3 3 6-7',
  close: 'M4 4l8 8M12 4l-8 8',
  search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM11 11l3 3',
  copy: 'M6 6V3.5A1.5 1.5 0 0 1 7.5 2h5A1.5 1.5 0 0 1 14 3.5v5A1.5 1.5 0 0 1 12.5 10H10M3.5 6h5A1.5 1.5 0 0 1 10 7.5v5A1.5 1.5 0 0 1 8.5 14h-5A1.5 1.5 0 0 1 2 12.5v-5A1.5 1.5 0 0 1 3.5 6Z',
  warn: 'M8 2.5l6 10.5H2L8 2.5ZM8 6.5v3M8 11.4v.1',
  alert: 'M8 5v3.5M8 11v.1M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12Z',
  info: 'M8 7.5V11M8 5v.1M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12Z',
  seed: 'M8 12.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z',
  plus: 'M8 3v10M3 8h10',
  up: 'M8 13V3M4 7l4-4 4 4',
  down: 'M8 3v10M4 9l4 4 4-4',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const solid = name === 'seed';
  return (
    <svg className="jx-ico" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill={solid ? 'currentColor' : 'none'} stroke={solid ? 'none' : 'currentColor'}
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Spinner() {
  return <span className="jx-spin" aria-hidden="true" />;
}

// ---- callout: always an icon and words, never colour alone -------------------------------

export type CalloutTone = 'neutral' | 'warn' | 'danger' | 'success';
const TONE_ICON: Record<CalloutTone, IconName> = { neutral: 'info', warn: 'warn', danger: 'alert', success: 'check' };

export function Callout({ tone = 'neutral', title, children, links, action, testId, role }: {
  tone?: CalloutTone;
  title?: ReactNode;
  children?: ReactNode;
  links?: Array<{ label: string; href: string }>;
  /** A button under the text (e.g. "Got it" on a one-time hint). */
  action?: ReactNode;
  testId?: string;
  role?: 'alert' | 'status' | 'note';
}) {
  return (
    <div className={`jx-callout jx-callout--${tone}`} data-testid={testId} role={role ?? (tone === 'danger' || tone === 'warn' ? 'alert' : undefined)}>
      <Icon name={TONE_ICON[tone]} />
      <div className="jx-callout__body">
        {title && <p className="jx-callout__title">{title}</p>}
        {children && <div className="jx-callout__text">{children}</div>}
        {links && links.length > 0 && (
          <p className="jx-callout__links">
            {links.map((l) => (
              <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">
                {l.label} <Icon name="open" size={12} />
              </a>
            ))}
          </p>
        )}
        {action && <div className="jx-callout__action">{action}</div>}
      </div>
    </div>
  );
}

// ---- pending strip ----------------------------------------------------------------------

/** "Waiting for GIWA Sepolia · 0xabcd…1234" (with the open icon) while a transaction confirms. */
export function PendingStrip({ hash, chainId = GIWA_ID, label = 'Waiting for the network', preconfirmed }: {
  hash: string; chainId?: number; label?: string; preconfirmed?: boolean;
}) {
  return (
    <p className="jx-pending" data-testid="pending-strip" role="status">
      <Spinner />
      <span>{preconfirmed ? 'Preconfirmed · waiting for the block to seal' : label}</span>
      <a href={explorerTxUrl(hash, chainId)} target="_blank" rel="noopener noreferrer" className="jx-hash">
        {shortAddress(hash)} <Icon name="open" size={12} />
      </a>
    </p>
  );
}

// ---- skeleton rows ------------------------------------------------------------------------

export function SkeletonRows({ count = 3, compact = false }: { count?: number; compact?: boolean }) {
  return (
    <ul className="jx-list" aria-hidden="true" data-testid="skeleton">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className={`jx-skel-row${compact ? ' jx-skel-row--compact' : ''}`}>
          <span className="jx-skel jx-skel--thumb" />
          <span className="jx-skel-lines">
            <span className="jx-skel jx-skel--line" style={{ width: `${72 - i * 9}%` }} />
            <span className="jx-skel jx-skel--line jx-skel--short" />
          </span>
        </li>
      ))}
    </ul>
  );
}

// ---- Select: the designed replacement for the native select -------------------------------

export interface SelectOption { value: string; label: string }

/**
 * A button that opens a listbox (port of the site's Select). Keyboard: Enter/Space/Up/Down open;
 * arrows, Home/End, PageUp/PageDown and type-ahead move; Enter/Space choose; Esc or Tab close.
 * Works inside a shadow root (no document.getElementById).
 */
/** The nearest scrolling ancestor's box (crossing shadow roots), or null for the viewport. */
function scrollArea(el: Element | null): DOMRect | null {
  let n: Node | null = el?.parentNode ?? null;
  while (n) {
    if (n instanceof Element) {
      const oy = getComputedStyle(n).overflowY;
      if (oy === 'auto' || oy === 'scroll') return n.getBoundingClientRect();
      n = n.parentNode;
    } else if (n instanceof ShadowRoot) n = n.host;
    else n = n.parentNode;
  }
  return null;
}

export function Select({ value, onChange, options, id, label, placeholder = 'Choose…', invalid, describedBy }: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  id: string;
  label?: string;
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = options[selectedIndex];

  const [side, setSide] = useState<'bottom' | 'top'>('bottom');
  const openMenu = useCallback((at?: number) => {
    // Open upward when the scroll area around the trigger (the panel's body) has no room below.
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const area = scrollArea(triggerRef.current);
      const bottom = Math.min(window.innerHeight, area?.bottom ?? Infinity);
      const top = Math.max(0, area?.top ?? 0);
      const want = Math.min(260, options.length * 40 + 12);
      setSide(bottom - rect.bottom < want + 8 && rect.top - top > bottom - rect.bottom ? 'top' : 'bottom');
    }
    setActive(at ?? Math.max(selectedIndex, 0));
    setClosing(false);
    setOpen(true);
  }, [options.length, selectedIndex]);

  const closeMenu = useCallback((refocus = true) => {
    setClosing(true);
    if (refocus) triggerRef.current?.focus();
    window.setTimeout(() => {
      setOpen(false);
      setClosing(false);
    }, 110);
  }, []);

  const choose = useCallback((i: number) => {
    const opt = options[i];
    if (opt) onChange(opt.value);
    closeMenu();
  }, [closeMenu, onChange, options]);

  useLayoutEffect(() => {
    if (open && !closing) listRef.current?.focus({ preventScroll: true });
  }, [open, closing]);

  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!e.composedPath().includes(rootRef.current as EventTarget)) closeMenu(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [closeMenu, open]);

  function typeAhead(key: string): number {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > 600 ? key : t.text + key;
    t.at = now;
    const q = t.text.toLowerCase();
    const from = t.text.length === 1 ? active + 1 : active;
    for (let n = 0; n < options.length; n++) {
      const i = (from + n) % options.length;
      if (options[i].label.toLowerCase().startsWith(q)) return i;
    }
    return -1;
  }

  function onTriggerKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openMenu();
    } else if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const i = typeAhead(e.key);
      if (i >= 0) onChange(options[i].value);
    }
  }

  function onListKey(e: React.KeyboardEvent) {
    const last = options.length - 1;
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); setActive((i) => Math.min(last, i + 1)); break;
      case 'ArrowUp': e.preventDefault(); setActive((i) => Math.max(0, i - 1)); break;
      case 'Home': case 'PageUp': e.preventDefault(); setActive(0); break;
      case 'End': case 'PageDown': e.preventDefault(); setActive(last); break;
      case 'Enter': case ' ': e.preventDefault(); choose(active); break;
      // Esc closes only the listbox, not the panel or menu around it.
      case 'Escape': e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); closeMenu(); break;
      case 'Tab': closeMenu(); break;
      default:
        if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const i = typeAhead(e.key);
          if (i >= 0) setActive(i);
        }
    }
  }

  return (
    <div className="jx-select" ref={rootRef} data-select-open={open && !closing ? 'true' : undefined}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="jx-select__trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open && !closing}
        aria-controls={`${id}-list`}
        aria-label={label ? `${label}: ${selected?.label ?? placeholder}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        data-placeholder={!selected}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={onTriggerKey}
      >
        <span className="jx-select__value">{selected?.label ?? placeholder}</span>
        <Icon name="chevron-down" />
      </button>
      {open && (
        <ul
          ref={listRef}
          id={`${id}-list`}
          role="listbox"
          tabIndex={-1}
          aria-label={label}
          aria-activedescendant={`${id}-opt-${active}`}
          className="jx-menu"
          data-side={side}
          data-closing={closing}
          onKeyDown={onListKey}
        >
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${id}-opt-${i}`}
              data-index={i}
              role="option"
              aria-selected={o.value === value}
              data-active={i === active}
              className="jx-menu__item"
              onPointerMove={() => setActive(i)}
              onClick={() => choose(i)}
            >
              <span>{o.label}</span>
              <Icon name="check" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- toasts: one region for the page, in its own shadow root -------------------------------

export interface ToastInput {
  title: string;
  body?: ReactNode;
  tone?: 'neutral' | 'success' | 'error' | 'points';
  duration?: number;
}
interface ToastItem extends ToastInput { id: number; leaving?: boolean }

let toasts: ToastItem[] = [];
let toastSeq = 0;
const toastListeners = new Set<() => void>();
const emitToasts = () => toastListeners.forEach((l) => l());

function dismissToast(id: number) {
  toasts = toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t));
  emitToasts();
  window.setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    emitToasts();
  }, 200);
}

/** Shows a toast (copied, published, sent, minted, points). */
export function toast(t: ToastInput): void {
  const id = ++toastSeq;
  toasts = [...toasts.slice(-3), { ...t, id }];
  emitToasts();
  window.setTimeout(() => dismissToast(id), t.duration ?? (t.tone === 'error' ? 7000 : 4000));
}

function Toasts() {
  const items = useSyncExternalStore((l) => {
    toastListeners.add(l);
    return () => toastListeners.delete(l);
  }, () => toasts);
  return (
    <div className="jx-toasts" role="region" aria-label="JEBI notifications">
      {items.map((t) => (
        <div key={t.id} className="jx-toast" data-tone={t.tone ?? 'neutral'} data-leaving={t.leaving}
          role={t.tone === 'error' ? 'alert' : 'status'} data-testid="toast">
          <Icon name={t.tone === 'error' ? 'alert' : t.tone === 'points' ? 'seed' : t.tone === 'success' ? 'check' : 'info'} />
          <div className="jx-toast__body">
            <p className="jx-toast__title">{t.title}</p>
            {t.body && <p className="jx-toast__text">{t.body}</p>}
          </div>
          <button type="button" className="jx-toast__close" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

let toastHost: HTMLElement | null = null;

export function mountToasts(): void {
  if (toastHost) return;
  toastHost = document.createElement('div');
  toastHost.dataset.jebiToasts = '1';
  const shadow = toastHost.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = TOKENS + UI_CSS;
  shadow.appendChild(style);
  const mount = document.createElement('div');
  shadow.appendChild(mount);
  for (const type of ['click', 'pointerdown', 'mousedown', 'keydown'] as const) toastHost.addEventListener(type, (e) => e.stopPropagation());
  document.documentElement.appendChild(toastHost);
  createRoot(mount).render(<Toasts />);
}
