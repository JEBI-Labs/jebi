import { describe, it, expect } from 'vitest';
import { decodeFunctionData, parseAbi } from 'viem';
import { JEBI_DEPLOYMENTS, JEBI_NAMES_ADDRESS } from '@jebi/core';
import { toGetResponse, toPostResponse, CallError } from '../src/lib/call-logic';

const base = {
  id: '1', shortId: 'ab12cd34', creator: '0x1111111111111111111111111111111111111111',
  title: 'Send me ETH', description: 'demo', icon: 'https://x.test/i.png', createdAt: new Date(),
};
const dojang = { verified: true, source: 'upbit' as const };
const ACCT = '0x2222222222222222222222222222222222222222' as const;
const REGISTRAR = '0x3333333333333333333333333333333333333333' as const;
const UID = ('0x' + '4'.repeat(64)) as `0x${string}`;
const STAMP_SCHEMA = ('0x' + '1'.repeat(64)) as `0x${string}`;
const BASE_URL = 'https://jebi.test';
// Every caller passes the same opts shape; only demoAttestations varies per test.
const postOpts = (demoAttestations: Record<string, `0x${string}`>) =>
  ({ baseUrl: BASE_URL, stampSchemaUid: STAMP_SCHEMA, now: 1n, demoAttestations });

const NAME_PARAM = {
  name: 'name', label: 'Your name (a-z, 0-9, -)', required: true,
  pattern: '[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])', minLength: 3, maxLength: 32,
  hint: 'Use lowercase letters, numbers and hyphens, 3–32 characters, not starting or ending with a hyphen.',
};

describe('toGetResponse', () => {
  it('transfer: exposes amount input bound to POST href', () => {
    const blink = { ...base, template: 'transfer', params: JSON.stringify({ recipient: base.creator, token: null }) };
    const res = toGetResponse(blink as any, { baseUrl: 'https://jebi.test', dojang });
    expect(res.links.calls[0].href).toBe('https://jebi.test/api/calls/ab12cd34?amount={amount}');
    expect(res.links.calls[0].parameters?.[0].name).toBe('amount');
    expect(res.creator).toEqual({ address: base.creator, dojang, signed: false });
  });
  it('mint: single button without parameters', () => {
    const blink = { ...base, template: 'mint', params: JSON.stringify({ nftContract: ACCT }) };
    const res = toGetResponse(blink as any, { baseUrl: 'https://jebi.test', dojang });
    expect(res.links.calls[0].parameters ?? []).toHaveLength(0);
  });
  it('name: exposes a name input bound to POST href', () => {
    const blink = { ...base, template: 'name', params: JSON.stringify({ registrar: REGISTRAR }) };
    const res = toGetResponse(blink as any, { baseUrl: 'https://jebi.test', dojang });
    expect(res.label).toBe('Claim name');
    expect(res.links.calls[0].href).toBe('https://jebi.test/api/calls/ab12cd34?name={name}');
    expect(res.links.calls[0].parameters).toEqual([
      NAME_PARAM,
    ]);
  });
});

describe('toPostResponse', () => {
  it('transfer builds native tx from amount query', () => {
    const blink = { ...base, template: 'transfer', params: JSON.stringify({ recipient: base.creator, token: null }) };
    const res = toPostResponse(blink as any, { amount: '0.1' }, ACCT, postOpts({}));
    expect(res.transaction.to).toBe(base.creator);
    expect(res.transaction.chainId).toBe(91342);
  });
  it('mint mints to the caller account', () => {
    const blink = { ...base, template: 'mint', params: JSON.stringify({ nftContract: ACCT }) };
    const res = toPostResponse(blink as any, {}, base.creator as any, postOpts({}));
    expect(res.transaction.to).toBe(ACCT);
  });
  it('rejects bad amount with status 400', () => {
    const blink = { ...base, template: 'transfer', params: JSON.stringify({ recipient: base.creator, token: null }) };
    try {
      toPostResponse(blink as any, { amount: 'nope' }, ACCT, postOpts({}));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CallError);
      expect((e as CallError).status).toBe(400);
    }
  });

  describe('name', () => {
    const blink = { ...base, template: 'name', params: JSON.stringify({ registrar: REGISTRAR }) };
    const verified = { [ACCT.toLowerCase()]: UID };

    it('builds a claim tx against the registrar for a verified account', () => {
      const res = toPostResponse(blink as any, { name: 'jebi-dev' }, ACCT, postOpts(verified));
      expect(res.transaction.to).toBe(REGISTRAR);
      expect(res.transaction.value).toBe('0');
      expect(res.message).toBe('Claiming jebi-dev.jebi');
    });
    it('looks the attestation up case-insensitively', () => {
      const upper = ACCT.toUpperCase().replace('0X', '0x') as `0x${string}`;
      expect(() => toPostResponse(blink as any, { name: 'jebi-dev' }, upper, postOpts(verified))).not.toThrow();
    });
    it('needs no attestation: JebiNames checks Dojang on chain, so any account gets claim(name)', () => {
      const res = toPostResponse(blink as any, { name: 'jebi-dev' }, ACCT, postOpts({}));
      const d = decodeFunctionData({ abi: parseAbi(['function claim(string name)']), data: res.transaction.data });
      expect(d.args).toEqual(['jebi-dev']);
    });
    it('a legacy card on the retired demo registrar claims on the current JebiNames', () => {
      const old = { ...base, template: 'name', params: JSON.stringify({ registrar: JEBI_DEPLOYMENTS.legacy['JebiNames (demo)'] }) };
      expect(toPostResponse(old as any, { name: 'jebi-dev' }, ACCT, postOpts({})).transaction.to).toBe(JEBI_NAMES_ADDRESS);
    });
    it('rejects a malformed name from the query with status 400', () => {
      for (const name of ['ab', 'UPPER', '-lead', '']) {
        try {
          toPostResponse(blink as any, { name }, ACCT, postOpts(verified));
          expect.unreachable();
        } catch (e) {
          expect(e, name).toBeInstanceOf(CallError);
          expect((e as CallError).status, name).toBe(400);
        }
      }
    });
  });
});

