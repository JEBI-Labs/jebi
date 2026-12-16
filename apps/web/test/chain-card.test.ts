import { describe, it, expect } from 'vitest';
import { decodeFunctionData, parseAbi, parseEther } from 'viem';
import {
  JEBI_ROUTER_ABI, JEBI_NFT_ADDRESS, JEBI_NAMES_ADDRESS, cardIdOf, buildMintTx, createBlockRegistry, SEED_BLOCKS,
  type BlockDef,
} from '@jebi/core';
import { toGetResponse, toPostResponse, stageSummaries, stageTargets, CallError } from '../src/lib/call-logic';
import { validateCreateCard, toCardListItem, parseLimit, addressVariants } from '../src/lib/cards';

const CREATOR = '0x1111111111111111111111111111111111111111';
const ACCT = '0x2222222222222222222222222222222222222222' as const;
const RECIPIENT = '0x3333333333333333333333333333333333333333';
const UID = ('0x' + '4'.repeat(64)) as `0x${string}`;
const STAMP_SCHEMA = ('0x' + '1'.repeat(64)) as `0x${string}`;
const ROUTER = { address: '0x9999999999999999999999999999999999999999' as const, feeBps: 100 };
const BASE_URL = 'https://jebi.test';
const dojang = { verified: true, source: 'upbit' as const };
const base = { shortId: 'ab12cd34', creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png' };
const chain = (stages: unknown[]) => ({ ...base, template: 'chain', params: JSON.stringify({ stages }) });
const postOpts = (over: Record<string, unknown> = {}) => ({
  baseUrl: BASE_URL, stampSchemaUid: STAMP_SCHEMA, now: 1n, demoAttestations: { [ACCT]: UID }, ...over,
});

const single = chain([{ blockId: 'jebi.eth.transfer', params: { recipient: RECIPIENT } }]);
const twoStage = chain([
  { blockId: 'jebi.nft.mint', params: {}, label: 'Get a gourd' },
  { blockId: 'jebi.names.claim', params: {} },
]);

describe('chain card GET', () => {
  it('single block: plain label, user params as placeholders, no stage prefix', () => {
    const res = toGetResponse(single, { baseUrl: BASE_URL, dojang });
    expect(res.label).toBe('Send');
    expect(res.links.calls[0]).toEqual({
      href: 'https://jebi.test/api/calls/ab12cd34?amount={amount}', label: 'Send',
      parameters: [{ name: 'amount', label: 'Amount (ETH)', required: true }],
    });
    expect(res.stages).toEqual([{
      index: 0, total: 1, blockId: 'jebi.eth.transfer', blockName: 'Send ETH', category: 'transfer', projectName: 'JEBI',
      projectVerified: true, chainId: 91342, label: 'Send', routed: false, target: RECIPIENT.toLowerCase(),
    }]);
    expect(res.chainId).toBe(91342);
    expect(res.trust).toEqual({ dojang, blocksVerified: true });
    expect(res.commission).toBeUndefined();
  });
  it('two stages: Stage n/N labels and stage-prefixed hrefs', () => {
    const first = toGetResponse(twoStage, { baseUrl: BASE_URL, dojang });
    expect(first.label).toBe('Stage 1/2 — Get a gourd');
    expect(first.links.calls[0].href).toBe('https://jebi.test/api/calls/ab12cd34?stage=0');
    expect(first.links.calls[0].parameters).toBeUndefined();
    const second = toGetResponse(twoStage, { baseUrl: BASE_URL, dojang, stage: 1 });
    expect(second.label).toBe('Stage 2/2 — Claim name');
    expect(second.links.calls[0].href).toBe('https://jebi.test/api/calls/ab12cd34?stage=1&name={name}');
    expect(second.stage).toBe(1);
    expect(second.stages?.map((s) => s.blockId)).toEqual(['jebi.nft.mint', 'jebi.names.claim']);
    // A text input carries its rules, so the card can check what is typed before sending it.
    expect(second.links.calls[0].parameters).toEqual([{
      name: 'name', label: 'Your name (a-z, 0-9, -)', required: true,
      pattern: '[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])', minLength: 3, maxLength: 32,
      hint: 'Use lowercase letters, numbers and hyphens, 3–32 characters, not starting or ending with a hyphen.',
    }]);
  });
  it('UP name: GET exposes the rule; a bad name is a 400 in plain words', () => {
    const up = chain([{ blockId: 'giwa.upname.register', params: {} }]);
    expect(toGetResponse(up, { baseUrl: BASE_URL, dojang }).links.calls[0].parameters).toEqual([{
      name: 'name', label: 'Your name (a-z, 0-9, -)', required: true,
      pattern: '[a-z0-9-]{3,32}', minLength: 3, maxLength: 32,
      hint: 'Use lowercase letters, numbers and hyphens, 3–32 characters.',
    }]);
    try {
      toPostResponse(up, { name: 'JEBI_MASTER' }, ACCT, postOpts());
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CallError);
      expect((e as CallError).status).toBe(400);
      expect((e as Error).message).toBe('Your name: use lowercase letters, numbers and hyphens, 3–32 characters.');
    }
  });
  it('amount inputs carry no text rules', () => {
    expect(toGetResponse(single, { baseUrl: BASE_URL, dojang }).links.calls[0].parameters).toEqual([{ name: 'amount', label: 'Amount (ETH)', required: true }]);
  });
  it('commission metadata only on routed stages', () => {
    // A free mint has no typed amount: inclusive is false (any ETH would carry the fee on top).
    expect(toGetResponse(twoStage, { baseUrl: BASE_URL, dojang, router: ROUTER }).commission).toEqual({ bps: 100, router: ROUTER.address, inclusive: false });
    expect(toGetResponse(single, { baseUrl: BASE_URL, dojang, router: ROUTER }).commission).toEqual({ bps: 100, router: ROUTER.address, inclusive: true });
    expect(toGetResponse(twoStage, { baseUrl: BASE_URL, dojang, router: ROUTER, stage: 1 }).commission).toBeUndefined();
  });
  it('blocksVerified is false when any stage project is unverified', () => {
    const unverified: BlockDef = { ...SEED_BLOCKS[1], id: 'other.mint', project: { id: 'other', name: 'Other', verified: false } };
    const registry = createBlockRegistry([...SEED_BLOCKS, unverified]);
    const card = chain([{ blockId: 'jebi.nft.mint', params: {} }, { blockId: 'other.mint', params: {} }]);
    const res = toGetResponse(card, { baseUrl: BASE_URL, dojang, registry });
    expect(res.trust?.blocksVerified).toBe(false);
    expect(res.stages?.[1].projectVerified).toBe(false);
  });
  it('invalid stage → 400; broken definition / unknown block → 500', () => {
    expect(() => toGetResponse(twoStage, { baseUrl: BASE_URL, dojang, stage: 2 })).toThrow('invalid stage');
    for (const card of [chain([]), chain([{ blockId: 'gone.block', params: {} }]), { ...base, template: 'chain', params: '{}' }]) {
      try {
        toGetResponse(card, { baseUrl: BASE_URL, dojang });
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(CallError);
        expect((e as CallError).status).toBe(500);
      }
    }
  });
  it('legacy cards gain additive stage/trust fields', () => {
    const mint = { ...base, template: 'mint', params: JSON.stringify({ nftContract: JEBI_NFT_ADDRESS }) };
    const res = toGetResponse(mint, { baseUrl: BASE_URL, dojang, router: ROUTER });
    expect(res.label).toBe('Mint NFT');
    expect(res.stages?.[0]).toMatchObject({ blockId: 'jebi.nft.mint', projectVerified: true, routed: false });
    expect(res.commission).toBeUndefined(); // legacy templates are never routed
    const other = { ...base, template: 'mint', params: JSON.stringify({ nftContract: ACCT }) };
    expect(toGetResponse(other, { baseUrl: BASE_URL, dojang }).trust?.blocksVerified).toBe(false);
    const flow = { ...base, template: 'flow', params: JSON.stringify({ stages: [
      { kind: 'transfer', params: { recipient: RECIPIENT, token: null } },
      { kind: 'name', params: { registrar: JEBI_NAMES_ADDRESS } },
    ] }) };
    expect(stageSummaries(flow).map((s) => s.blockId)).toEqual(['jebi.eth.transfer', 'jebi.names.claim']);
  });
});

