import { useSyncExternalStore } from 'react';

/** One tweet's worth of context for the JEBI menu. */
export interface TweetContext {
  /** Stable per article+open, so React remounts the menu for another tweet. */
  key: number;
  article: HTMLElement;
  /** The JEBI icon in the tweet's action bar — the popover's anchor and focus return target. */
  anchor: HTMLElement;
  handle: string;
  /** The .jebi name the handle maps to, or null when no such name can exist. */
  name: string | null;
  /** The X status id, when the tweet's permalink was found. */
  tweetId: string | null;
}

/** At most one menu is open on the page. */
let open: TweetContext | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const getOpenMenu = () => open;

export function useOpenMenu(): TweetContext | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
}

/** Opens the menu for this tweet, or closes it when it is the one already open. */
export function toggleMenu(ctx: Omit<TweetContext, 'key'>): void {
  if (open && open.anchor === ctx.anchor) closeMenu();
  else {
    open?.anchor.setAttribute('aria-expanded', 'false');
    open = { ...ctx, key: ++seq };
    ctx.anchor.setAttribute('aria-expanded', 'true');
    emit();
  }
}

export function closeMenu(returnFocus = false): void {
  if (!open) return;
  const { anchor } = open;
  anchor.setAttribute('aria-expanded', 'false');
  open = null;
  emit();
  if (returnFocus && anchor.isConnected) {
    anchor.focus();
    // The menu's exit render can drop focus to <body> in the same frame; settle it after.
    requestAnimationFrame(() => {
      if (anchor.isConnected && document.activeElement !== anchor) anchor.focus();
    });
  }
}
