import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { chainName, shortAddress } from '../../../utils/chains';
import { NOTICE_CSS, TOKENS } from '../theme';
import { UI_CSS } from '../ui/css';
import { useWallet } from '../wallet';
import { CardsTab } from './CardsTab';
import { CloseIcon, LockupDark, Tag } from './common';
import { ComposeTab } from './ComposeTab';
import { MeTab } from './MeTab';
import { SendTab } from './SendTab';
import { PANEL_CSS } from './styles';
import { ISLAND_ATTR } from '../../../utils/keyguard';

/**
 * The general JEBI panel: a round launcher pinned bottom-right on x.com and the card-sized panel
 * it opens over X's right column, both inside one shadow root so X's stylesheet cannot reach
 * them (and ours cannot reach X). Per-tweet actions live in the tweet menu (../tweet/).
 */

const TABS = [
  { id: 'cards', label: 'Cards' },
  { id: 'compose', label: 'Compose' },
  { id: 'send', label: 'Send' },
  { id: 'me', label: 'Me' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const STORE_KEY = 'jebi-panel';

function readStore(): { open: boolean; tab: TabId } {
  try {
    const v = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? '{}');
    return { open: !!v.open, tab: TABS.some((t) => t.id === v.tab) ? v.tab : 'cards' };
  } catch {
    return { open: false, tab: 'cards' };
  }
}

function writeStore(v: { open: boolean; tab: TabId }) {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(v));
  } catch {
    /* storage blocked: the panel just starts closed next time */
  }
}

function App() {
  const initial = readStore();
  const [open, setOpen] = useState(initial.open);
  const [tab, setTab] = useState<TabId>(initial.tab);
  const [openCard, setOpenCard] = useState<string | null>(null);
  // Mounted tabs stay mounted so a half-filled Compose survives a look at Cards.
  const [visited, setVisited] = useState<Set<TabId>>(new Set([initial.tab]));
  const launcher = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const wallet = useWallet();

  useEffect(() => writeStore({ open, tab }), [open, tab]);

  const select = useCallback((id: TabId, focus = false) => {
    setTab(id);
    setVisited((v) => (v.has(id) ? v : new Set(v).add(id)));
    if (focus) tabRefs.current[id]?.focus();
  }, []);

  // Close plays the exit motion first (reduced motion makes it instant via CSS).
  const [leaving, setLeaving] = useState(false);
  const close = useCallback(() => {
    setLeaving(true);
    window.setTimeout(() => {
      setOpen(false);
      setLeaving(false);
    }, 160);
    requestAnimationFrame(() => launcher.current?.focus());
  }, []);

  useEffect(() => {
    if (open) requestAnimationFrame(() => tabRefs.current[tab]?.focus());
    // Only when opening: focusing on every tab change would steal focus from the arrow keys.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onPanelKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  const onTabKey = (e: KeyboardEvent, i: number) => {
    const n = TABS.length;
    const go = (j: number) => {
      e.preventDefault();
      select(TABS[(j + n) % n].id, true);
    };
    if (e.key === 'ArrowRight') go(i + 1);
    else if (e.key === 'ArrowLeft') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(n - 1);
  };

  const status =
    wallet.status === 'connected'
      ? `${shortAddress(wallet.account)} · ${chainName(wallet.chainId)}`
      : wallet.status === 'none'
        ? 'No wallet found'
        : wallet.status === 'checking'
          ? 'Looking for a wallet…'
          : 'Wallet not connected';

  return (
    <div className="jx-root">
      <button
        ref={launcher}
        type="button"
        className="jx-launcher"
        aria-label={open ? 'Close the JEBI panel' : 'Open the JEBI panel'}
        aria-expanded={open}
        aria-controls="jx-panel"
        title="JEBI"
        data-testid="jebi-launcher"
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Tag width={26} />
      </button>

      {open && (
        <aside id="jx-panel" className="jx-panel" role="dialog" aria-label="JEBI" aria-modal="false" onKeyDown={onPanelKey}
          data-testid="jebi-panel" data-leaving={leaving || undefined}>
          <header className="jx-head">
            <div className="jx-head__title">
              <div className="jx-head__name"><LockupDark height={18} /><span className="jx-head__net">GIWA Sepolia</span></div>
              <div className="jx-head__sub" data-testid="wallet-status">{status}</div>
            </div>
            <button type="button" className="jx-icon-btn" onClick={close} aria-label="Close panel (Esc)" title="Close (Esc)">
              <CloseIcon />
            </button>
          </header>
          <div className="jx-tabs" role="tablist" aria-label="JEBI sections">
            {TABS.map((t, i) => (
              <button
                key={t.id}
                ref={(el) => { tabRefs.current[t.id] = el; }}
                type="button"
                role="tab"
                id={`jx-tab-${t.id}`}
                className="jx-tab"
                aria-selected={tab === t.id}
                aria-controls={`jx-tabpanel-${t.id}`}
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => select(t.id)}
                onKeyDown={(e) => onTabKey(e, i)}
              >
                {t.label}
              </button>
            ))}
          </div>
          {TABS.map((t) =>
            visited.has(t.id) ? (
              <div
                key={t.id}
                className="jx-body"
                role="tabpanel"
                id={`jx-tabpanel-${t.id}`}
                aria-labelledby={`jx-tab-${t.id}`}
                hidden={tab !== t.id}
                style={tab !== t.id ? { display: 'none' } : undefined}
              >
                {t.id === 'cards' && <CardsTab openShortId={openCard} onOpened={() => setOpenCard(null)} />}
                {t.id === 'compose' && <ComposeTab />}
                {t.id === 'send' && <SendTab />}
                {t.id === 'me' && <MeTab />}
              </div>
            ) : null,
          )}
        </aside>
      )}
    </div>
  );
}

// Same containment as the timeline cards: clicks must not reach X's handlers, and keystrokes in
// our inputs must not trigger X's single-letter shortcuts.
const CONTAINED = ['click', 'auxclick', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup',
  'touchstart', 'touchend', 'keydown', 'keyup', 'keypress', 'wheel'] as const;

/** Mounts the launcher and panel once per page. */
export function mountPanel(): void {
  if (document.querySelector('[data-jebi-panel-host]')) return;
  const host = document.createElement('div');
  host.dataset.jebiPanelHost = '1';
  host.setAttribute(ISLAND_ATTR, '');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = TOKENS + UI_CSS + NOTICE_CSS + PANEL_CSS;
  shadow.appendChild(style);
  const mountPoint = document.createElement('div');
  shadow.appendChild(mountPoint);
  for (const type of CONTAINED) host.addEventListener(type, (e) => e.stopPropagation());
  document.documentElement.appendChild(host);
  createRoot(mountPoint).render(<App />);
}
