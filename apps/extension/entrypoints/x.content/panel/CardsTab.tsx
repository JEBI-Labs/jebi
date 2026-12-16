import { PartnerMark, PARTNER_LABEL } from '@jebi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CallGetResponse, StageSummary } from '@jebi/core';
import { api, apiError, callGet, isBackgroundError, cardLoadMessage, isDeletedCardError } from '../../../utils/messages';
import { shareText } from '../../../utils/hosts';
import { allBlocksVerified, stageSummaryText } from '../../../utils/stages';
import { postToX } from '../composer';
import { SITE } from '../config';
import { RunnableCard } from '../runner';
import { CardThumb, CopyButton } from './common';
import { cardKindOf } from '@jebi/ui';
import { Callout, Icon, SkeletonRows } from '../ui/kit';

/** One entry of GET /api/cards. */
export interface CardListItem {
  shortId: string;
  url: string;
  title: string;
  description: string;
  icon: string;
  creator: string;
  /** The creator is a JEBI Partner (vetted by JEBI, separate from DOJANG). */
  creatorPartner?: boolean;
  template: string;
  stages: StageSummary[];
  createdAt: string;
  executions: number;
}

interface CardsPage {
  items: CardListItem[];
  nextCursor: string | null;
}

export function PostButton({ url, title, className = 'jx-btn jx-btn--sm', label = 'Post' }: {
  url: string; title?: string; className?: string; label?: string;
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        postToX(shareText(url, title));
      }}
    >
      {label}
    </button>
  );
}

export function CardsTab({ openShortId, onOpened }: { openShortId?: string | null; onOpened?: () => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<CardListItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(openShortId ?? null);
  const seq = useRef(0);

  const load = useCallback(async (query: string, after: string | null) => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ limit: '20' });
    if (query.trim()) qs.set('q', query.trim());
    if (after) qs.set('cursor', after);
    const res = await api<CardsPage>('GET', `/api/cards?${qs}`);
    if (mine !== seq.current) return;
    setLoading(false);
    if (isBackgroundError(res)) return setError(res.error);
    if (!res.ok) return setError(apiError(res));
    setItems((prev) => (after ? [...prev, ...res.body.items] : res.body.items));
    setCursor(res.body.nextCursor);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(q, null), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  useEffect(() => {
    if (openShortId) {
      setOpen(openShortId);
      onOpened?.();
    }
  }, [onOpened, openShortId]);

  if (open) {
    const item = items.find((i) => i.shortId === open);
    return <CardPreview shortId={open} title={item?.title} onBack={() => setOpen(null)} />;
  }

  return (
    <div>
      <label className="jx-sr" htmlFor="jx-cards-q">Search cards</label>
      <input
        id="jx-cards-q"
        className="jx-input"
        type="search"
        placeholder="Search cards: bridge, mint, tip…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
      />
      <p className="jx-msg" aria-live="polite" style={{ margin: '8px 2px 10px' }}>
        {loading && !items.length ? 'Loading cards…' : `${items.length}${cursor ? '+' : ''} ${items.length === 1 ? 'card' : 'cards'}`}
      </p>
      {error && <Callout tone="danger" title="Could not load cards">{error}</Callout>}
      {loading && !items.length && !error && <SkeletonRows count={4} />}
      {!loading && !error && items.length === 0 && (
        <div className="jx-empty">No cards match yet. Compose one in the next tab.</div>
      )}
      <ul className="jx-list" data-testid="card-list">
        {items.map((item) => (
          <li key={item.shortId}>
            <CardRow item={item} onOpen={() => setOpen(item.shortId)} />
          </li>
        ))}
      </ul>
      {cursor && (
        <div style={{ marginTop: 10 }}>
          <button type="button" className="jx-btn jx-btn--block" disabled={loading} onClick={() => void load(q, cursor)}>
            {loading ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </div>
  );
}

function CardRow({ item, onOpen }: { item: CardListItem; onOpen: () => void }) {
  const url = SITE.card(item.shortId);
  const verified = allBlocksVerified(item.stages);
  return (
    <div className="jx-item jx-item--click" onClick={onOpen} data-testid="card-row">
      <CardThumb stages={item.stages} title={item.title} />
      <div className="jx-grow">
        <button type="button" className="jx-item__open" onClick={(e) => { e.stopPropagation(); onOpen(); }}>
          <p className="jx-item__title">{item.title}</p>
        </button>
        <p className="jx-item__sub">{stageSummaryText(item.stages)}</p>
        <p className="jx-chips" style={{ margin: '4px 0 0' }}>
          <span className="jx-chip">{cardKindOf(item.stages, item.title).label}</span>
          {item.creatorPartner && (
            <span className="jx-chip jx-chip--partner" data-testid="partner-chip" title="A creator JEBI vetted itself">
              <PartnerMark width={14} /> {PARTNER_LABEL}
            </span>
          )}
          {verified ? (
            <span className="jx-chip jx-chip--ok" title="Every block's project is verified">
              {item.stages.length > 1 ? `All ${item.stages.length} blocks verified` : 'Verified block'}
            </span>
          ) : (
            <span className="jx-chip jx-chip--warn">Includes an unlisted contract</span>
          )}
          <span className="jx-chip">{item.executions} {item.executions === 1 ? 'run' : 'runs'}</span>
        </p>
        <div className="jx-item__actions">
          <PostButton url={url} title={item.title} />
          <CopyButton value={url} />
        </div>
      </div>
    </div>
  );
}

/** A card loaded from the API and runnable right in the panel. */
export function CardPreview({ shortId, title, onBack }: { shortId: string; title?: string; onBack?: () => void }) {
  const [meta, setMeta] = useState<CallGetResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = SITE.card(shortId);

  useEffect(() => {
    let cancelled = false;
    setMeta(null);
    setError(null);
    void callGet(shortId).then((res) => {
      if (cancelled) return;
      if (isBackgroundError(res)) setError(cardLoadMessage(res.error));
      else setMeta(res);
    });
    return () => {
      cancelled = true;
    };
  }, [shortId]);

  return (
    <div data-testid="card-preview">
      {onBack && (
        <button type="button" className="jx-btn jx-btn--ghost jx-btn--sm" onClick={onBack} style={{ marginBottom: 10 }}>
          <Icon name="arrow-left" size={14} /> All cards
        </button>
      )}
      {error && <Callout tone={isDeletedCardError(error) ? 'neutral' : 'danger'} title={isDeletedCardError(error) ? 'Card deleted' : 'Could not load this card'}>{error}</Callout>}
      {!meta && !error && <SkeletonRows count={1} />}
      {meta && <RunnableCard shortId={shortId} meta={meta} />}
      <div className="jx-row jx-row--wrap" style={{ marginTop: 12 }}>
        <PostButton url={url} title={meta?.title ?? title} label="Post to X" />
        <CopyButton value={url} />
        <a className="jx-btn jx-btn--sm jx-btn--ghost" href={url} target="_blank" rel="noopener noreferrer">Open on site <Icon name="open" size={12} /></a>
      </div>
    </div>
  );
}
