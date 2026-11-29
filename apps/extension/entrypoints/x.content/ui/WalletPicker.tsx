import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import type { WalletInfo } from '../../../utils/wallets';
import { TOKENS } from '../theme';
import { usePicker } from '../wallet';
import { UI_CSS } from './css';
import { Icon } from './kit';

/**
 * The wallet picker: a small dialog that every "Connect wallet" opens when more than one wallet is
 * installed and none has been chosen (and the Me tab's "Change wallet"). MetaMask and OKX Wallet
 * are named first. One shadow root for the page, like the toasts.
 */

const PICKER_CSS = `
.jw-scrim { position: fixed; inset: 0; z-index: 2147483004; display: grid; place-items: center; padding: 16px;
  background: rgba(11, 10, 8, .6); animation: jx-fade .18s var(--jebi-ease) both; }
.jw-dialog { width: min(340px, 100%); padding: 18px 12px 12px; border-radius: 24px; background: var(--jebi-surface);
  box-shadow: inset 0 0 0 1px var(--jebi-line-strong); font: 400 14px/1.45 var(--jebi-font); color: var(--jebi-text);
  -webkit-font-smoothing: antialiased; animation: jx-pop-in var(--jebi-dur-base) var(--jebi-ease) both; }
.jw-title { margin: 0 8px; font-size: 16px; font-weight: 500; }
.jw-sub { margin: 4px 8px 12px; font-size: 13px; color: var(--jebi-muted); }
.jw-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.jw-row { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 12px; width: 100%; min-height: 52px; padding: 8px 10px;
  border-radius: 14px; cursor: pointer; transition: background-color var(--jebi-dur-fast) var(--jebi-ease); }
.jw-row:hover, .jw-row:focus-visible { background: rgba(245, 242, 234, .08); }
.jw-row:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: -2px; }
.jw-row:active { background: rgba(245, 242, 234, .12); }
.jw-icon { width: 32px; height: 32px; border-radius: 9px; flex: none; object-fit: cover; background: var(--jebi-raised);
  display: grid; place-items: center; font: 500 13px var(--jebi-font); color: var(--jebi-text); box-shadow: inset 0 0 0 1px var(--jebi-line); }
.jw-name { flex: 1; min-width: 0; }
.jw-name strong { display: block; font-weight: 500; }
.jw-name span { font-size: 12.5px; color: var(--jebi-faint); }
.jw-row .jx-ico { color: var(--jebi-text); }
.jw-cancel { all: unset; box-sizing: border-box; display: block; width: 100%; margin-top: 8px; height: 40px; text-align: center; border-radius: 12px;
  color: var(--jebi-muted); cursor: pointer; font: 500 13.5px/40px var(--jebi-font); }
.jw-cancel:hover { color: var(--jebi-text); background: rgba(245, 242, 234, .06); }
.jw-cancel:focus-visible { outline: 2px solid var(--jebi-focus); outline-offset: 2px; }
@keyframes jx-fade { from { opacity: 0; } }
`;

function WalletIcon({ w }: { w: WalletInfo }) {
  if (w.icon) return <img className="jw-icon" src={w.icon} alt="" />;
  return <span className="jw-icon" aria-hidden="true">{w.name.slice(0, 1)}</span>;
}

const hint = (w: WalletInfo) => (w.kind === 'metamask' ? 'Detected' : w.kind === 'okx' ? 'Detected' : 'Other wallet');

function Picker() {
  const req = usePicker();
  const listRef = useRef<HTMLUListElement>(null);
  const [opened, setOpened] = useState(0);

  useEffect(() => {
    if (!req) return;
    setOpened((n) => n + 1);
    requestAnimationFrame(() => {
      const rows = listRef.current?.querySelectorAll<HTMLElement>('.jw-row');
      const current = Array.from(rows ?? []).find((r) => r.getAttribute('aria-checked') === 'true');
      (current ?? rows?.[0])?.focus();
    });
  }, [req]);

  if (!req) return null;

  const onKey = (e: KeyboardEvent) => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>('.jw-row') ?? []);
    const i = rows.indexOf(e.target as HTMLElement);
    const go = (j: number) => {
      e.preventDefault();
      rows[(j + rows.length) % rows.length]?.focus();
    };
    if (e.key === 'Escape') {
      e.preventDefault();
      req.resolve(null);
    } else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(rows.length - 1);
  };

  return (
    <div className="jw-scrim" onPointerDown={(e) => e.target === e.currentTarget && req.resolve(null)} onKeyDown={onKey} key={opened}>
      <div className="jw-dialog" role="dialog" aria-modal="true" aria-labelledby="jw-title" data-testid="wallet-picker">
        <p className="jw-title" id="jw-title">Choose a wallet</p>
        <p className="jw-sub">JEBI remembers it. You can change it later under Me.</p>
        <ul className="jw-list" role="radiogroup" aria-labelledby="jw-title" ref={listRef}>
          {req.wallets.map((w) => (
            <li key={w.id}>
              <button type="button" className="jw-row" role="radio" aria-checked={w.id === req.current}
                onClick={() => req.resolve(w.id)} data-wallet={w.kind}>
                <WalletIcon w={w} />
                <span className="jw-name">
                  <strong>{w.name}</strong>
                  <span>{w.id === req.current ? 'In use' : hint(w)}</span>
                </span>
                {w.id === req.current && <Icon name="check" />}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="jw-cancel" onClick={() => req.resolve(null)}>Cancel</button>
      </div>
    </div>
  );
}

let host: HTMLElement | null = null;

export function mountWalletPicker(): void {
  if (host) return;
  host = document.createElement('div');
  host.dataset.jebiWalletPicker = '1';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = TOKENS + UI_CSS + PICKER_CSS;
  shadow.appendChild(style);
  const mount = document.createElement('div');
  shadow.appendChild(mount);
  for (const type of ['click', 'pointerdown', 'mousedown', 'keydown', 'keyup', 'keypress'] as const) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
  document.documentElement.appendChild(host);
  createRoot(mount).render(<Picker />);
}
