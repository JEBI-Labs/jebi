/**
 * contracts/scripts/publish-featured.ts: every card in contracts/featured-cards.json, built and
 * signed the way the script does it with a throwaway key, passes the API's own checks
 * (validateCreateCard + verifyCardSignature, what POST /api/blinks runs).
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { cardContentHash } from '@jebi/core';
import { validateCreateCard, verifyCardSignature } from '../src/lib/cards';
import {
  OFFICIAL_PUBLISHER, buildContent, envLine, parseFeaturedCards, sameCard, signedBody, siteOrigin,
} from '../../../contracts/scripts/lib/featured-cards';

const THROWAWAY = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const data = JSON.parse(readFileSync(new URL('../../../contracts/featured-cards.json', import.meta.url), 'utf8'));
const cards = parseFeaturedCards(data);

describe('featured cards data file', () => {
  it('has the planned set with plain titles', () => {
    expect(cards.length).toBeGreaterThanOrEqual(6);
    for (const c of cards) expect(`${c.title} ${c.description}`).not.toMatch(/\b(action|blink)s?\b/i);
  });

  it.each(cards.map((c) => [c.title, c] as const))('"%s" is accepted by the API, signed by the creator', async (_t, card) => {
    const now = Math.floor(Date.now() / 1000);
    for (const origin of ['https://jebi.app', 'http://localhost:3130']) {
      const content = buildContent(card, THROWAWAY.address, origin, now);
      const body = JSON.parse(JSON.stringify(await signedBody(content, THROWAWAY)));
      const r = validateCreateCard(body, { baseUrl: origin });
      expect(r.ok, r.ok ? '' : r.error).toBe(true);
      if (!r.ok) return;
      expect(r.data.icon).toBe(`${origin}/img/cards/${card.picture}.jpg`);
      expect(cardContentHash(r.content)).toBe(cardContentHash(content));
      expect(await verifyCardSignature(r.content, r.signature, now)).toBeNull();
    }
  });

  it('fills $publisher with the publishing wallet', () => {
    const tip = cards.find((c) => c.stages.some((s) => s.params?.recipient === '$publisher'))!;
    const content = buildContent(tip, THROWAWAY.address.toLowerCase(), 'https://jebi.app', 1);
    expect((content.params as { stages: { params: Record<string, string> }[] }).stages[0].params.recipient).toBe(THROWAWAY.address);
  });

  it('a signature by another wallet is refused', async () => {
    const content = buildContent(cards[0], OFFICIAL_PUBLISHER, 'https://jebi.app', Math.floor(Date.now() / 1000));
    const body = await signedBody(content, THROWAWAY);
    expect(await verifyCardSignature(content, body.signature, content.issuedAt)).toMatch(/not the creator/);
  });
});

describe('publish-featured helpers', () => {
  it('sameCard: same title and blocks in order', () => {
    const card = cards[2];
    const item = { title: card.title, stages: card.stages.map((s) => ({ blockId: s.blockId })) };
    expect(sameCard(item, card)).toBe(true);
    expect(sameCard({ ...item, stages: [...item.stages].reverse() }, card)).toBe(false);
    expect(sameCard({ ...item, title: 'Other' }, card)).toBe(false);
  });

  it('refuses a bad data file', () => {
    expect(() => parseFeaturedCards({ cards: [{ ...cards[0], picture: 'cat' }] })).toThrow(/picture/);
    expect(() => parseFeaturedCards({ cards: [{ ...cards[0], stages: [{ blockId: 'no.such' }] }] })).toThrow(/unknown block/);
    expect(() => buildContent({ ...cards[1], stages: [{ blockId: 'jebi.eas.stamp' }] }, THROWAWAY.address, 'https://jebi.app', 1)).toThrow();
  });

  it('siteOrigin and envLine', () => {
    expect(siteOrigin(undefined)).toBe('https://jebi.app');
    expect(siteOrigin('http://localhost:3130/')).toBe('http://localhost:3130');
    expect(() => siteOrigin('http://jebi.app')).toThrow();
    expect(envLine(['a', null, 'b'])).toBe('JEBI_FEATURED_CARDS=a,b');
  });
});
