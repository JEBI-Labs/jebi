import { browser } from 'wxt/browser';

/**
 * Geist and Geist Mono (OFL, design/fonts, shipped in public/fonts) for everything we render on
 * x.com.
 *
 * Two things stand in the way of a plain @font-face: Chrome ignores @font-face rules declared
 * inside a shadow root's stylesheet, and x.com's CSP limits font-src to 'self', *.twimg.com and
 * data:. So the content script reads the font files from the extension itself and registers them
 * with the FontFace API from bytes: the faces join the document's font set (which shadow roots
 * use), and no URL is ever fetched by the page, so font-src does not apply.
 */
const FACES = [
  { family: 'Geist', file: '/fonts/geist-latin-wght-normal.woff2' },
  { family: 'Geist Mono', file: '/fonts/geist-mono-latin-wght-normal.woff2' },
] as const;

export async function loadFonts(): Promise<void> {
  await Promise.all(
    FACES.map(async ({ family, file }) => {
      try {
        const url = (browser.runtime.getURL as (path: string) => string)(file);
        const bytes = await (await fetch(url)).arrayBuffer();
        // Variable fonts: one file covers weights 100–900.
        const face = new FontFace(family, bytes, { weight: '100 900', style: 'normal', display: 'swap' });
        await face.load();
        document.fonts.add(face);
      } catch (e) {
        // Falls back to the system stack in the tokens; nothing else depends on it.
        console.warn('[JEBI] could not load', family, e);
      }
    }),
  );
}
