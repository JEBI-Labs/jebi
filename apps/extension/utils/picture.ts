import { jebiPicture } from '@jebi/ui';

/**
 * How the timeline card shows its picture (docs/images.md), given the card's `icon` and what the
 * background worker has fetched for it so far (`fetched`: a data: URL, or `mark` while loading or
 * when the fetch failed).
 *
 * - preset: no fetch; the icon URL is passed through and the card maps it to the embedded thumbnail.
 * - upload: fetched as a data: URL (X's CSP blocks the site); it becomes the card's `picture`, and the
 *   icon is replaced by the mark so it is not shown again as the small icon. Until it arrives, or if
 *   it was taken down, the call-type photograph shows.
 * - anything else: the small creator icon, as before.
 */
export function timelinePicture(icon: string | undefined, fetched: string, mark: string, origins: readonly string[]): {
  /** The URL to hand the background worker, if any. */
  fetchUrl: string | undefined;
  icon: string;
  picture: string | undefined;
} {
  const chosen = jebiPicture(icon, origins);
  if (chosen?.kind === 'preset') return { fetchUrl: undefined, icon: icon!, picture: undefined };
  if (chosen?.kind === 'upload') return { fetchUrl: icon, icon: mark, picture: fetched !== mark ? fetched : undefined };
  return { fetchUrl: icon, icon: fetched, picture: undefined };
}
