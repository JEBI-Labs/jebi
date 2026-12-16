import { defineContentScript } from 'wxt/utils/define-content-script';
import { browser } from 'wxt/browser';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { CallGetResponse } from '@jebi/core';
import { extractShortId, isTcoHref, textMentionsHost } from '../../utils/detect';
import { callGet, isBackgroundError, resolveTco, cardLoadMessage } from '../../utils/messages';
import { normalizeHandle } from '../../utils/moi';
import { statusIdFromHref } from '../../utils/tweet';
import { API_BASE, HOSTS, JEBI_NAMES } from './config';
import { RunnableCard } from './runner';
import { NOTICE_CSS, TOKENS } from './theme';
import { UI_CSS } from './ui/css';
import { initWallet } from './wallet';
import { trackComposerFocus } from './composer';
import { mountPanel } from './panel/Panel';
import { toggleMenu } from './tweet/store';
import { mountTweetMenu } from './tweet/TweetMenu';
import { TAG_ICON_SVG } from './ui/brand';
import { loadFonts } from './ui/fonts';
import { mountToasts } from './ui/kit';
import { mountWalletPicker } from './ui/WalletPicker';
import { installKeyGuard, ISLAND_ATTR } from '../../utils/keyguard';

/**
 * HEUNGBU — finds JEBI card links in the X timeline and runs the card in place, puts the JEBI
 * icon at the end of every tweet's action bar (a menu anchored to that tweet: send MOI, reply
 * with a card, compose a card, mint the post), and pins the round JEBI launcher (Cards /
 * Compose / Send / Me) to the page.
 *
 * Runs in the isolated world: it owns the DOM scanning and the React UI, and delegates wallet
 * calls to the page script (utils/bridge, via ./wallet) and network calls to the background
 * worker (utils/messages).
 */

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

function Placeholder({ children }: { children: string }) {
  return (
    <div
      style={{
        all: 'initial',
        display: 'block',
        boxSizing: 'border-box',
        maxWidth: 500,
        padding: 16,
        borderRadius: 16,
        border: '1px solid var(--jebi-border)',
        background: 'var(--jebi-surface)',
        color: 'var(--jebi-muted)',
        font: '15px var(--jebi-font)',
      }}
    >
      {children}
    </div>
  );
}

function Bak({ shortId }: { shortId: string }) {
  const [meta, setMeta] = useState<CallGetResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void callGet(shortId).then((res) => {
      if (cancelled) return;
      if (isBackgroundError(res)) setError(cardLoadMessage(res.error));
      else setMeta(res);
    });
    return () => {
      cancelled = true;
    };
  }, [shortId]);

  if (!meta) return <Placeholder>{error ?? 'Loading card…'}</Placeholder>;
  return <RunnableCard shortId={shortId} meta={meta} />;
}

// ---------------------------------------------------------------------------
// Timeline scanning
// ---------------------------------------------------------------------------

/** Resolved t.co targets, so a rescanned tweet never re-hits the network. */
const tcoCache = new Map<string, string>();
/** Articles with a scan in flight — prevents a double mount while awaiting t.co. */
const scanning = new WeakSet<Element>();

/**
 * Has a previous injection survived?
 *
 * X virtualizes the timeline by reusing an <article> element and re-rendering its children,
 * which takes any button or card we injected with it — while leaving our dataset flag behind
 * on the element. A flag is therefore only trusted while the node it marked is still in the
 * document; without this check, scrolling back to a tweet would find it permanently bare.
 *
 * A detached leftover is removed on the way out, so the re-injection cannot double up if X
 * reattaches the same subtree.
 */
function injectionSurvives(node: Element | null | undefined): boolean {
  if (node?.isConnected) return true;
  node?.remove();
  return false;
}

async function resolveTcoOnce(href: string): Promise<string | null> {
  const cached = tcoCache.get(href);
  if (cached !== undefined) return cached;
  const res = await resolveTco(href);
  if (isBackgroundError(res)) {
    console.warn('[JEBI] resolve-tco failed:', res.error);
    return null;
  }
  tcoCache.set(href, res.finalUrl);
  return res.finalUrl;
}

/**
 * Find the JEBI short id an anchor points at.
 *
 * X rewrites every link to a t.co redirect but keeps a (possibly ellipsised) preview of the
 * real URL as the anchor text. When the preview alone is enough we skip the network entirely.
 *
 * `articleMentionsHost` covers link-preview-card tweets: X absorbs the raw URL into the card,
 * so no anchor carries the host in its own text — but the card's "From: host" line still puts
 * it somewhere in the article, which is enough of a signal to resolve the t.co redirect.
 */
async function shortIdOf(anchor: HTMLAnchorElement, articleMentionsHost: boolean): Promise<string | null> {
  const text = anchor.textContent ?? '';
  const fromText = extractShortId(text, HOSTS);
  if (fromText) return fromText;

  if (!isTcoHref(anchor.href)) return null;
  if (!textMentionsHost(text, HOSTS) && !articleMentionsHost) return null;
  const finalUrl = await resolveTcoOnce(anchor.href);
  const id = finalUrl ? extractShortId(finalUrl, HOSTS) : null;
  if (finalUrl && !id) console.info('[JEBI] t.co resolved to a non-JEBI url:', finalUrl);
  return id;
}

