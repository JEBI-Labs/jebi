import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { isUserRejection } from '../../../utils/bridge';
import { explorerTxUrl, GIWA_ID } from '../../../utils/chains';
import { isBackgroundError, rpc } from '../../../utils/messages';
import { isNoWallet, shortMessage } from '../../../utils/stages';
import {
  decodeTokenOfPost, isOutOfView, JPOST_ADDRESS, jpostMintData, jpostRevertReason, jpostTokenOfPostData, jpostTokenUrl,
  placePopover, replyIntentUrl,
} from '../../../utils/tweet';
import { postToX, insertIntoReply } from '../composer';
import { SITE } from '../config';
import { resolveName, type NameResolution } from '../names';
import { ComposeTab } from '../panel/ComposeTab';
import { PANEL_CSS } from '../panel/styles';
import { NOTICE_CSS, TOKENS } from '../theme';
import { UI_CSS } from '../ui/css';
import { connectWallet, getWallet, sendTx, switchChain, waitForReceipt } from '../wallet';
import { ReplyWithCard } from './ReplyWithCard';
import { SendMoi } from './SendMoi';
import { closeMenu, useOpenMenu, type TweetContext } from './store';
import { TWEET_CSS } from './styles';
import { Icon, PendingStrip, toast } from '../ui/kit';
import { ISLAND_ATTR } from '../../../utils/keyguard';

type View = 'menu' | 'send' | 'reply' | 'compose';

type MintState =
  | { phase: 'checking' | 'idle' | 'wallet' }
  | { phase: 'pending'; hash: string; preconfirmed?: boolean }
  | { phase: 'done' | 'before'; tokenId: string; hash?: string }
  | { phase: 'error'; message: string };

/** Types the text into this tweet's reply composer, or opens X's reply intent for it. */
async function replyTo(ctx: TweetContext, text: string): Promise<void> {
  closeMenu();
  if (await insertIntoReply(ctx.article, text)) return;
  if (ctx.tweetId) window.location.assign(replyIntentUrl(ctx.tweetId, text));
  else postToX(text);
}

async function tokenOf(postId: string): Promise<string> {
  const res = await rpc<string>('eth_call', [{ to: JPOST_ADDRESS, data: jpostTokenOfPostData(postId) }, 'latest']);
  return isBackgroundError(res) || typeof res !== 'string' ? '0' : decodeTokenOfPost(res);
}

