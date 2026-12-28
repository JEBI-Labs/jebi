import { useEffect, useRef, useState } from 'react';
import { buildTransferTx } from '@jebi/core';
import { isUserRejection } from '../../../utils/bridge';
import { explorerTxUrl, faucetsFor, GIWA_ID, shortAddress } from '../../../utils/chains';
import { postIntentUrl } from '../../../utils/hosts';
import { isInsufficientFunds, isNoWallet, parseRecipient, shortMessage } from '../../../utils/stages';
import { defaultTipMessage, TIP_PRESETS, tipShareText, validateEthAmount } from '../../../utils/tweet';
import { INSTALL_LINKS } from '../../../utils/wallets';
import { SITE } from '../config';
import { resolveName, type NameResolution } from '../names';
import { InsufficientFundsError, transferOnGiwa } from '../wallet';
import { Callout, Icon, PendingStrip, toast } from '../ui/kit';

type Step =
  | { kind: 'amount' }
  | { kind: 'message' }
  | { kind: 'wallet' }
  | { kind: 'pending'; hash: string; preconfirmed?: boolean }
  | { kind: 'done'; hash: string; amount: string };

/**
 * "Send MOI to @author", inline in the tweet menu: amount (presets or custom) and recipient →
 * optional message → wallet → receipt → share on X / explorer.
 */