// Keep interactions inside a card. Clicks otherwise bubble into X's tweet-level handler
// ("open this post") and navigate away mid-flow; keystrokes in a card's inputs would
// trigger X's single-letter shortcuts (l = like, r = reply, ...).
const CONTAINED_EVENTS = [
  'click', 'auxclick', 'dblclick', 'mousedown', 'mouseup',
  'pointerdown', 'pointerup', 'touchstart', 'touchend',
  'keydown', 'keyup', 'keypress',
] as const;

/** A card's island in the timeline: Shadow DOM keeps X's stylesheet out and our styles in. */
function createCardHost(): { host: HTMLElement; mountPoint: HTMLElement } {
  const host = document.createElement('div');
  host.setAttribute(ISLAND_ATTR, '');
  host.style.display = 'block';
  host.style.margin = '12px 0';

  const shadow = host.attachShadow({ mode: 'open' });
  // Theme tokens (theme.ts) feed the shared card's custom properties and our notices.
  const style = document.createElement('style');
  style.textContent = TOKENS + UI_CSS + NOTICE_CSS;
  shadow.appendChild(style);
  const mountPoint = document.createElement('div');
  shadow.appendChild(mountPoint);

  for (const type of CONTAINED_EVENTS) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
  return { host, mountPoint };
}

function mount(
  article: HTMLElement,
  anchor: HTMLAnchorElement,
  shortId: string,
) {
  const { host, mountPoint } = createCardHost();
  host.dataset.jebiBak = shortId;

  // Prefer the tweet's own content column: after the text block, or after the link-preview
  // card when X absorbed the URL into one. Appending straight to <article> as a last resort
  // can land outside the padded column and overlap the tweet.
  const anchorBlock =
    anchor.closest('[data-testid="tweetText"]') ?? anchor.closest('[data-testid="card.wrapper"]');
  if (anchorBlock?.parentElement) anchorBlock.parentElement.insertBefore(host, anchorBlock.nextSibling);
  else article.appendChild(host);

  // The BAK card replaces X's own link preview — hide the preview for OUR link only
  // (matched by containing the anchor, or by mentioning one of our hosts).
  const previewCard =
    anchor.closest<HTMLElement>('[data-testid="card.wrapper"]') ??
    Array.from(article.querySelectorAll<HTMLElement>('[data-testid="card.wrapper"]')).find(
      (card) => textMentionsHost(card.textContent ?? '', HOSTS),
    );
  if (previewCard) previewCard.style.display = 'none';

  createRoot(mountPoint).render(<Bak shortId={shortId} />);
}

async function scanArticle(article: HTMLElement) {
  // The host carries dataset.jebiBak and is always inserted inside the article, so it is
  // findable from here — unless virtualization wiped it, which clears the flag to re-mount.
  if (article.dataset.jebiMounted) {
    if (injectionSurvives(article.querySelector('[data-jebi-bak]'))) return;
    delete article.dataset.jebiMounted;
  }
  if (scanning.has(article)) return;
  scanning.add(article);
  try {
    const articleMentionsHost = textMentionsHost(article.textContent ?? '', HOSTS);
    if (articleMentionsHost) console.info('[JEBI] candidate tweet spotted; resolving its links');
    for (const anchor of article.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const shortId = await shortIdOf(anchor, articleMentionsHost);
      if (!shortId) continue;
      if (article.dataset.jebiMounted) return; // re-check: awaits above can interleave
      article.dataset.jebiMounted = '1';
      console.info('[JEBI] mounting BAK card for', shortId);
      mount(article, anchor, shortId);
      return;
    }
  } finally {
    scanning.delete(article);
  }
}

// ---------------------------------------------------------------------------
// The per-tweet JEBI icon and its menu
// ---------------------------------------------------------------------------

/**
 * The author's @handle, read off the tweet header.
 *
 * X links a profile as a bare "/handle" path, which is what separates it from the permalink
 * and media links that also live in the header.
 */
function authorHandleOf(article: HTMLElement): string | null {
  const header = article.querySelector('[data-testid="User-Name"]');
  if (!header) return null;
  for (const anchor of header.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const match = anchor.getAttribute('href')?.match(/^\/([A-Za-z0-9_]{1,15})$/);
    if (match) return match[1];
  }
  return null;
}

/**
 * The tweet's own status id: the permalink that wraps the tweet's <time>. Quoted tweets carry
 * their own <time> further down, so the first one in document order is this tweet's.
 */
function tweetIdOf(article: HTMLElement): string | null {
  const link = article.querySelector('time')?.closest('a');
  return statusIdFromHref(link?.getAttribute('href'));
}

const ICON_GREY = 'rgb(113, 118, 123)';