function TweetMenu({ ctx, view, setView }: { ctx: TweetContext; view: View; setView: (v: View) => void }) {
  const [resolution, setResolution] = useState<NameResolution | undefined>(ctx.name ? undefined : { status: 'unclaimed' });
  const [mint, setMint] = useState<MintState>({ phase: ctx.tweetId ? 'checking' : 'idle' });
  const menuRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (ctx.name) void resolveName(ctx.name).then(setResolution);
    if (ctx.tweetId) {
      void tokenOf(ctx.tweetId).then((tokenId) => setMint(tokenId !== '0' ? { phase: 'before', tokenId } : { phase: 'idle' }));
    }
  }, [ctx.name, ctx.tweetId]);

  useEffect(() => {
    if (view === 'menu') menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [view]);

  const onMenuKey = (e: KeyboardEvent) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const i = items.indexOf(e.target as HTMLElement);
    const go = (j: number) => {
      e.preventDefault();
      items[(j + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
  };

  async function onMint() {
    const postId = ctx.tweetId;
    if (!postId) return;
    try {
      setMint({ phase: 'wallet' });
      const account = getWallet().status === 'connected' && getWallet().account ? getWallet().account! : await connectWallet();
      // Simulate first: an already-minted post fails here, before the wallet opens.
      const sim = await rpc('eth_call', [{ from: account, to: JPOST_ADDRESS, data: jpostMintData(postId) }, 'latest']);
      if (isBackgroundError(sim)) {
        const tokenId = await tokenOf(postId);
        setMint(tokenId !== '0' ? { phase: 'before', tokenId } : { phase: 'error', message: jpostRevertReason(sim.error) });
        return;
      }
      await switchChain(GIWA_ID);
      const hash = await sendTx({ to: JPOST_ADDRESS, data: jpostMintData(postId), value: '0', chainId: GIWA_ID }, GIWA_ID);
      setMint({ phase: 'pending', hash });
      const outcome = await waitForReceipt(hash, GIWA_ID, () => setMint({ phase: 'pending', hash, preconfirmed: true }));
      if (outcome !== 'success') {
        setMint({ phase: 'error', message: outcome === 'reverted' ? 'The mint reverted on-chain.' : 'Timed out waiting for confirmation.' });
        return;
      }
      setMint({ phase: 'done', tokenId: await tokenOf(postId), hash });
      toast({ tone: 'success', title: 'Post minted', body: `JEBI Post for status ${postId}` });
    } catch (e) {
      if (isUserRejection(e)) setMint({ phase: 'idle' });
      else setMint({ phase: 'error', message: isNoWallet(e) ? 'No wallet found. Install MetaMask or OKX Wallet, then reload X.' : shortMessage(e) });
    }
  }

  const address = resolution?.status === 'resolved' ? resolution.address : null;

  if (view === 'send') return <SendMoi handle={ctx.handle} resolution={resolution} onBack={() => setView('menu')} />;
  if (view === 'reply') return <ReplyWithCard onBack={() => setView('menu')} onReply={(text) => void replyTo(ctx, text)} />;
  if (view === 'compose') {
    return (
      <div className="jt-section" data-testid="tweet-compose">
        <div className="jx-row" style={{ marginBottom: 8 }}>
          <p className="jt-send-title jx-grow" style={{ margin: 0 }}>Compose a card</p>
          <button type="button" className="jx-btn jx-btn--ghost jx-btn--sm" onClick={() => setView('menu')}>Back</button>
        </div>
        <ComposeTab
          tipJar={{ handle: ctx.handle, address }}
          onReply={(url, title) => void replyTo(ctx, `${title} — run it in one tap on JEBI ${url}`)}
        />
      </div>
    );
  }

  const mintLink = (m: { tokenId: string; hash?: string }) => (m.tokenId !== '0' ? jpostTokenUrl(m.tokenId) : explorerTxUrl(m.hash ?? ''));
  return (
    <ul className="jt-menu" role="menu" aria-label={`JEBI actions for @${ctx.handle}`} ref={menuRef} onKeyDown={onMenuKey}>
      <li role="none"><button type="button" role="menuitem" className="jt-item" onClick={() => setView('send')}>Send MOI to @{ctx.handle}</button></li>
      <li role="none"><button type="button" role="menuitem" className="jt-item" onClick={() => setView('reply')}>Reply with a card</button></li>
      <li role="none"><button type="button" role="menuitem" className="jt-item" onClick={() => setView('compose')}>Compose a card</button></li>
      {ctx.tweetId && (
        <li role="none" data-testid="mint-row">
          {mint.phase === 'done' || mint.phase === 'before' ? (
            <a role="menuitem" className="jt-item" href={mintLink(mint)} target="_blank" rel="noopener noreferrer">
              <span className="jx-grow">{mint.phase === 'done' ? 'Minted. View it' : 'Already minted. View it'}</span>
              <Icon name="open" size={14} />
            </a>
          ) : (
            <button type="button" role="menuitem" className="jt-item" disabled={mint.phase !== 'idle' && mint.phase !== 'error'}
              onClick={() => void onMint()}>
              {mint.phase === 'wallet' ? 'Confirm in your wallet…' : mint.phase === 'pending' ? 'Minting…' : 'Mint this post as an NFT'}
            </button>
          )}
          {mint.phase === 'pending' && <div className="jt-pad"><PendingStrip hash={mint.hash} label="Minting on GIWA Sepolia" preconfirmed={mint.preconfirmed} /></div>}
          {mint.phase === 'error' && <p className="jx-msg jx-msg--err jt-pad" role="alert">{mint.message}</p>}
        </li>
      )}
      {address && (
        <li role="none" className="jt-sep-top">
          <a role="menuitem" className="jt-item" href={`${SITE.points}?account=${address}`} target="_blank" rel="noopener noreferrer"><span className="jx-grow">View profile</span><Icon name="open" size={14} /></a>
        </li>
      )}
    </ul>
  );
}

const WIDTH = { menu: 280, send: 280, reply: 320, compose: 420 } as const;

function Popover() {
  const ctx = useOpenMenu();
  // Keep the last menu on screen for its exit motion (instant with reduced motion). Derived during
  // render, so the closing popover is the same tree — never unmounted and remounted (which would
  // re-run its focus-on-open and pull focus back from the tweet icon).
  const lastRef = useRef<TweetContext | null>(null);
  const [gone, setGone] = useState<number | null>(null);
  if (ctx) lastRef.current = ctx;
  const leaving = !ctx && lastRef.current && gone !== lastRef.current.key ? lastRef.current : null;
  useEffect(() => {
    if (ctx || !lastRef.current) return;
    const key = lastRef.current.key;
    const t = window.setTimeout(() => setGone(key), 140);
    return () => window.clearTimeout(t);
  }, [ctx]);
  const [view, setView] = useState<View>('menu');
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number; side: 'below' | 'above' } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => setView('menu'), [ctx?.key]);

  const place = useCallback(() => {
    if (!ctx) return;
    const r = ctx.anchor.getBoundingClientRect();
    // clientWidth/Height exclude the page scrollbar, so the popover never slides under it.
    const vp = { width: document.documentElement.clientWidth || window.innerWidth, height: document.documentElement.clientHeight || window.innerHeight };
    // The tweet scrolled away, or X re-rendered it: the menu goes with it.
    if (!ctx.anchor.isConnected || isOutOfView(r, vp)) {
      closeMenu();
      return;
    }
    const height = boxRef.current?.scrollHeight ?? 300;
    setPos(placePopover(r, { width: WIDTH[view], height }, vp));
  }, [ctx, view]);

  useLayoutEffect(() => {
    if (!ctx) return;
    place();
    const onScroll = () => place();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    const ro = new ResizeObserver(() => place());
    if (boxRef.current) ro.observe(boxRef.current);
    // X lays a tweet out progressively (media, our own card above it): follow the anchor when it
    // moves without a scroll, checking once per frame and only re-placing on a real change.
    let frame = 0;
    let lastRect = '';
    const follow = () => {
      const r = ctx.anchor.getBoundingClientRect();
      const key = `${Math.round(r.top)}:${Math.round(r.left)}`;
      if (key !== lastRect) {
        lastRect = key;
        place();
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    // Outside click: anything not in the popover and not the tweet's own JEBI icon.
    const onDown = (e: PointerEvent) => {
      const path = e.composedPath();
      if (path.includes(hostEl!) || path.includes(ctx.anchor) || fromOverlay(path)) return;
      closeMenu();
    };
    document.addEventListener('pointerdown', onDown, true);
    // Esc closes from anywhere on the page, not only while focus is inside the popover.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // An open Select inside the menu, or the wallet picker over it, takes Esc for itself.
      const path = e.composedPath();
      if (fromOverlay(path) || path.some((n) => n instanceof HTMLElement && n.dataset.selectOpen === 'true')) return;
      e.preventDefault();
      closeMenu(true);
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
      document.removeEventListener('pointerdown', onDown, true);
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [ctx, place]);

  const shown = ctx ?? leaving;
  if (!shown) return null;
  return (
    <div
      ref={boxRef}
      className="jt-pop"
      role="dialog"
      aria-label={`JEBI for @${shown.handle}`}
      aria-hidden={ctx ? undefined : true}
      data-testid={ctx ? 'tweet-menu' : undefined}
      data-leaving={ctx ? undefined : true}
      data-side={pos?.side}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: WIDTH[view], maxHeight: pos?.maxHeight }}
    >
      <p className="jt-head">@{shown.handle}</p>
      <TweetMenu key={shown.key} ctx={shown} view={view} setView={setView} />
    </div>
  );
}

let hostEl: HTMLElement | null = null;

/** The wallet picker and toasts sit above the menu; using them must not close it. */
const fromOverlay = (path: EventTarget[]) =>
  path.some((n) => n instanceof HTMLElement && (n.dataset.jebiWalletPicker || n.dataset.jebiToasts));

const CONTAINED = ['click', 'auxclick', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup',
  'touchstart', 'touchend', 'keydown', 'keyup', 'keypress'] as const;

/** One popover host per page; the per-tweet icons open it through the store. */
export function mountTweetMenu(): void {
  if (hostEl) return;
  hostEl = document.createElement('div');
  hostEl.dataset.jebiTweetMenu = '1';
  hostEl.setAttribute(ISLAND_ATTR, '');
  const shadow = hostEl.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = TOKENS + UI_CSS + NOTICE_CSS + PANEL_CSS + TWEET_CSS;
  shadow.appendChild(style);
  const mountPoint = document.createElement('div');
  shadow.appendChild(mountPoint);
  for (const type of CONTAINED) hostEl.addEventListener(type, (e) => e.stopPropagation());
  document.documentElement.appendChild(hostEl);
  createRoot(mountPoint).render(<Popover />);
}