describe('flow', () => {
  const stages = [
    { kind: 'mint', label: 'Mint a GOURD', params: { nftContract: ACCT } },
    { kind: 'name', params: { registrar: REGISTRAR } },
  ];
  const blink = { ...base, template: 'flow', params: JSON.stringify({ stages }) };
  const verified = { [ACCT.toLowerCase()]: UID };
  const get = (stage?: number) => toGetResponse(blink as any, { baseUrl: BASE_URL, dojang, stage });

  it('GET renders the first stage by default', () => {
    const res = get();
    expect(res.label).toBe('Stage 1/2 — Mint a GOURD');
    expect(res.title).toBe(base.title);
    expect(res.links.calls[0].href).toBe('https://jebi.test/api/calls/ab12cd34?stage=0');
    expect(res.links.calls[0].parameters ?? []).toHaveLength(0);
  });

  it('GET renders a later stage with that kind inputs and placeholders', () => {
    const res = get(1);
    expect(res.label).toBe('Stage 2/2 — Claim name');
    expect(res.links.calls[0].href).toBe('https://jebi.test/api/calls/ab12cd34?stage=1&name={name}');
    expect(res.links.calls[0].parameters).toEqual([
      NAME_PARAM,
    ]);
  });

  it('GET rejects a stage outside the flow with status 400', () => {
    for (const stage of [2, -1, 1.5, Number.NaN]) {
      try {
        get(stage);
        expect.unreachable();
      } catch (e) {
        expect(e, String(stage)).toBeInstanceOf(CallError);
        expect((e as CallError).status, String(stage)).toBe(400);
        expect((e as CallError).message, String(stage)).toBe('invalid stage');
      }
    }
  });

  it('GET rejects a malformed flow definition with status 500', () => {
    const broken = [
      { stages: [stages[0]] },
      { stages: [...stages, ...stages, ...stages] },
      { stages: [stages[0], { kind: 'bogus', params: {} }] },
      {},
    ];
    for (const params of broken) {
      const bad = { ...base, template: 'flow', params: JSON.stringify(params) };
      try {
        toGetResponse(bad as any, { baseUrl: BASE_URL, dojang });
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(CallError);
        expect((e as CallError).status).toBe(500);
        expect((e as CallError).message).toBe('invalid flow definition');
      }
    }
  });

  it('POST builds the stage tx and points at the next stage', () => {
    const res = toPostResponse(blink as any, { stage: '0' }, ACCT, postOpts(verified));
    expect(res.transaction.to).toBe(ACCT);
    expect(res.message).toBe('Minting 1 GOURD');
    expect(res.next).toEqual({ href: 'https://jebi.test/api/calls/ab12cd34?stage=1' });
  });

  it('POST defaults to the first stage when no stage is given', () => {
    const res = toPostResponse(blink as any, {}, ACCT, postOpts(verified));
    expect(res.next?.href).toBe('https://jebi.test/api/calls/ab12cd34?stage=1');
  });

  it('POST on the last stage has no next link', () => {
    const res = toPostResponse(blink as any, { stage: '1', name: 'jebi-dev' }, ACCT, postOpts(verified));
    expect(res.transaction.to).toBe(REGISTRAR);
    expect(res.next).toBeUndefined();
  });

  it('POST rejects a malformed or out-of-range stage with status 400', () => {
    for (const stage of ['nope', '2', '-1', '1.5']) {
      try {
        toPostResponse(blink as any, { stage }, ACCT, postOpts(verified));
        expect.unreachable();
      } catch (e) {
        expect(e, stage).toBeInstanceOf(CallError);
        expect((e as CallError).status, stage).toBe(400);
        expect((e as CallError).message, stage).toBe('invalid stage');
      }
    }
  });

  it('leaves standalone templates untouched by a stray stage param', () => {
    const transfer = { ...base, template: 'transfer', params: JSON.stringify({ recipient: base.creator, token: null }) };
    const res = toGetResponse(transfer as any, { baseUrl: BASE_URL, dojang, stage: 3 });
    expect(res.label).toBe('Send');
    expect(res.links.calls[0].href).toBe('https://jebi.test/api/calls/ab12cd34?amount={amount}');

    const post = toPostResponse(transfer as any, { amount: '0.1', stage: '3' }, ACCT, postOpts({}));
    expect(post.transaction.to).toBe(base.creator);
    expect(post.next).toBeUndefined();
  });
});
