import { useState, type ReactNode } from 'react';
import { isUserRejection } from '../../../utils/bridge';
import { INSTALL_LINKS } from '../../../utils/wallets';
import { copyText } from '../composer';
import { MARK_DATA_URI, SITE } from '../config';
import { connectWallet, useWallet } from '../wallet';
import { useIcon } from '../icons';
import { THUMBS, cardKindOf } from '@jebi/ui';
import type { StageSummary } from '@jebi/core';
import { Callout, Icon, toast } from '../ui/kit';

export { Mark, Tag, LockupDark } from '../ui/brand';

export function CloseIcon() {
  return <Icon name="close" />;
}

/** A card icon, fetched as a data: URL (see icons.ts); the JEBI mark when it cannot be shown. */
export function CardIcon({ src, className = 'jx-item__icon' }: { src: string; className?: string }) {
  const icon = useIcon(src);
  const [failed, setFailed] = useState(false);
  return <img className={className} src={failed ? MARK_DATA_URI : icon} alt="" onError={() => setFailed(true)} />;
}

/**
 * A card row's picture: the Rail photograph for its call type (embedded thumbnails from
 * packages/ui, so no request and no CSP exception), as on the site.
 */
export function CardThumb({ stages, title, className = 'jx-item__icon' }: {
  stages: StageSummary[]; title: string; className?: string;
}) {
  return <img className={className} src={THUMBS[cardKindOf(stages, title).picture]} alt="" width={44} height={44} />;
}

export function Field({ id, label, optional, error, hint, children }: {
  id: string; label: string; optional?: boolean; error?: string; hint?: string; children: ReactNode;
}) {
  return (
    <div className="jx-field">
      <label className="jx-label" htmlFor={id}>
        {label} {optional && <span>(optional)</span>}
      </label>
      {children}
      {(error || hint) && (
        <p id={`${id}-msg`} className={error ? 'jx-msg jx-msg--err' : 'jx-msg'} role={error ? 'alert' : undefined}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

export function CopyButton({ value, label = 'Copy link', className = 'jx-btn jx-btn--sm' }: {
  value: string; label?: string; className?: string;
}) {
  const [done, setDone] = useState<null | boolean>(null);
  return (
    <button
      type="button"
      className={className}
      onClick={async (e) => {
        e.stopPropagation();
        const ok = await copyText(value);
        setDone(ok);
        toast(ok ? { title: 'Link copied', tone: 'success', body: value } : { title: 'Could not copy the link', tone: 'error' });
        setTimeout(() => setDone(null), 1600);
      }}
    >
      <Icon name={done ? 'check' : 'copy'} size={14} />
      {done === true ? 'Copied' : done === false ? 'Copy failed' : label}
      <span className="jx-sr" aria-live="polite">{done ? 'Link copied' : ''}</span>
    </button>
  );
}

/** Wallet guidance: install a wallet, or connect (asking which one when there are several). Renders nothing once connected. */
export function WalletPrompt({ reason }: { reason: string }) {
  const wallet = useWallet();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (wallet.status === 'connected') return null;
  if (wallet.status === 'none') {
    return (
      <Callout tone="warn" title="No wallet found" testId="no-wallet"
        links={[...INSTALL_LINKS, { label: 'Setup guide', href: SITE.guide }]}>
        JEBI works with MetaMask and OKX Wallet. Install one, reload X, then come back here.
      </Callout>
    );
  }
  return (
    <div className="jx-box">
      <p className="jx-small jx-muted" style={{ margin: '0 0 8px' }}>{reason}</p>
      <button
        type="button"
        className="jx-btn jx-btn--primary"
        disabled={busy || wallet.status === 'checking'}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await connectWallet();
          } catch (e) {
            if (!isUserRejection(e)) setError(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {wallet.status === 'checking' ? 'Looking for a wallet…' : busy ? 'Check your wallet…' : 'Connect wallet'}
      </button>
      {error && <p className="jx-msg jx-msg--err" role="alert">{error}</p>}
    </div>
  );
}
