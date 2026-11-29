/** The plain-Node signing helpers used by the seed / re-sign scripts match @jebi/core exactly (web audit C-2). */
import { describe, it, expect } from 'vitest';
import { hashTypedData } from 'viem';
import { cardContentHash, cardPublishTypedData } from '@jebi/core';
import * as script from '../../scripts/card-signing.mjs';

describe('card-signing.mjs parity', () => {
  it('hashes and builds the same PublishCard typed data as @jebi/core', () => {
    for (const icon of [undefined, 'https://www.jebi.app/img/cards/tip.jpg']) {
      const c = {
        template: 'chain', creator: '0x0a1301df431cC9B855620149B865a3aC62d35A75', title: 'Mint a JEBI GOURD', description: 'Mint one.',
        ...(icon ? { icon } : {}), params: { stages: [{ blockId: 'jebi.nft.mint', params: {} }] }, issuedAt: 1_800_000_000,
      };
      expect(script.cardContentHash(c)).toBe(cardContentHash(c));
      expect(hashTypedData(script.cardPublishTypedData(c) as unknown as Parameters<typeof hashTypedData>[0])).toBe(hashTypedData(cardPublishTypedData(c)));
    }
  });
});
