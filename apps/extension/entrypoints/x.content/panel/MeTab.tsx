import { useCallback, useEffect, useState } from 'react';
import { isUserRejection } from '../../../utils/bridge';
import { chainName, explorerAddressUrl, GIWA_ID, SEPOLIA_ID, shortAddress } from '../../../utils/chains';
import { api, apiError, dismissPinHint, isBackgroundError, notifyStatus } from '../../../utils/messages';
import { SITE } from '../config';
import { disconnectWallet, refreshWallet, switchChain, switchWallet, useWallet } from '../wallet';
import { CopyButton, WalletPrompt } from './common';
import { Callout, SkeletonRows } from '../ui/kit';

interface PointEvent { reason: string; points: number; txHash: string | null; shortId: string | null; createdAt: string }
interface PointsBody { account: string; total: number; eventCount: number; events: PointEvent[] }

const REASONS: Record<string, string> = {
  execute: 'You ran a card',
  creator_execute: 'Someone ran your card',
  card_create: 'First run of your card by someone else',
};

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function MeTab() {
  const wallet = useWallet();
  const account = wallet.status === 'connected' ? wallet.account : null;
  const [points, setPoints] = useState<PointsBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!account) return;
    setError(null);
    const res = await api<PointsBody>('GET', `/api/points?account=${account}&limit=10`);
    if (isBackgroundError(res)) return setError(res.error);
    if (!res.ok) return setError(apiError(res));
    setPoints(res.body);
  }, [account]);

  useEffect(() => {
    setPoints(null);
    void load();
  }, [load]);

  useEffect(() => {
    void refreshWallet();
  }, []);

  // One-time hint: the run badge is invisible until HEUNGBU is pinned (Chrome has no API to pin).
  const [pinHint, setPinHint] = useState(false);
  useEffect(() => {
    if (!account) return;
    let alive = true;
    void notifyStatus().then((res) => {
      if (alive && !isBackgroundError(res) && res?.showPinHint) setPinHint(true);
    });
    return () => {
      alive = false;
    };
  }, [account]);

  if (!account) {
    return (
      <div>
        <p className="jx-h">Your wallet</p>
        <WalletPrompt reason="Connect MetaMask or OKX Wallet to see your MOI points and run cards from X." />
        <p className="jx-small jx-muted">
          New here? The <a className="jx-link" href={SITE.guide} target="_blank" rel="noopener noreferrer">setup guide</a> walks
          through the wallet, GIWA Sepolia and the faucets.
        </p>
      </div>
    );
  }

  const onKnownChain = wallet.chainId === GIWA_ID || wallet.chainId === SEPOLIA_ID;
  return (
    <div data-testid="me-tab">
      {pinHint && (
        <div className="jx-box" data-testid="pin-hint">
          <Callout title="Pin HEUNGBU to see new runs of your cards on the toolbar.">
            <p>Open the puzzle-piece menu next to the address bar and pin HEUNGBU. The badge counts runs until you mark them read.</p>
          </Callout>
          <div className="jx-row" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="jx-btn jx-btn--sm jx-btn--ghost" onClick={() => {
              setPinHint(false);
              void dismissPinHint();
            }}>Got it</button>
          </div>
        </div>
      )}
      <div className="jx-box">
        <div className="jx-row">
          <span className="jx-dot jx-dot--on" aria-hidden="true" />
          <span className="jx-grow">
            <span className="jx-mono" style={{ color: 'var(--jebi-text)' }} title={account}>{shortAddress(account)}</span>
            <span className="jx-small jx-muted" style={{ display: 'block' }}>
              Connected{wallet.walletName ? ` · ${wallet.walletName}` : ''} · {chainName(wallet.chainId)}{!onKnownChain && wallet.chainId ? ' · not a JEBI network' : ''}
            </span>
          </span>
          <CopyButton value={account} label="Copy" />
        </div>
        <div className="jx-row jx-row--wrap" style={{ marginTop: 10 }}>
          {wallet.chainId !== GIWA_ID && (
            <button type="button" className="jx-btn jx-btn--sm" onClick={async () => {
              setSwitchError(null);
              try { await switchChain(GIWA_ID); } catch (e) { if (!isUserRejection(e)) setSwitchError((e as Error).message); }
            }}>
              Switch to GIWA Sepolia
            </button>
          )}
          {wallet.wallets.length > 1 && (
            <button type="button" className="jx-btn jx-btn--sm" data-testid="change-wallet" onClick={async () => {
              setSwitchError(null);
              try { await switchWallet(); } catch (e) { if (!isUserRejection(e)) setSwitchError((e as Error).message); }
            }}>
              Change wallet
            </button>
          )}
          <a className="jx-btn jx-btn--sm jx-btn--ghost" href={explorerAddressUrl(account)} target="_blank" rel="noopener noreferrer">Explorer</a>
          <button type="button" className="jx-btn jx-btn--sm jx-btn--ghost" onClick={() => void disconnectWallet()}>Disconnect</button>
        </div>
        {switchError && <p className="jx-msg jx-msg--err" role="alert">{switchError}</p>}
      </div>

      <div className="jx-box">
        <div className="jx-row">
          <div className="jx-stat jx-grow">
            <span className="jx-stat__value" data-testid="points-total">{points ? points.total.toLocaleString('en-US') : '–'}</span>
            <span className="jx-stat__label">MOI points{points ? ` · ${points.eventCount} events` : ''}</span>
          </div>
          <button type="button" className="jx-btn jx-btn--sm jx-btn--ghost" onClick={() => void load()}>Refresh</button>
        </div>
        {error && <p className="jx-msg jx-msg--err" role="alert">{error}</p>}
        <hr className="jx-sep" />
        <p className="jx-h">Recent</p>
        {!points && !error && <SkeletonRows count={2} compact />}
        {points && points.events.length === 0 && (
          <p className="jx-small jx-muted" style={{ margin: 0 }}>No points yet. Run a card (+10) or publish one (+20).</p>
        )}
        <ul className="jx-events">
          {points?.events.map((e, i) => (
            <li key={`${e.txHash ?? e.shortId}-${e.reason}-${i}`} className="jx-event">
              <span className="jx-grow">
                {REASONS[e.reason] ?? e.reason}
                <span className="jx-small jx-muted" style={{ display: 'block' }}>
                  {ago(e.createdAt)}
                  {e.shortId && (
                    <> · <a className="jx-link" href={SITE.card(e.shortId)} target="_blank" rel="noopener noreferrer">card</a></>
                  )}
                </span>
              </span>
              <span className="jx-event__pts">+{e.points}</span>
            </li>
          ))}
        </ul>
        <p style={{ margin: '10px 0 0' }}>
          <a className="jx-link" href={SITE.points} target="_blank" rel="noopener noreferrer">Points and leaderboard on the site</a>
        </p>
      </div>
    </div>
  );
}
