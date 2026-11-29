import { describe, it, expect } from 'vitest';
import { blockRegistry } from '@jebi/core';
import { cardKindOf } from '@jebi/ui';
import { previewMeta, suggestTitle, type LandingBlock } from '../src/app/_components/landing/preview';

const block = (id: string): LandingBlock => {
  const b = blockRegistry.get(id)!;
  return {
    id: b.id, name: b.name, label: b.label, description: b.description, category: b.category, chainId: b.chainId,
    routed: false, project: { id: b.project.id, name: b.project.name, verified: b.project.verified },
  };
};

describe('landing card preview', () => {
  it('suggests a title from the block labels, keeping acronyms', () => {
    expect(suggestTitle([])).toBe('Your card');
    expect(suggestTitle([block('jebi.nft.mint')])).toBe('Mint GOURD NFT');
    expect(suggestTitle([block('jebi.nft.mint'), block('giwa.weth.wrap')])).toBe('Mint NFT, then wrap ETH');
    expect(suggestTitle([block('jebi.nft.mint'), block('giwa.weth.wrap'), block('jebi.eth.transfer')])).toBe('Mint NFT, wrap ETH and send');
  });

  it('builds metadata in the GET /api/calls shape, one stage per block', () => {
    const blocks = [block('jebi.nft.mint'), block('giwa.weth.wrap'), block('jebi.eth.transfer')];
    const meta = previewMeta(blocks, { stage: 1 });
    expect(meta.stages).toHaveLength(3);
    expect(meta.stage).toBe(1);
    expect(meta.label).toBe('Stage 2/3 — Wrap ETH');
    expect(meta.links.calls[0].parameters).toEqual([]);
    expect(meta.trust?.blocksVerified).toBe(true);
    expect(cardKindOf(meta.stages).label).toBe('Chain call');
    expect(cardKindOf(previewMeta([block('jebi.nft.mint')]).stages).label).toBe('Mint');
  });

  it('clamps the stage', () => {
    expect(previewMeta([block('jebi.nft.mint')], { stage: 4 }).stage).toBe(0);
  });
});