function jebiIcon(onToggle: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  // Stable marker: injectTweetIcon looks for this to tell a live injection from a stale flag.
  button.dataset.jebiTweetBtn = '1';
  // The JEBI tag (design/logo), drawn in X's own icon colour (currentColor) with the seed cut out.
  button.innerHTML = TAG_ICON_SVG;
  button.title = 'JEBI';
  button.setAttribute('aria-label', 'JEBI: tip, reply with a card, mint');
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  // Inline styles only: the action bar is X's DOM, so there is no stylesheet of ours there.
  Object.assign(button.style, {
    border: 'none',
    padding: '8px',
    minHeight: '34px',
    margin: '0',
    font: 'inherit',
    color: ICON_GREY,
    lineHeight: '1',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    borderRadius: '999px',
  });
  // !important inline beats any page rule (X's own button styles included).
  button.style.setProperty('background', 'transparent', 'important');
  // Hover and open read like X's own action icons: lighter glyph on a faint round wash. Amber is
  // kept for the card action and points (design/README.md).
  button.style.transition = 'color 120ms cubic-bezier(.22,1,.36,1), background-color 120ms cubic-bezier(.22,1,.36,1)';
  const paint = () => {
    const on = button.matches(':hover') || button.getAttribute('aria-expanded') === 'true';
    button.style.color = on ? '#F5F2EA' : ICON_GREY;
    button.style.setProperty('background', on ? 'rgba(245, 242, 234, .1)' : 'transparent', 'important');
  };
  button.addEventListener('mouseenter', paint);
  button.addEventListener('mouseleave', paint);
  new MutationObserver(paint).observe(button, { attributes: true, attributeFilter: ['aria-expanded'] });
  button.addEventListener('click', (e) => {
    // The whole tweet is clickable; without this, opening the menu would navigate to the post.
    e.stopPropagation();
    e.preventDefault();
    onToggle(button);
  });
  // Keys on the icon must not reach X's shortcuts either.
  for (const type of ['keydown', 'keyup', 'keypress'] as const) button.addEventListener(type, (e) => e.stopPropagation());
  return button;
}

/**
 * Put the JEBI icon at the end of every tweet's action bar. Like X's own buttons it needs no
 * network until it is used: the .jebi lookup and the mint check run when the menu opens.
 */
function injectTweetIcon(article: HTMLElement) {
  if (article.dataset.jebiTweet) {
    if (injectionSurvives(article.querySelector('[data-jebi-tweet-btn]'))) return;
    delete article.dataset.jebiTweet;
  }

  // X fills a tweet in progressively — a missing action bar or header just means "not yet",
  // so neither case marks the article as decided.
  const group = article.querySelector<HTMLElement>('[role="group"]');
  if (!group) return;
  const handle = authorHandleOf(article);
  if (!handle) return;

  article.dataset.jebiTweet = '1';
  group.appendChild(
    jebiIcon((button) =>
      toggleMenu({ article, anchor: button, handle, name: JEBI_NAMES ? normalizeHandle(handle) : null, tweetId: tweetIdOf(article) }),
    ),
  );
}

function articlesIn(root: HTMLElement): HTMLElement[] {
  const found = Array.from(root.querySelectorAll('article'));
  if (root.matches('article')) found.unshift(root);
  return found;
}

/** Loads the page-world bridge; resolves true once `window.ethereum` is reachable from it. */
function injectPageScript(): Promise<boolean> {
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = browser.runtime.getURL('/injected.js');
    script.addEventListener('load', () => {
      script.remove();
      resolve(true);
    });
    script.addEventListener('error', () => {
      console.warn('[JEBI] failed to load the wallet bridge');
      resolve(false);
    });
    (document.head ?? document.documentElement).appendChild(script);
  });
}

export default defineContentScript({
  matches: ['https://x.com/*', 'https://twitter.com/*'],
  runAt: 'document_idle',

  main() {
    console.info('[JEBI] HEUNGBU active', { hosts: HOSTS, apiBase: API_BASE, moi: !!JEBI_NAMES });
    // Normally already installed at document_start (keyguard.content.ts); this is the fallback.
    installKeyGuard();
    void initWallet(injectPageScript());
    void loadFonts();
    trackComposerFocus();
    mountToasts();
    mountWalletPicker();
    mountPanel();
    mountTweetMenu();
    const scan = (el: HTMLElement) => {
      injectTweetIcon(el);
      void scanArticle(el);
    };

    document.querySelectorAll('article').forEach(scan);

    // The timeline is virtualised, so tweets keep streaming in. The observer lives for the
    // lifetime of the page — there is nothing to disconnect from.
    new MutationObserver((mutations) => {
      const targets = new Set<HTMLElement>();
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          for (const article of articlesIn(node)) targets.add(article);
          // X fills a tweet in progressively, so the link can land after its <article>
          // was already added (and scanned) — rescan the enclosing tweet too.
          const enclosing = node.closest('article');
          if (enclosing instanceof HTMLElement) targets.add(enclosing);
        }
      }
      targets.forEach(scan);
    }).observe(document.body, { childList: true, subtree: true });
  },
});