export function SendMoi({ handle, resolution, onBack }: {
  handle: string;
  /** The author's .jebi resolution (undefined while it loads). */
  resolution: NameResolution | undefined;
  onBack: () => void;
}) {
  const [amount, setAmount] = useState<string>('');
  const [custom, setCustom] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [touchedRecipient, setTouchedRecipient] = useState(false);
  const [message, setMessage] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'amount' });
  const [error, setError] = useState<{ text: string; funds?: boolean; wallet?: boolean } | null>(null);
  const [fieldErr, setFieldErr] = useState<{ amount?: string; recipient?: string }>({});
  const firstRef = useRef<HTMLButtonElement>(null);

  const resolved = resolution?.status === 'resolved' ? resolution.address : null;
  // Prefill with the author's .jebi address until the user types their own.
  useEffect(() => {
    if (resolved && !touchedRecipient) setRecipient(resolved);
  }, [resolved, touchedRecipient]);
  useEffect(() => firstRef.current?.focus(), []);

  async function toMessage() {
    setError(null);
    const amountErr = validateEthAmount(amount);
    let recipientErr: string | undefined;
    const parsed = parseRecipient(recipient);
    if (parsed.kind === 'invalid') recipientErr = recipient.trim() ? parsed.reason : `Paste @${handle}'s address.`;
    setFieldErr({ amount: amountErr ?? undefined, recipient: recipientErr });
    if (amountErr || recipientErr) return;
    if (parsed.kind === 'name') {
      const res = await resolveName(parsed.name);
      if (res.status !== 'resolved') {
        setFieldErr({ recipient: res.status === 'unclaimed' ? `${parsed.display} has no .jebi name yet. Paste an address.` : res.message });
        return;
      }
      setRecipient(res.address);
    }
    if (!message) setMessage(defaultTipMessage(amount.trim()));
    setStep({ kind: 'message' });
  }

  async function send() {
    setError(null);
    const to = recipient.trim() as `0x${string}`;
    const amt = amount.trim();
    const tx = buildTransferTx({ recipient: to, token: null, amountEth: amt });
    setStep({ kind: 'wallet' });
    try {
      const { hash, outcome } = await transferOnGiwa(
        tx,
        (hash) => setStep({ kind: 'pending', hash }),
        (hash) => setStep({ kind: 'pending', hash, preconfirmed: true }),
      );
      if (outcome === 'success') {
        setStep({ kind: 'done', hash, amount: amt });
        toast({ tone: 'success', title: `Sent ${amt} ETH to @${handle}`, body: 'Block confirmed on GIWA Sepolia.' });
      }
      else {
        setStep({ kind: 'message' });
        setError({ text: outcome === 'reverted' ? 'The transfer reverted on-chain.' : 'Timed out waiting for confirmation. Check the explorer.' });
      }
    } catch (e) {
      setStep({ kind: 'message' });
      if (isUserRejection(e)) return;
      if (e instanceof InsufficientFundsError || isInsufficientFunds(e)) setError({ text: 'Not enough ETH on GIWA Sepolia.', funds: true });
      else if (isNoWallet(e)) setError({ text: 'No wallet found. JEBI works with MetaMask and OKX Wallet.', wallet: true });
      else setError({ text: shortMessage(e) });
    }
  }

  const header = (
    <div className="jt-send-head">
      <span className="jt-send-title">Send to @{handle}</span>
      <span className="jx-chip">GIWA Sepolia</span>
    </div>
  );

  if (step.kind === 'done') {
    return (
      <div className="jt-section" data-testid="moi-success">
        <p className="jt-ok" role="status"><Icon name="check" /> Sent {step.amount} ETH to @{handle} on GIWA Sepolia</p>
        <div className="jx-row jx-row--wrap" style={{ marginTop: 8 }}>
          <a className="jx-btn jx-btn--primary jx-btn--sm" href={postIntentUrl(tipShareText(message, step.amount, handle))}
            data-testid="moi-share">Share on X</a>
          <a className="jx-btn jx-btn--sm" href={explorerTxUrl(step.hash)} target="_blank" rel="noopener noreferrer">View on explorer <Icon name="open" size={12} /></a>
        </div>
      </div>
    );
  }

  if (step.kind !== 'amount') {
    const busy = step.kind === 'wallet' || step.kind === 'pending';
    return (
      <div className="jt-section" data-testid="moi-message">
        <p className="jt-send-title" style={{ margin: '0 0 8px' }}>Leave a message</p>
        <label className="jt-label" htmlFor="jt-msg">Message</label>
        <textarea id="jt-msg" className="jx-textarea" rows={3} value={message} disabled={busy} onChange={(e) => setMessage(e.target.value)} />
        <p className="jx-msg">Optional. It goes into the post if you share. Sending to {shortAddress(recipient)}.</p>
        {error && <ErrorNote error={error} />}
        <div className="jx-row" style={{ marginTop: 8 }}>
          <button type="button" className="jx-btn" disabled={busy} onClick={() => setStep({ kind: 'amount' })}>Back</button>
          <button type="button" className="jx-btn jx-btn--primary jx-grow" disabled={busy} onClick={() => void send()} data-testid="moi-send">
            {step.kind === 'wallet' ? 'Confirm in your wallet…' : step.kind === 'pending' ? 'Confirming…' : `Send ${amount.trim()} ETH`}
          </button>
        </div>
        {step.kind === 'pending' && <PendingStrip hash={step.hash} label="Waiting for GIWA Sepolia" preconfirmed={step.preconfirmed} />}
      </div>
    );
  }

  return (
    <div className="jt-section" data-testid="moi-amount">
      {header}
      <div className="jt-grid" role="group" aria-label="Amount">
        {TIP_PRESETS.map((p, i) => (
          <button key={p} ref={i === 0 ? firstRef : undefined} type="button" className="jt-amount"
            aria-pressed={!custom && amount === p} onClick={() => { setCustom(false); setAmount(p); setFieldErr((f) => ({ ...f, amount: undefined })); }}>
            {p} ETH
          </button>
        ))}
      </div>
      <button type="button" className="jt-amount jt-amount--custom" aria-pressed={custom} onClick={() => { setCustom(true); setAmount(''); }}>
        Custom
      </button>
      {custom && (
        <>
          <label className="jt-label" htmlFor="jt-amount">Amount (ETH)</label>
          <input id="jt-amount" className="jx-input jx-mono" inputMode="decimal" placeholder="0.01" value={amount} autoFocus
            aria-invalid={!!fieldErr.amount} onChange={(e) => { setAmount(e.target.value); setFieldErr((f) => ({ ...f, amount: undefined })); }} />
        </>
      )}
      {fieldErr.amount && <p className="jx-msg jx-msg--err" role="alert">{fieldErr.amount}</p>}
      <label className="jt-label" htmlFor="jt-recipient">Recipient</label>
      <input id="jt-recipient" className="jx-input jx-mono" value={recipient} autoComplete="off" spellCheck={false}
        placeholder={resolution === undefined ? 'Looking up a .jebi name…' : '0x… address'}
        aria-invalid={!!fieldErr.recipient}
        onChange={(e) => { setTouchedRecipient(true); setRecipient(e.target.value); setFieldErr((f) => ({ ...f, recipient: undefined })); }} />
      <p className={fieldErr.recipient ? 'jx-msg jx-msg--err' : 'jx-msg'} role={fieldErr.recipient ? 'alert' : undefined} data-testid="moi-recipient-hint">
        {fieldErr.recipient ??
          (resolved && recipient === resolved
            ? `@${handle}'s .jebi name`
            : resolution && resolution.status !== 'resolved'
              ? `@${handle} has no .jebi name yet. Paste their address.`
              : 'An address, a name.jebi or an @handle.')}
      </p>
      <div className="jx-row" style={{ marginTop: 10 }}>
        <button type="button" className="jx-btn jx-btn--ghost" onClick={onBack}>Back</button>
        <button type="button" className="jx-btn jx-btn--primary jx-grow" onClick={() => void toMessage()} data-testid="moi-continue">Continue</button>
      </div>
    </div>
  );
}

function ErrorNote({ error }: { error: { text: string; funds?: boolean; wallet?: boolean } }) {
  const links = [
    ...(error.funds ? faucetsFor(GIWA_ID).map((f) => ({ label: f.name, href: f.url })) : []),
    ...(error.wallet ? [...INSTALL_LINKS, { label: 'Setup guide', href: SITE.guide }] : []),
  ];
  return (
    <div style={{ marginTop: 8 }}>
      <Callout tone="danger" title={error.text} links={links} />
    </div>
  );
}
