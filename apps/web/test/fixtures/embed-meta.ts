import type { CallGetResponse } from '@jebi/core';

/** GET /api/calls/zgtf819e on jebi.app (2026-12-03): a signed two-step card by the official wallet. */
export const EMBED_META = {
  icon: 'https://jebi.app/img/cards/chain.jpg',
  title: 'Wrap ETH, then pick a token',
  description: 'Wrap ETH into WETH, then buy an Ammora launch token you pick from the live list.',
  label: 'Stage 1/2 — Wrap ETH',
  links: { calls: [{ href: 'https://jebi.app/api/calls/zgtf819e?stage=0&amount={amount}', label: 'Stage 1/2 — Wrap ETH', parameters: [{ name: 'amount', label: 'Amount (ETH)', required: true }] }] },
  creator: { address: '0x18c9bc617ae03be5d877e49598c1485ae28eac18', dojang: { verified: true, source: 'giwa' }, signed: true },
  stages: [
    { index: 0, total: 2, blockId: 'giwa.weth.wrap', blockName: 'Wrap ETH into WETH', projectName: 'GIWA', projectVerified: true, chainId: 91342, label: 'Wrap ETH', routed: false, target: '0x4200000000000000000000000000000000000006' },
    {
      index: 1, total: 2, blockId: 'ammora.swap.buy', blockName: 'Ammora swap: pick a launch token', projectName: 'Ammora', projectVerified: true, chainId: 91342, label: 'Swap', routed: true,
      spenders: ['0x7e05b723abf92141474b7cf6d54c4447828c6f65'],
      approve: [{ token: '0x4200000000000000000000000000000000000006', symbol: 'WETH', spender: '0x7e05b723abf92141474b7cf6d54c4447828c6f65', spenderName: 'JEBI router' }],
    },
  ],
  stage: 0,
  chainId: 91342,
  trust: { dojang: { verified: true, source: 'giwa' }, blocksVerified: true },
} as unknown as CallGetResponse;
