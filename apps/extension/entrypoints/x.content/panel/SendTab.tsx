import { useState } from 'react';
import { buildTransferTx } from '@jebi/core';
import { isUserRejection } from '../../../utils/bridge';
import { explorerTxUrl, faucetsFor, GIWA_ID, shortAddress } from '../../../utils/chains';
import { isInsufficientFunds, parseRecipient, SEND_PRESETS, shortMessage } from '../../../utils/stages';
import { JEBI_NAMES } from '../config';
import { resolveName } from '../names';
import { balanceOf, sendTx, useWallet, waitForReceipt } from '../wallet';
import { Field, WalletPrompt } from './common';
import { Callout, PendingStrip, toast } from '../ui/kit';

type SendState =
  | { phase: 'idle' }
  | { phase: 'resolving' }
  | { phase: 'confirm-wallet' }
  | { phase: 'pending'; hash: string; preconfirmed?: boolean }
  | { phase: 'success'; hash: string; to: string; amount: string; display: string }
  | { phase: 'error'; message: string; funds?: boolean };

/**
 * Send ETH on GIWA Sepolia to an address, a .jebi name or an @handle. Same path as the tip
 * button: JebiNames resolution, buildTransferTx before the wallet opens, then send and follow
 * to a receipt.
 */
export function SendTab({ initialTo = '' }: { initialTo?: string }) {
  const wallet = useWallet();
  const [to, setTo] = useState(initialTo);
  const [amount, setAmount] = useState('');
  const [state, setState] = useState<SendState>({ phase: 'idle' });
  const [toError, setToError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [resolved, setResolved] = useState<{ input: string; address: string } | null>(null);
  const busy = state.phase === 'resolving' || state.phase === 'confirm-wallet' || state.phase === 'pending';

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setToError(null);
    setAmountError(null);
    const parsed = parseRecipient(to);
    if (parsed.kind === 'invalid') return setToError(parsed.reason);
    if (parsed.kind === 'name' && !JEBI_NAMES) return setToError('Name lookup is off in this build. Paste an address instead.');

    if (!amount.trim()) return setAmountError('Enter an amount to send.');
    let tx;
    try {
      // Built before the wallet prompt, so a bad amount never opens MetaMask.
      tx = buildTransferTx({ recipient: '0x0000000000000000000000000000000000000001', token: null, amountEth: amount.trim() });
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      return setAmountError(/positive/.test(msg) ? 'Must be greater than zero.' : 'Enter an amount such as 0.01.');
    }
    if (wallet.status !== 'connected' || !wallet.account) return setState({ phase: 'error', message: 'Connect your wallet first.' });

    let address: `0x${string}`;
    if (parsed.kind === 'address') address = parsed.address;
    else {
      setState({ phase: 'resolving' });
      const res = await resolveName(parsed.name);
      if (res.status === 'unclaimed') {
        setState({ phase: 'idle' });
        return setToError(`${parsed.display} has not claimed a .jebi name yet.`);
      }
      if (res.status === 'error') return setState({ phase: 'error', message: res.message });
      address = res.address;
      setResolved({ input: to, address });
    }
    tx = buildTransferTx({ recipient: address, token: null, amountEth: amount.trim() });

    try {
      const balance = await balanceOf(wallet.account, GIWA_ID);
      if (balance !== null && balance < BigInt(tx.value)) {
        return setState({ phase: 'error', message: 'Not enough ETH on GIWA Sepolia.', funds: true });
      }
      setState({ phase: 'confirm-wallet' });
      const hash = await sendTx(tx, GIWA_ID);
      setState({ phase: 'pending', hash });
      const outcome = await waitForReceipt(hash, GIWA_ID, () => setState({ phase: 'pending', hash, preconfirmed: true }));
      if (outcome === 'success') {
        const display = parsed.kind === 'name' ? parsed.display : shortAddress(address);
        setState({ phase: 'success', hash, to: address, amount: amount.trim(), display });
        toast({ tone: 'success', title: `Sent ${amount.trim()} ETH to ${display}`, body: 'Block confirmed on GIWA Sepolia.' });
      } else {
        setState({ phase: 'error', message: outcome === 'reverted' ? 'The transfer reverted on-chain.' : 'Timed out waiting for confirmation. Check the explorer.' });
      }
    } catch (e) {
      if (isUserRejection(e)) return setState({ phase: 'idle' });
      if (isInsufficientFunds(e)) return setState({ phase: 'error', message: 'Not enough ETH on GIWA Sepolia.', funds: true });
      setState({ phase: 'error', message: shortMessage(e) });
    }
  }

  const parsed = parseRecipient(to);
  return (
    <form onSubmit={submit} noValidate data-testid="send-form">
      <p className="jx-small jx-muted" style={{ marginTop: 0 }}>Send ETH on GIWA Sepolia to an address, a .jebi name or an X handle.</p>
      <WalletPrompt reason="Connect the wallet you want to send from." />
      <div style={{ marginTop: 12 }}>
        <Field
          id="jx-send-to"
          label="To"
          error={toError ?? undefined}
          hint={
            resolved && resolved.input === to
              ? `Resolves to ${shortAddress(resolved.address)}`
              : parsed.kind === 'name'
                ? `Looks up ${parsed.name}.jebi when you send.`
                : 'For example 0x…, sunny.jebi or @sunny_dev'
          }
        >
          <input id="jx-send-to" className="jx-input jx-mono" value={to} onChange={(e) => { setTo(e.target.value); setToError(null); }}
            placeholder="0x…, name.jebi or @handle" autoComplete="off" spellCheck={false} aria-invalid={!!toError} disabled={busy} />
        </Field>
        <Field id="jx-send-amount" label="Amount (ETH)" error={amountError ?? undefined}>
          <div className="jx-amounts" role="group" aria-label="Preset amounts" style={{ marginBottom: 6 }}>
            {SEND_PRESETS.map((p) => (
              <button key={p} type="button" className="jx-btn jx-btn--sm jx-amount" aria-pressed={amount === p} disabled={busy}
                onClick={() => { setAmount(p); setAmountError(null); }}>
                {p}
              </button>
            ))}
          </div>
          <input id="jx-send-amount" className="jx-input" value={amount} inputMode="decimal" placeholder="0.01"
            onChange={(e) => { setAmount(e.target.value); setAmountError(null); }} aria-invalid={!!amountError} disabled={busy} autoComplete="off" />
        </Field>
      </div>
      <div style={{ marginTop: 14 }}>
        <button type="submit" className="jx-btn jx-btn--primary jx-btn--block" disabled={busy || wallet.status !== 'connected'} data-testid="send-submit">
          {state.phase === 'resolving' ? 'Looking up the name…' : state.phase === 'confirm-wallet' ? 'Confirm in your wallet…'
            : state.phase === 'pending' ? 'Confirming…' : 'Send'}
        </button>
      </div>
      <div aria-live="polite" style={{ marginTop: 12 }}>
        {state.phase === 'pending' && <PendingStrip hash={state.hash} label="Sent. Waiting for GIWA Sepolia" preconfirmed={state.preconfirmed} />}
        {state.phase === 'success' && (
          <Callout tone="success" title={`Sent ${state.amount} ETH to ${state.display}`} testId="send-success" role="status"
            links={[{ label: 'View on explorer', href: explorerTxUrl(state.hash) }]} />
        )}
        {state.phase === 'error' && (
          <Callout tone="danger" title={state.message}
            links={state.funds ? faucetsFor(GIWA_ID).map((f) => ({ label: f.name, href: f.url })) : undefined} />
        )}
      </div>
    </form>
  );
}
