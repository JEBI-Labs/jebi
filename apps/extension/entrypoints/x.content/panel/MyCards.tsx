import { useCallback, useEffect, useState } from 'react';
import { PartnerMark, PARTNER_LABEL } from '@jebi/ui';
import { isUserRejection } from '../../../utils/bridge';
import { GIWA_ID } from '../../../utils/chains';
import { signedDeleteRequest } from '../../../utils/compose';
import { api, apiError, isBackgroundError } from '../../../utils/messages';
import { SITE } from '../config';
import { signTypedData } from '../wallet';
import { SkeletonRows } from '../ui/kit';

interface MyCard { shortId: string; title: string; runs: number; moi: number }
interface MyCardsBody { cards: MyCard[]; partner?: boolean }

const PAGE = 5;

/**
 * The connected wallet's cards, most runs first (GET /api/stats/creators/{account}/cards, the site
 * dashboard's source), with Delete: a gasless DeleteCard signature, then DELETE /api/blinks/{id}.
 * Also shows the JEBI Partner badge when JEBI vetted this creator.
 */
export function MyCards({ account }: { account: string }) {
  const [data, setData] = useState<MyCardsBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await api<MyCardsBody>('GET', `/api/stats/creators/${account.toLowerCase()}/cards`);
    if (isBackgroundError(res)) return setError(res.error);
    if (!res.ok) return setError(apiError(res));
    setData(res.body);
  }, [account]);

  useEffect(() => {
    setData(null);
    setShown(PAGE);
    void load();
  }, [load]);

  async function remove(shortId: string) {
    setBusy(shortId);
    setRowError(null);
    try {
      const req = signedDeleteRequest(shortId, account, Math.floor(Date.now() / 1000));
      let signature: `0x${string}`;
      try {
        signature = await signTypedData(account, req.json, GIWA_ID);
      } catch (e) {
        if (!isUserRejection(e)) setRowError({ id: shortId, message: (e as Error).message });
        else setRowError({ id: shortId, message: 'Sign to delete this card. No gas. The card was not deleted because the wallet did not sign.' });
        return;
      }
      const res = await api<{ deleted: boolean }>('DELETE', `/api/blinks/${shortId}`, req.body(signature));
      if (isBackgroundError(res)) return setRowError({ id: shortId, message: res.error });
      if (!res.ok) return setRowError({ id: shortId, message: apiError(res) });
      setConfirming(null);
      setData((d) => (d ? { ...d, cards: d.cards.filter((c) => c.shortId !== shortId) } : d));
    } finally {
      setBusy(null);
    }
  }

  const cards = data?.cards ?? [];
  return (
    <div className="jx-box" data-testid="my-cards">
      <div className="jx-row">
        <p className="jx-h jx-grow" style={{ margin: 0 }}>Your cards{data ? ` · ${cards.length}` : ''}</p>
        {data?.partner && (
          <span className="jx-chip jx-chip--partner" data-testid="me-partner" title="A creator JEBI vetted itself">
            <PartnerMark width={14} /> {PARTNER_LABEL}
          </span>
        )}
      </div>
      {error && <p className="jx-msg jx-msg--err" role="alert">{error}</p>}
      {!data && !error && <SkeletonRows count={2} compact />}
      {data && cards.length === 0 && <p className="jx-small jx-muted" style={{ margin: '8px 0 0' }}>No cards from this wallet yet. Compose one in the Compose tab.</p>}
      <ul className="jx-events">
        {cards.slice(0, shown).map((c) => (
          <li key={c.shortId} className="jx-event" data-testid="my-card">
            <span className="jx-grow" style={{ minWidth: 0 }}>
              <a className="jx-link" href={SITE.card(c.shortId)} target="_blank" rel="noopener noreferrer" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</a>
              <span className="jx-small jx-muted">{c.runs} {c.runs === 1 ? 'run' : 'runs'} · {c.moi} MOI</span>
              {confirming === c.shortId && (
                <span className="jx-small" style={{ display: 'block', marginTop: 6 }} role="note">
                  It stops running and its link says it was deleted. Its +20 creation bonus is withdrawn; MOI from runs stays. This cannot be undone.
                </span>
              )}
              {rowError?.id === c.shortId && <span className="jx-msg jx-msg--err" role="alert" style={{ display: 'block' }}>{rowError.message}</span>}
            </span>
            {confirming === c.shortId ? (
              <span className="jx-row" style={{ gap: 6, flex: 'none' }}>
                <button type="button" className="jx-btn jx-btn--sm jx-btn--ghost" disabled={busy === c.shortId} onClick={() => setConfirming(null)}>Keep</button>
                <button type="button" className="jx-btn jx-btn--sm" disabled={busy === c.shortId} onClick={() => void remove(c.shortId)} data-testid="confirm-delete">
                  {busy === c.shortId ? 'Sign in wallet…' : 'Delete'}
                </button>
              </span>
            ) : (
              <button type="button" className="jx-btn jx-btn--sm jx-btn--ghost" aria-label={`Delete ${c.title}`} onClick={() => { setRowError(null); setConfirming(c.shortId); }} data-testid="delete-card">
                Delete
              </button>
            )}
          </li>
        ))}
      </ul>
      {cards.length > shown && (
        <button type="button" className="jx-btn jx-btn--sm jx-btn--block" style={{ marginTop: 8 }} onClick={() => setShown((n) => n + PAGE)}>
          Show more ({cards.length - shown})
        </button>
      )}
      <p style={{ margin: '10px 0 0' }}>
        <a className="jx-link" href={SITE.dashboard} target="_blank" rel="noopener noreferrer">Full dashboard on the site</a>
      </p>
    </div>
  );
}
