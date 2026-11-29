import { useEffect, useRef, useState } from 'react';
import { api, apiError, isBackgroundError } from '../../../utils/messages';
import { shareText } from '../../../utils/hosts';
import { stageSummaryText } from '../../../utils/stages';
import { SITE } from '../config';
import type { CardListItem } from '../panel/CardsTab';
import { CardThumb, CopyButton } from '../panel/common';
import { SkeletonRows } from '../ui/kit';

/** "Reply with a card": search published cards and reply to this tweet with one. */
export function ReplyWithCard({ onReply, onBack }: {
  onReply: (text: string) => void;
  onBack: () => void;
}) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<CardListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      const qs = new URLSearchParams({ limit: '8' });
      if (q.trim()) qs.set('q', q.trim());
      const res = await api<{ items: CardListItem[] }>('GET', `/api/cards?${qs}`);
      if (mine !== seq.current) return;
      if (isBackgroundError(res)) setError(res.error);
      else if (!res.ok) setError(apiError(res));
      else {
        setError(null);
        setItems(res.body.items);
      }
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="jt-section" data-testid="reply-cards">
      <p className="jt-send-title" style={{ margin: '0 0 8px' }}>Reply with a card</p>
      <label className="jx-sr" htmlFor="jt-card-q">Search cards</label>
      <input id="jt-card-q" ref={inputRef} className="jx-input" type="search" placeholder="Search cards…" value={q}
        onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      {error && <p className="jx-msg jx-msg--err" role="alert">{error}</p>}
      {items && items.length === 0 && <p className="jx-msg">No cards match.</p>}
      {!items && !error && <div style={{ marginTop: 8 }}><SkeletonRows count={3} compact /></div>}
      <ul className="jt-cards">
        {items?.map((c) => {
          const url = SITE.card(c.shortId);
          return (
            <li key={c.shortId} className="jt-card" data-testid="reply-card">
              <CardThumb stages={c.stages} title={c.title} className="jt-card__icon" />
              <div className="jx-grow">
                <p className="jt-card__title">{c.title}</p>
                <p className="jt-card__sub">{stageSummaryText(c.stages)}</p>
                <div className="jx-row" style={{ marginTop: 6 }}>
                  <button type="button" className="jx-btn jx-btn--sm" onClick={() => onReply(shareText(url, c.title))}
                    aria-label={`Reply with ${c.title}`}>
                    Reply
                  </button>
                  <CopyButton value={url} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <button type="button" className="jx-btn jx-btn--ghost jx-btn--sm" onClick={onBack} style={{ marginTop: 8 }}>Back</button>
    </div>
  );
}