describe('chain card POST', () => {
  it('direct ETH send without a router (unchanged behaviour)', () => {
    const res = toPostResponse(single, { amount: '0.5' }, ACCT, postOpts());
    expect(res.transaction).toEqual({ to: RECIPIENT, data: '0x', value: parseEther('0.5').toString(), chainId: 91342 });
    expect(res.message).toBe(`Sending 0.5 ETH to ${RECIPIENT}`);
    expect(res.next).toBeUndefined();
    expect(res.commission).toBeUndefined();
  });
  it('routed ETH send → router.pay with the fee included in the typed amount and a plain-words message', () => {
    const res = toPostResponse(single, { amount: '1' }, ACCT, postOpts({ router: ROUTER }));
    expect(res.transaction.to).toBe(ROUTER.address);
    // Typed 1 ETH: msg.value never exceeds it; the recipient gets what is left after the 1%.
    expect(res.transaction.value).toBe('999999999999999999');
    const { functionName, args } = decodeFunctionData({ abi: JEBI_ROUTER_ABI, data: res.transaction.data });
    expect(functionName).toBe('pay');
    expect(args).toEqual([RECIPIENT, CREATOR, cardIdOf('ab12cd34'), ROUTER.feeBps]);
    expect(res.message).toBe(`Sending 1 ETH to ${RECIPIENT}. Includes a 1% JEBI commission: 0.0099009900990099 ETH of the 0.999999999999999999 ETH you send (0.990099009900990099 ETH reaches the app).`);
    expect(res.commission).toEqual({
      bps: 100, router: ROUTER.address, fee: '9900990099009900',
      amount: '990099009900990099', total: '999999999999999999', inclusive: true,
    });
  });
  it('a fixed price keeps the commission on top: the target still receives the exact price', () => {
    const transfer = SEED_BLOCKS.find((b) => b.id === 'jebi.eth.transfer')!;
    const fixed: BlockDef = { ...transfer, id: 'test.fixed.pay', value: { source: 'fixed', wei: parseEther('0.002').toString() } };
    const registry = createBlockRegistry([...SEED_BLOCKS, fixed]);
    const card = chain([{ blockId: 'test.fixed.pay', params: { recipient: RECIPIENT } }]);
    expect(toGetResponse(card, { baseUrl: BASE_URL, dojang, router: ROUTER, registry }).commission).toEqual({ bps: 100, router: ROUTER.address, inclusive: false });
    const res = toPostResponse(card, {}, ACCT, postOpts({ router: ROUTER, registry }));
    expect(res.transaction.value).toBe(parseEther('0.00202').toString());
    expect(res.commission).toMatchObject({ amount: parseEther('0.002').toString(), fee: parseEther('0.00002').toString(), inclusive: false });
    expect(res.message).toContain('on top of the 0.002 ETH price');
  });
  it('1 wei typed goes through whole (the ETH fee rounds down to 0)', () => {
    expect(toPostResponse(single, { amount: '0.000000000000000001' }, ACCT, postOpts({ router: ROUTER })).transaction.value).toBe('1');
  });
  it('two stages: mint (routed via route()) then name (never routed), with next links', () => {
    const first = toPostResponse(twoStage, { stage: '0' }, ACCT, postOpts({ router: ROUTER }));
    const { functionName, args } = decodeFunctionData({ abi: JEBI_ROUTER_ABI, data: first.transaction.data });
    expect(functionName).toBe('route');
    const mint = buildMintTx({ nftContract: JEBI_NFT_ADDRESS, account: ACCT });
    expect(args).toEqual([mint.to, mint.data, CREATOR, cardIdOf('ab12cd34'), ROUTER.feeBps]);
    expect(first.transaction.value).toBe('0');
    expect(first.message).toContain('no commission');
    expect(first.next).toEqual({ href: 'https://jebi.test/api/calls/ab12cd34?stage=1' });

    const second = toPostResponse(twoStage, { stage: '1', name: 'jebi-dev' }, ACCT, postOpts({ router: ROUTER }));
    expect(second.transaction.to).toBe(JEBI_NAMES_ADDRESS);
    expect(second.message).toBe('Claiming jebi-dev.jebi');
    expect(second.next).toBeUndefined();
    expect(second.commission).toBeUndefined();
  });
  it('without a router the mint stage is the direct call', () => {
    const res = toPostResponse(twoStage, {}, ACCT, postOpts());
    expect(res.transaction).toEqual(buildMintTx({ nftContract: JEBI_NFT_ADDRESS, account: ACCT }));
    expect(res.message).toBe('Minting 1 GOURD');
  });
  it('name stage: the DOJANG gate is on chain (JebiNames reads DojangScroll), so no attestation is needed', () => {
    const res = toPostResponse(twoStage, { stage: '1', name: 'jebi-dev' }, ACCT, postOpts({ demoAttestations: {} }));
    expect(res.transaction.to).toBe(JEBI_NAMES_ADDRESS);
    expect(decodeFunctionData({ abi: parseAbi(['function claim(string name)']), data: res.transaction.data }).args).toEqual(['jebi-dev']);
  });
  it('bad user input → 400 with the builder message; bad stage → 400', () => {
    for (const [query, msg] of [[{ amount: 'abc' }, 'invalid amount: abc'], [{}, 'missing amount'], [{ amount: '0' }, 'amount must be positive'], [{ stage: '1' }, 'invalid stage'], [{ stage: 'x' }, 'invalid stage']] as const) {
      try {
        toPostResponse(single, query as Record<string, string>, ACCT, postOpts());
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(CallError);
        expect((e as CallError).status).toBe(400);
        expect((e as Error).message).toContain(msg);
      }
    }
  });
  it('stageTargets: direct target per stage and routed flag', () => {
    expect(stageTargets(twoStage, { router: ROUTER })).toEqual([
      { index: 0, chainId: 91342, target: JEBI_NFT_ADDRESS.toLowerCase(), routed: true },
      { index: 1, chainId: 91342, target: JEBI_NAMES_ADDRESS.toLowerCase(), routed: false },
    ]);
    expect(stageTargets(single)).toEqual([{ index: 0, chainId: 91342, target: RECIPIENT, routed: false }]);
    const legacy = { ...base, template: 'transfer', params: JSON.stringify({ recipient: RECIPIENT, token: ACCT }) };
    expect(stageTargets(legacy)[0].target).toBe(ACCT);
  });
});

