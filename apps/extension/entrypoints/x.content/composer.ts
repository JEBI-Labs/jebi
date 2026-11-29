import { postIntentUrl } from '../../utils/hosts';

/**
 * Getting a card link into an X post. If the user was typing in X's composer just before
 * pressing Post in the panel, the text goes into that composer; otherwise X's post intent
 * opens a fresh composer prefilled with it.
 */

export const COMPOSER = '[data-testid^="tweetTextarea_"]';
let lastComposer: HTMLElement | null = null;

/** Remember the last X composer that had focus (the panel steals focus when its button is pressed). */
export function trackComposerFocus(): void {
  document.addEventListener(
    'focusin',
    (ev) => {
      const target = ev.target as HTMLElement | null;
      const composer = target?.closest?.<HTMLElement>(COMPOSER);
      if (composer) lastComposer = composer;
    },
    true,
  );
}

/** Inserts into the remembered composer if it is still on screen. Returns whether it did. */
export function insertIntoComposer(text: string): boolean {
  const el = lastComposer;
  if (!el?.isConnected) return false;
  return insertInto(el, text);
}

/** Types `text` into one X composer (the editable inside `[data-testid^="tweetTextarea_"]`). */
export function insertInto(el: HTMLElement, text: string): boolean {
  const editable = el.matches('[contenteditable="true"]') ? el : el.querySelector<HTMLElement>('[contenteditable="true"]') ?? el;
  editable.focus();
  // X's editor listens for beforeinput/insertText; execCommand is the one path it treats as typing.
  const sep = editable.textContent?.trim() ? ' ' : '';
  return document.execCommand('insertText', false, `${sep}${text}`);
}

/** Puts the text into the open composer, or navigates to X's post intent. */
export function postToX(text: string): 'inserted' | 'intent' {
  if (insertIntoComposer(text)) return 'inserted';
  window.location.assign(postIntentUrl(text));
  return 'intent';
}

/** Clipboard write with a fallback for pages that refuse the async API. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Opens X's reply composer for one tweet and types `text` into it: clicks the tweet's own reply
 * button, waits for the composer it opens (X shows it in a dialog), and inserts. Returns false
 * when no composer appeared, so the caller can fall back to the reply intent URL.
 */
export async function insertIntoReply(article: HTMLElement, text: string, timeoutMs = 3000): Promise<boolean> {
  const reply = article.querySelector<HTMLElement>('[data-testid="reply"]');
  if (!reply) return false;
  const before = new Set(document.querySelectorAll(COMPOSER));
  reply.click();
  for (let waited = 0; waited <= timeoutMs; waited += 100) {
    const all = Array.from(document.querySelectorAll<HTMLElement>(COMPOSER));
    const target =
      all.find((c) => !before.has(c) && c.closest('[role="dialog"]')) ??
      all.find((c) => !before.has(c)) ??
      all.find((c) => c.closest('[role="dialog"]'));
    if (target) return insertInto(target, text);
    await sleep(100);
  }
  return false;
}
