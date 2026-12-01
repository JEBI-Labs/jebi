import { describe, expect, it } from 'vitest';
import type { BlockInfo, ParamField } from '@jebi/core';
import {
  buildCreateBody, earningLines, quickStarts, signedCreateRequest, stageErrorOf, toComposerBlock, validateDraft, validateField, type CardDraft,
} from '../utils/compose';
import { recoverTypedDataAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { cardContentHash, CARD_PUBLISH_NOTICE, AMMORA_CURVES, blockCreatorParams, blockRegistry, initialParamValue, pickerOptions } from '@jebi/core';

const field = (over: Partial<ParamField>): ParamField => ({
  name: 'x', label: 'Value', source: 'creator', unit: 'raw', kind: 'integer', required: true, ...over,
});

describe('validateField', () => {
  it('closed lists (an Ammora curve): only an offered option passes; retired ones are not offered', () => {
    const curve = blockCreatorParams(blockRegistry.get('ammora.curve.buy')!)[0];
    const live = AMMORA_CURVES[0].value;
    expect(initialParamValue(curve)).toBe(live);
    expect(validateField(curve, live)).toBeNull();
    expect(validateField(curve, live.toLowerCase())).toBeNull();
    expect(validateField(curve, '0x5Cd191D81F460D08247CD96722148C0D29D1BC91')).toBe('Choose one of the listed options.');
    const retired = AMMORA_CURVES.find((c) => 'retired' in c)!.value;
    expect(validateField(curve, retired)).toBe('Choose one of the listed options.');
    expect(pickerOptions(curve)!.map((o) => o.value)).not.toContain(retired);
  });
  it('requires a value unless there is a default', () => {
    expect(validateField(field({ label: 'Recipient', kind: 'address', unit: 'address' }), '  ')).toBe('Recipient is required.');
    expect(validateField(field({ kind: 'integer', default: '5' }), '')).toBeNull();
  });
  it('checks addresses, including checksums', () => {
    const f = field({ kind: 'address', unit: 'address' });
    expect(validateField(f, '0x5Cd191D81F460D08247CD96722148C0D29D1BC91')).toBeNull();
    expect(validateField(f, '0x5cd191d81f460d08247cd96722148c0d29d1bc91')).toBeNull();
    expect(validateField(f, '0x5Cd191D81F460D08247CD96722148C0D29D1BC9')).toMatch(/valid 0x address/);
    expect(validateField(f, '0x5CD191D81F460D08247cd96722148C0D29D1BC91')).toMatch(/valid 0x address/);
  });
  it('checks amounts against decimals and zero', () => {
    const f = field({ kind: 'amount', unit: { decimals: 6 } as never, decimals: 6 });
    expect(validateField(f, '1.5')).toBeNull();
    expect(validateField(f, '1.1234567')).toBe('At most 6 decimal places.');
    expect(validateField(f, '0')).toBe('Must be greater than zero.');
    expect(validateField({ ...f, allowZero: true }, '0')).toBeNull();
    expect(validateField(f, 'abc')).toBe('Enter a number such as 0.01.');
  });
  it('checks string length and pattern', () => {
    const f = field({ kind: 'string', unit: 'string', minLength: 3, maxLength: 32, pattern: '[a-z0-9-]+' });
    expect(validateField(f, 'ok-name')).toBeNull();
    expect(validateField(f, 'ab')).toBe('Must be 3–32 characters.');
    expect(validateField(f, 'Bad_Name')).toBe('This value is not in the required format.');
  });
  it('checks integers, hex and bools', () => {
    expect(validateField(field({ kind: 'integer' }), '1.5')).toBe('Enter a whole number.');
    expect(validateField(field({ kind: 'integer' }), '0')).toBe('Must be greater than zero.');
    expect(validateField(field({ kind: 'hex', unit: 'hex' }), '0xabc')).toBe('Enter 0x-prefixed hex bytes.');
    expect(validateField(field({ kind: 'hex', unit: 'hex' }), '0xabcd')).toBeNull();
    expect(validateField(field({ kind: 'bool', unit: 'bool' }), 'maybe')).toBe('Choose yes or no.');
  });
});

const block = (over: Partial<BlockInfo>): BlockInfo => ({
  id: 'jebi.eth.transfer', project: { id: 'jebi', name: 'JEBI', verified: true }, name: 'Send ETH', description: 'Send ETH.',
  category: 'transfer', chainId: 91342, target: '0x0000000000000000000000000000000000000001', abi: '', args: [],
  routable: true, label: 'Send', creatorParams: [], userParams: [], ...over,
} as BlockInfo);

const transfer = toComposerBlock(block({
  creatorParams: [field({ name: 'recipient', label: 'Recipient', kind: 'address', unit: 'address' })],
}));
const mint = toComposerBlock(block({ id: 'jebi.nft.mint', name: 'Mint GOURD NFT', category: 'mint' }));
const bridge = toComposerBlock(block({ id: 'giwa.bridge.deposit-eth', name: 'Bridge', category: 'bridge', chainId: 11155111, routable: false, project: { id: 'giwa', name: 'GIWA', verified: true } }));
const wrap = toComposerBlock(block({ id: 'giwa.weth.wrap', name: 'Wrap', category: 'other', routable: false }));
const buy = toComposerBlock(block({ id: 'ammora.curve.buy', name: 'Buy', category: 'swap', routable: false, project: { id: 'ammora', name: 'Ammora', verified: true }, args: [{ source: 'creatorAddress' }] as never }));
const name = toComposerBlock(block({ id: 'jebi.names.claim', name: 'Claim name', category: 'identity', builtin: 'name', routable: false }));

describe('composer block facts', () => {
  it('derives routing, referral, gating and approvals', () => {
    expect(transfer.routed).toBe(true);
    expect(bridge.routed).toBe(false); // L1 stage is never routed
    expect(name.routed).toBe(false);
    expect(name.gated).toBe(true);
    expect(buy.referral).toBe(true);
    expect(toComposerBlock(block({ approvals: [{ token: '0x1', spender: 'target', amount: '1' }] as never })).needsApproval).toBe(true);
  });
  it('offers the site’s three quick starts', () => {
    expect(quickStarts([transfer, mint, bridge, wrap, buy]).map((p) => p.name)).toEqual(['Tip jar', 'Free mint', 'Bridge, wrap, buy']);
    expect(quickStarts([transfer, mint, bridge, wrap, buy])[2].ids).toEqual(['giwa.bridge.deposit-eth', 'giwa.weth.wrap', 'ammora.curve.buy']);
    expect(quickStarts([transfer, mint]).map((p) => p.name)).toEqual(['Tip jar', 'Free mint', 'Mint, then tip']);
  });
  it('explains commission and referral earnings', () => {
    const lines = earningLines([transfer, buy]);
    expect(lines[0]).toMatch(/Commission on Send ETH: a 1% commission is included in what runners spend.*0.7% of the amount is yours/);
    expect(lines[1]).toMatch(/Referral on Buy.*Ammora/);
    expect(earningLines([mint].map((b) => ({ ...b, routed: false })))).toEqual([]);
  });
});

describe('draft validation and the create body', () => {
  const byId = new Map([transfer, mint].map((b) => [b.id, b]));
  const draft = (over: Partial<CardDraft> = {}): CardDraft => ({
    title: 'Tip me', description: 'Send a little ETH.', icon: '',
    stages: [{ uid: 1, blockId: 'jebi.eth.transfer', label: '', params: { recipient: '0x5Cd191D81F460D08247CD96722148C0D29D1BC91' } }],
    ...over,
  });
  it('accepts a complete draft', () => {
    expect(validateDraft(draft(), byId)).toEqual({});
  });
  it('keys errors by stage uid and field', () => {
    const e = validateDraft(draft({ title: ' ', description: '', icon: 'ftp://x', stages: [{ uid: 7, blockId: 'jebi.eth.transfer', label: 'x'.repeat(65), params: { recipient: 'nope' } }] }), byId);
    expect(Object.keys(e).sort()).toEqual(['description', 'icon', 's7.label', 's7.recipient', 'title']);
    expect(validateDraft(draft({ stages: [] }), byId).stages).toBe('Add at least one block.');
  });
  it('builds a chain-card body with trimmed values and the default icon', () => {
    const body = buildCreateBody(draft({ title: '  Tip me ', stages: [
      { uid: 1, blockId: 'jebi.nft.mint', label: ' Mint it ', params: {} },
      { uid: 2, blockId: 'jebi.eth.transfer', label: '', params: { recipient: ' 0x5Cd191D81F460D08247CD96722148C0D29D1BC91 ' } },
    ] }), byId, '0xCreator', 'https://www.jebi.app/card-icon.png');
    expect(body).toEqual({
      template: 'chain', creator: '0xCreator', title: 'Tip me', description: 'Send a little ETH.',
      icon: 'https://www.jebi.app/card-icon.png',
      params: { stages: [
        { blockId: 'jebi.nft.mint', params: {}, label: 'Mint it' },
        { blockId: 'jebi.eth.transfer', params: { recipient: '0x5Cd191D81F460D08247CD96722148C0D29D1BC91' } },
      ] },
    });
  });
  it('signs the publish request over the content hash (web audit C-2), the site/server builder', async () => {
    const creator = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
    const body = buildCreateBody(draft(), byId, creator.address, 'https://www.jebi.app/card-icon.png');
    const req = signedCreateRequest(body, 1_800_000_000);
    expect(req.typedData.message).toMatchObject({ notice: CARD_PUBLISH_NOTICE, title: 'Tip me', creator: creator.address, issuedAt: 1_800_000_000n });
    expect(req.typedData.message.contentHash).toBe(cardContentHash({ ...body, issuedAt: 1_800_000_000 }));
    expect(JSON.parse(req.json).primaryType).toBe('PublishCard');
    const signature = await creator.signTypedData(req.typedData);
    expect(await recoverTypedDataAddress({ ...req.typedData, signature })).toBe(creator.address);
    expect(req.body(signature)).toEqual({ ...body, issuedAt: 1_800_000_000, signature });
  });
  it('maps "stage N: …" API errors back to a stage', () => {
    expect(stageErrorOf('stage 2: missing recipient (Recipient address)')).toEqual({ stage: 1, message: 'missing recipient (Recipient address)' });
    expect(stageErrorOf('bad creator')).toBeNull();
  });
});

describe('on-chain registry mark', () => {
  it('says the record in the site’s words, and nothing without one', async () => {
    const { onchainText } = await import('../utils/compose');
    expect(onchainText(undefined)).toBeNull();
    expect(onchainText({ registered: false, status: 'none', registrant: null, specHashMatches: false })).toEqual({ text: 'Not on chain', good: false });
    expect(onchainText({ registered: true, status: 'proposed', registrant: '0x1', specHashMatches: true } as never)?.text).toBe('On chain: proposed');
    expect(onchainText({ registered: true, status: 'verified', registrant: '0x1', specHashMatches: true } as never)).toEqual({ text: 'Verified on chain', good: true });
    expect(onchainText({ registered: true, status: 'verified', registrant: '0x1', specHashMatches: false } as never)?.text).toBe('On chain, definition differs');
  });
});
