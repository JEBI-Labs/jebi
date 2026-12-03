/**
 * Card embeds, rendered on the server as the frame's first paint: the compact card with its trust
 * line, the footer, no link that could navigate the frame, and the hand-over to jebi.app.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { Providers } from '../src/app/providers';
import { EmbedClient, EmbedUnavailable, registrableDomain } from '../src/app/embed/[shortId]/EmbedClient';
import { EMBED_META } from './fixtures/embed-meta';

// The app router provides the pathname; the wallet picker (rendered by the root providers, above
// the embed's own context) reads it to know it is inside an embed.
const html = (partner: string | null = 'ammora') =>
  renderToStaticMarkup(
    <PathnameContext.Provider value="/embed/zgtf819e">
      <Providers><EmbedClient meta={EMBED_META} shortId="zgtf819e" partner={partner} sponsor={false} /></Providers>
    </PathnameContext.Provider>,
  );
const text = (markup: string) => markup.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const anchors = (markup: string) => [...markup.matchAll(/<a\s[^>]*>/g)].map((m) => m[0]);

describe('the embed', () => {
  it('renders the compact card, its block trust and the footer', () => {
    const out = html();
    expect(out).toContain('jebi-bak--compact');
    expect(out).toContain('data-testid="bak-blocks-verified"');
    expect(text(out)).toContain('All 2 blocks verified');
    expect(out).toContain('data-testid="embed-footer"');
    expect(text(out)).toContain('jebi.app');
    expect(text(out)).toContain('Dojang verified');
  });

  it('every link opens a new tab at an absolute https URL; none is relative', () => {
    const links = anchors(html());
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) {
      expect(a).toMatch(/target="_blank"/);
      expect(a).toMatch(/href="https:\/\//);
    }
  });

  it('the run button hands over to jebi.app until the card is known to be in view with a wallet', () => {
    const out = html();
    expect(out).toMatch(/<button[^>]*class="jebi-bak__button[^"]*"[^>]*aria-label="Run on jebi.app/);
    expect(out).toContain('href="https://jebi.app/b/zgtf819e?partner=ammora"');
    expect(html(null)).toContain('href="https://jebi.app/b/zgtf819e"');
  });

  it('shows the fee line (commission) in the embed', () => {
    const routed = { ...EMBED_META, commission: { bps: 100, router: '0x7E05B723abf92141474b7cF6d54c4447828c6f65', inclusive: true } } as typeof EMBED_META;
    const out = renderToStaticMarkup(
      <PathnameContext.Provider value="/embed/zgtf819e">
        <Providers><EmbedClient meta={routed} shortId="zgtf819e" partner="ammora" sponsor={false} /></Providers>
      </PathnameContext.Provider>,
    );
    expect(out).toContain('data-testid="bak-commission"');
    expect(text(out)).toContain('Fee: 1%');
  });

  it('the run button is the only text call to action; the footer has an icon link to the card page', () => {
    const out = html();
    expect(text(out).match(/on jebi\.app/g)).toHaveLength(1);
    expect(out).toMatch(/<a class="em-icon-link" href="https:\/\/jebi\.app\/b\/zgtf819e\?partner=ammora" target="_blank" rel="noopener" aria-label="Open on jebi.app"/);
    const footer = /<footer[^>]*data-testid="embed-footer"[\s\S]*?<\/footer>/.exec(out)![0];
    expect(text(footer).trim()).toBe('jebi.app · Dojang verified');
  });

  it('says neither "action" nor "blink"', () => {
    const t = text(html()).toLowerCase();
    expect(t).not.toMatch(/\baction|blink/);
  });
});

describe('restricted mode (an open embed on a site that is not a partner)', () => {
  const restricted = (site: string | null) =>
    renderToStaticMarkup(
      <PathnameContext.Provider value="/embed/zgtf819e">
        <Providers><EmbedClient meta={EMBED_META} shortId="zgtf819e" partner={null} sponsor={true} restricted site={site} /></Providers>
      </PathnameContext.Provider>,
    );

  it('shows the risk line and names the embedding site, its domain first', () => {
    const t = text(restricted('https://login.verify-x.com'));
    expect(t).toContain('Shown on another site. Check the amount and the wallet prompt.');
    expect(t).toContain('Site: verify-x.com https://login.verify-x.com');
    expect(text(restricted(null))).toContain('Site: unknown site');
    expect(restricted(null)).toContain('data-mode="restricted"');
  });

  it('has no wallet path: the only button runs the card on jebi.app, no inputs, no wallet UI', () => {
    const out = restricted('https://evil.example');
    expect(out).toMatch(/<button[^>]*class="jebi-bak__button[^"]*"[^>]*aria-label="Run on jebi.app/);
    expect(out).not.toContain('<input');
    expect(out).not.toContain('wallet-picker');
    expect(out).not.toContain('Connect wallet');
  });

  it('registrableDomain keeps the part people recognise', () => {
    expect(registrableDomain('https://login.verify-x.com')).toBe('verify-x.com');
    expect(registrableDomain('https://shop.example.co.uk')).toBe('example.co.uk');
    expect(registrableDomain('http://127.0.0.1:4174')).toBe('127.0.0.1');
    expect(registrableDomain('http://localhost:4173')).toBe('localhost');
  });

  it('a partner or allowlist frame has no risk line', () => {
    expect(text(html())).not.toContain('Shown on another site');
  });
});

describe('a card that cannot be embedded', () => {
  it('says so and offers the card on jebi.app in a new tab', () => {
    const out = renderToStaticMarkup(<EmbedUnavailable shortId="zgtf819e" title="This card can't be embedded." />);
    expect(text(out)).toContain("This card can't be embedded.");
    expect(text(out)).toContain('Open on jebi.app');
    for (const a of anchors(out)) {
      expect(a).toMatch(/target="_blank"/);
      expect(a).toContain('href="https://jebi.app/b/zgtf819e"');
    }
  });
});