describe('POST /api/blinks validation', () => {
  const opts = { baseUrl: 'https://jebi.test' };
  const body = (over: Record<string, unknown>) => ({ template: 'chain', creator: CREATOR, title: 't', description: 'd', issuedAt: 1_800_000_000, signature: `0x${'11'.repeat(65)}`, ...over });
  it('accepts and normalises a valid chain card', () => {
    const res = validateCreateCard(body({ params: { stages: [{ blockId: 'jebi.eth.transfer', params: { recipient: ` ${RECIPIENT} ` } }] } }), opts);
    expect(res).toMatchObject({ ok: true, data: expect.objectContaining({ icon: 'https://jebi.test/card-icon.png', params: { stages: [{ blockId: 'jebi.eth.transfer', params: { recipient: RECIPIENT } }] } }) });
  });
  it('rejects unknown blocks and missing/invalid creator params', () => {
    expect(validateCreateCard(body({ params: { stages: [{ blockId: 'nope' }] } }), opts)).toEqual({ ok: false, error: 'stage 1: unknown block nope' });
    expect(validateCreateCard(body({ params: { stages: [{ blockId: 'jebi.eth.transfer', params: {} }] } }), opts))
      .toEqual({ ok: false, error: 'stage 1: missing recipient (Recipient address)' });
    expect(validateCreateCard(body({ params: { stages: [{ blockId: 'jebi.nft.mint' }, { blockId: 'jebi.eas.stamp', params: { eventId: 'x'.repeat(256) } }] } }), opts).ok).toBe(true);
    expect(validateCreateCard(body({ params: { stages: [{ blockId: 'jebi.nft.mint' }, { blockId: 'jebi.eas.stamp', params: { eventId: 'x'.repeat(300) } }] } }), opts))
      .toEqual({ ok: false, error: 'stage 2: params must be strings of at most 256 characters' });
    expect(validateCreateCard(body({ params: {} }), opts)).toEqual({ ok: false, error: 'a card needs 1-5 stages' });
  });
  it('bad template / creator / fields; legacy templates are no longer creatable', () => {
    expect(validateCreateCard(body({ template: 'bogus' }), opts)).toEqual({ ok: false, error: 'bad template' });
    expect(validateCreateCard(body({ creator: 'x' }), opts)).toEqual({ ok: false, error: 'bad creator' });
    expect(validateCreateCard(body({ title: '' }), opts)).toEqual({ ok: false, error: 'missing title' });
    expect(validateCreateCard(body({ template: 'mint', params: { nftContract: 'unchecked' } }), opts)).toMatchObject({ ok: false, error: expect.stringMatching(/legacy templates/) });
  });
});

describe('card listing helpers', () => {
  it('toCardListItem', () => {
    const item = toCardListItem({ ...twoStage, createdAt: new Date('2026-01-01T00:00:00Z') }, 3, { baseUrl: BASE_URL });
    expect(item).toMatchObject({ shortId: 'ab12cd34', url: 'https://jebi.test/b/ab12cd34', template: 'chain', executions: 3, createdAt: '2026-01-01T00:00:00.000Z' });
    expect(item.stages).toHaveLength(2);
    expect(toCardListItem({ ...chain([]), createdAt: new Date() }, 0, { baseUrl: BASE_URL }).stages).toEqual([]);
  });
  it('parseLimit / addressVariants', () => {
    expect(parseLimit(null, 20, 50)).toBe(20);
    expect(parseLimit('500', 20, 50)).toBe(50);
    expect(parseLimit('0', 20, 50)).toBe(1);
    expect(() => parseLimit('x', 20, 50)).toThrow('invalid limit');
    expect(addressVariants('0x0a1301df431cc9b855620149b865a3ac62d35a75')).toContain('0x0a1301df431cC9B855620149B865a3aC62d35A75');
  });
});
