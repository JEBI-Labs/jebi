import type { ReactNode } from 'react';
import { shortAddress } from '../../utils/chains';
import { cardLink } from '../../utils/hosts';
import { relativeTime, type NotifyState, type RunItem } from '../../utils/notify';
import { Tag } from '../x.content/ui/brand';
import { Callout, Icon } from '../x.content/ui/kit';

/**
 * The toolbar popup: runs of the current wallet's cards. Presentational: entrypoints/popup/main.tsx
 * reads the state from storage and sends the button presses to the worker. Opening the popup
 * marks nothing read; only "Mark all as read" clears the badge.
 */

export interface PopupProps {
  /** null while storage is being read. */
  state: NotifyState | null;
  now: number;
  apiBase: string;
  onMarkRead: () => void;
  onStop: () => void;
  onStart: () => void;
}

function hostOf(base: string): string {
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
}

function Header({ account }: { account?: string | null }) {
  return (
    <header className="jp-head">
      <Tag width={26} />
      <h1 className="jp-title">Runs of your cards</h1>
      {account && <span className="jp-addr" title={account}>{shortAddress(account)}</span>}
    </header>
  );
}

function Skeleton() {
  return (
    <ul className="jp-list" aria-hidden="true" data-testid="skeleton">
      {[0, 1, 2].map((i) => (
        <li key={i} className="jx-skel-row jx-skel-row--popup">
          <span className="jx-skel-lines">
            <span className="jx-skel jx-skel--line" style={{ width: `${70 - i * 12}%` }} />
            <span className="jx-skel jx-skel--line jx-skel--short" />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Row({ item, now, apiBase }: { item: RunItem; now: number; apiBase: string }) {
  return (
    <li>
      <a className="jp-row" href={cardLink(apiBase, item.shortId)} target="_blank" rel="noopener noreferrer" data-testid="run-row">
        <span className="jp-row__main">
          <span className="jp-row__title">
            {/* Every row keeps the dot's slot, so titles align whether or not a run is unread. */}
            {item.new ? <span className="jp-dot" role="img" aria-label="Unread" /> : <span className="jp-dot jp-dot--off" aria-hidden="true" />}
            <span className="jp-ellipsis">{item.title || 'Untitled card'}</span>
            <time className="jp-time" dateTime={item.createdAt}>{relativeTime(item.createdAt, now)}</time>
          </span>
          <span className="jp-row__meta">
            <span className="jp-ellipsis">
              Someone ran your card
              {' · '}
              {item.moi > 0 ? <span className="jp-moi">+{item.moi} MOI</span> : 'No MOI'}
            </span>
            {item.bonus > 0 && <span className="jp-tag">creation bonus</span>}
          </span>
        </span>
        <span className="jp-row__open"><Icon name="open" /></span>
      </a>
    </li>
  );
}

function Message({ text, action }: { text: string; action: ReactNode }) {
  return (
    <div className="jp-message">
      <p>{text}</p>
      {action}
    </div>
  );
}

export function Popup({ state, now, apiBase, onMarkRead, onStop, onStart }: PopupProps) {
  if (!state) {
    return (
      <main className="jp">
        <Header />
        <div className="jp-body"><Skeleton /></div>
      </main>
    );
  }

  if (state.disabled) {
    return (
      <main className="jp" data-state="stopped">
        <Header account={state.current} />
        <div className="jp-body">
          <Message text="Notifications are off. HEUNGBU is not checking for runs of your cards." action={
            <button type="button" className="jp-btn jp-btn--primary" onClick={onStart}>Turn on</button>
          } />
        </div>
      </main>
    );
  }

  const acc = state.current ? state.byAccount[state.current] : undefined;
  if (!state.current || !acc) {
    return (
      <main className="jp" data-state="no-wallet">
        <Header />
        <div className="jp-body">
          <Message text="Connect a wallet on x.com and runs of your cards will show here." action={
            <a className="jp-btn jp-btn--primary" href="https://x.com" target="_blank" rel="noopener noreferrer">
              Open x.com <Icon name="open" />
            </a>
          } />
        </div>
      </main>
    );
  }

  const loading = acc.lastOkAt === 0 && acc.lastErrorAt === 0;
  const failed = acc.lastErrorAt > 0;
  const zeroMoi = acc.items.some((i) => i.moi === 0);
  const host = hostOf(apiBase);

  return (
    <main className="jp" data-state="runs">
      <Header account={state.current} />
      <div className="jp-body">
        {failed && (
          <Callout tone="warn" testId="runs-error" role="status">
            {acc.lastOkAt
              ? `Couldn't reach ${host}. Last checked ${relativeTime(acc.lastOkAt, now)}.`
              : `Couldn't reach ${host}. HEUNGBU will try again in a few minutes.`}
          </Callout>
        )}
        {loading && <Skeleton />}
        {!loading && acc.items.length === 0 && !failed && (
          <p className="jp-empty">No runs of your cards in the last 30 days.</p>
        )}
        {zeroMoi && (
          <Callout testId="zero-moi" links={[{ label: 'Points page', href: `${apiBase.replace(/\/+$/, '')}/points` }]}>
            Some runs paid you no MOI: your wallet had not linked X when they ran, or a daily limit was reached. Link X on the Points page.
          </Callout>
        )}
        {acc.items.length > 0 && (
          <>
            <div className="jp-label">
              <span>Most recent runs</span>
              <span className="jp-label__count">{acc.unread > 0 ? `${acc.unread} unread` : 'All read'}</span>
            </div>
            <ul className="jp-list" data-testid="runs">
              {acc.items.map((item) => <Row key={item.id} item={item} now={now} apiBase={apiBase} />)}
            </ul>
            <p className="jp-note">Opening this list does not mark runs as read.</p>
          </>
        )}
      </div>
      <footer className="jp-foot">
        <button type="button" className="jp-btn" disabled={acc.unread === 0} onClick={onMarkRead}>Mark all as read</button>
        <button type="button" className="jp-btn jp-btn--ghost" onClick={onStop}>Stop notifications</button>
      </footer>
    </main>
  );
}
