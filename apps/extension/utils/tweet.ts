import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from 'viem';

/**
 * Pure logic behind the per-tweet JEBI menu: reading the tweet's id, the MOI send flow's
 * amounts and texts, the reply intent, popover placement, and the JEBI Post (JPOST) contract.
 * Unit-tested in test/tweet.test.ts.
 */

/** The X status id in a permalink (`/user/status/123…`, absolute or relative), or null. */
export function statusIdFromHref(href: string | null | undefined): string | null {
  const m = /\/status(?:es)?\/(\d{1,25})(?:[/?#]|$)/.exec(href ?? '');
  return m ? m[1] : null;
}

/** Preset tip amounts, in the 3×2 grid order of the menu. */
export const TIP_PRESETS = ['0.001', '0.005', '0.01', '0.05', '0.1', '0.5'] as const;

/** null when the amount is a positive ETH value with at most 18 decimals, else the message to show. */
export function validateEthAmount(input: string): string | null {
  const raw = input.trim();
  if (!raw) return 'Choose or enter an amount.';
  if (!/^\d+(\.\d+)?$/.test(raw)) return 'Enter a number such as 0.01.';
  if ((raw.split('.')[1] ?? '').length > 18) return 'At most 18 decimal places.';
  if (!/[1-9]/.test(raw)) return 'Must be greater than zero.';
  return null;
}

/** The message step's default text. */
export const defaultTipMessage = (amount: string) => `Hey, I sent you ${amount} ETH on GIWA.`;

/** What "Share on X" posts after a tip: the user's message, then the receipt line. */
export function tipShareText(message: string, amount: string, handle: string): string {
  const line = `Sent ${amount} ETH to @${handle} on GIWA with JEBI`;
  const msg = message.trim();
  return msg ? `${msg}\n\n${line}` : line;
}

/** X's reply intent for a tweet, with the text prefilled. */
export function replyIntentUrl(tweetId: string, text: string): string {
  return `https://x.com/intent/post?in_reply_to=${encodeURIComponent(tweetId)}&text=${encodeURIComponent(text)}`;
}

export interface Rect { top: number; left: number; right: number; bottom: number }

/**
 * Where a popover of `size` goes for an anchor rect inside a viewport: below the anchor and
 * left-aligned to it (overlapping the timeline's right edge, as X's own menus do), above it
 * when there is no room below, always clamped `margin` px inside the viewport. `maxHeight`
 * is the room left when it fits neither way.
 */
export function placePopover(
  anchor: Rect, size: { width: number; height: number }, viewport: { width: number; height: number }, margin = 8, gap = 6,
): { top: number; left: number; maxHeight: number; side: 'below' | 'above' } {
  const width = Math.min(size.width, viewport.width - margin * 2);
  const left = Math.min(Math.max(anchor.left - 16, margin), viewport.width - width - margin);
  const below = viewport.height - anchor.bottom - gap - margin;
  const above = anchor.top - gap - margin;
  if (size.height <= below || below >= above) {
    return { top: Math.max(anchor.bottom + gap, margin), left, maxHeight: Math.max(below, 120), side: 'below' };
  }
  const height = Math.min(size.height, above);
  return { top: Math.max(anchor.top - gap - height, margin), left, maxHeight: above, side: 'above' };
}

/** Whether the anchor has left the viewport entirely (the menu then closes). */
export const isOutOfView = (r: Rect, viewport: { width: number; height: number }) =>
  r.bottom < 0 || r.top > viewport.height || r.right < 0 || r.left > viewport.width;

// ---- JEBI Post (JPOST) ------------------------------------------------------------------

/**
 * JebiPost on GIWA Sepolia — verified source on the explorer: `mint(string postId)` is open to
 * anyone, once per post id (the X status id), no value; `tokenOfPost(postId)` is 0 until minted.
 */
export const JPOST_ADDRESS = '0xdE9DeD654716D749F7EE14A613f3083623971c05' as const;

const JPOST_ABI = parseAbi([
  'function mint(string postId) returns (uint256 tokenId)',
  'function tokenOfPost(string postId) view returns (uint256)',
]);

export const jpostMintData = (postId: string): Hex => encodeFunctionData({ abi: JPOST_ABI, functionName: 'mint', args: [postId] });

export const jpostTokenOfPostData = (postId: string): Hex =>
  encodeFunctionData({ abi: JPOST_ABI, functionName: 'tokenOfPost', args: [postId] });

/** tokenOfPost's answer as a number-string; '0' (not minted) for anything undecodable. */
export function decodeTokenOfPost(hex: string): string {
  try {
    return decodeFunctionResult({ abi: JPOST_ABI, functionName: 'tokenOfPost', data: hex as Hex }).toString();
  } catch {
    return '0';
  }
}

/** JebiPost custom errors by selector. */
const JPOST_ERRORS: Record<string, string> = {
  '0xddefae28': 'This post has already been minted.',
  '0xaeb9257f': 'This post has no id to mint.',
};

/** A human reason for a reverted mint simulation, from the revert data or message. */
export function jpostRevertReason(error: unknown): string {
  const text = typeof error === 'string' ? error : JSON.stringify(error ?? '');
  for (const [sel, msg] of Object.entries(JPOST_ERRORS)) if (text.includes(sel)) return msg;
  return 'The mint would fail on-chain.';
}

export const jpostTokenUrl = (tokenId: string) =>
  `https://sepolia-explorer.giwa.io/token/${JPOST_ADDRESS}/instance/${tokenId}`;
