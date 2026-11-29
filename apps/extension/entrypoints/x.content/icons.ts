import { useEffect, useState } from 'react';
import { iconData, isBackgroundError } from '../../utils/messages';
import { MARK_DATA_URI } from './config';

/**
 * Card icons on x.com. X's Content-Security-Policy only allows images from its own CDNs (plus
 * data:), so a card's icon URL is fetched by the background worker and handed back as a data:
 * URL. Anything the worker cannot fetch (a host outside the extension's permissions without
 * CORS, not an image, too large) shows the JEBI mark instead of a broken image.
 */

const cache = new Map<string, Promise<string>>();

export function iconUrl(url: string | undefined): Promise<string> {
  if (!url) return Promise.resolve(MARK_DATA_URI);
  if (url.startsWith('data:')) return Promise.resolve(url);
  let hit = cache.get(url);
  if (!hit) {
    hit = iconData(url).then((res) => (isBackgroundError(res) ? MARK_DATA_URI : res.dataUrl));
    cache.set(url, hit);
  }
  return hit;
}

/** The icon as something an <img> on x.com can show; the mark while it loads. */
export function useIcon(url: string | undefined): string {
  const [src, setSrc] = useState(() => (url?.startsWith('data:') ? url : MARK_DATA_URI));
  useEffect(() => {
    let live = true;
    void iconUrl(url).then((s) => live && setSrc(s));
    return () => {
      live = false;
    };
  }, [url]);
  return src;
}
