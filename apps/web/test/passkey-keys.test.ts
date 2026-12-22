/** Passkey keys, the account, the operation and its hash: against values read from the live contracts. */
import { describe, expect, it, vi } from 'vitest';
import type { Hex } from 'viem';
import { CHAIN_ID, encodePaymasterData, JEBI_NFT_ADDRESS, PAYMASTER_SIGNATURE_MAGIC, userOpHashV09, type CallGetResponse, type RpcUserOperation } from '@jebi/core';
import { checkAssertionContext, commonKey, keyFromSpki, parseKey, PasskeyMismatch, possibleKeys, sameKey, signatureParts, signedBy, type PublicKey } from '../src/app/_lib/passkey/keys';
import { accountOf, cardCall, checkedHash, draftOperation, sponsoredUntil, UnsafeOperation } from '../src/app/_lib/passkey/operation';
import { hostMatches, inAppBrowser, openInBrowserLink } from '../src/app/_lib/passkey/environment';
import { isLimit, serviceMessage, ServiceError, sponsorService, NoAnswer } from '../src/app/_lib/passkey/service';
import { passkeyStore } from '../src/app/_lib/passkey/store';
import live from './fixtures/passkey-live.json';
import { memoryStorage, NOW, ORIGIN, PAYMASTER, RP, softPasskey, sponsorFields } from './passkey-helpers';

const CHALLENGE = `0x${'5a'.repeat(32)}` as Hex;
const ctx = { challenge: CHALLENGE, rpId: RP, origin: ORIGIN };
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const mintMeta = {
  stages: [{ blockId: 'jebi.nft.mint', target: JEBI_NFT_ADDRESS.toLowerCase() }], creator: { address: '0x1111111111111111111111111111111111111111' },
} as unknown as CallGetResponse;

describe('parity with the live contracts', () => {
  it('the account address is the factory’s', () => {
    expect(accountOf(live.key as PublicKey).toLowerCase()).toBe(live.account.toLowerCase());
  });
  it.each(live.cases)('the hash is EntryPoint v0.9’s: $name', ({ op, hash }) => {
    expect(userOpHashV09(op as RpcUserOperation, CHAIN_ID)).toBe(hash);
  });
});

describe('finding a key again from signatures', () => {
  it('one signature leaves two keys with the right one among them, two leave exactly it', () => {
    for (let i = 0; i < 25; i++) {
      const p = softPasskey();
      const one = possibleKeys(p.confirm(CHALLENGE));
      const two = possibleKeys(p.confirm(`0x${'01'.repeat(32)}`));
      expect(one).toHaveLength(2);
      expect(one.some((k) => sameKey(k, p.key))).toBe(true);
      expect(commonKey(one, two)).toEqual(p.key);
    }
  });
  it('confirmations of two passkeys share no key', () => {
    expect(commonKey(possibleKeys(softPasskey().confirm(CHALLENGE)), possibleKeys(softPasskey().confirm(CHALLENGE)))).toBeNull();
    expect(commonKey([], [])).toBeNull();
  });
  it('a broken signature leads to no key', () => {
    const a = softPasskey().confirm(CHALLENGE);
    expect(possibleKeys({ ...a, signature: a.signature.slice(0, 20) })).toEqual([]);
    expect(possibleKeys({ ...a, signature: new Uint8Array() })).toEqual([]);
  });
  it('both halves of s verify, and what is sent has the low one', () => {
    let high = 0;
    for (let i = 0; i < 25; i++) {
      const p = softPasskey();
      const a = p.confirm(CHALLENGE);
      expect(signedBy(a, p.key)).toBe(true);
      if (BigInt(signatureParts(a).s) > P256_N / 2n) high++;
    }
    expect(high).toBeGreaterThan(0);
  });
  it('another key, or changed data, does not verify', () => {
    const p = softPasskey();
    const a = p.confirm(CHALLENGE);
    expect(signedBy(a, softPasskey().key)).toBe(false);
    expect(signedBy({ ...a, clientDataJSON: a.clientDataJSON.replace('jebi.app', 'jebi.apq') }, p.key)).toBe(false);
  });
});

describe('what a confirmation must be bound to', () => {
  const p = softPasskey();
  it('accepts this challenge, site and page with the user verified', () => {
    expect(() => checkAssertionContext(p.confirm(CHALLENGE), ctx)).not.toThrow();
  });
  it.each([
    ['another challenge', { challenge: `0x${'00'.repeat(32)}` as Hex }], ['another site', { rpId: 'evil.example' }], ['another page', { origin: 'https://evil.example' }],
    ['a frame', { crossOrigin: true }], ['a registration', { type: 'webauthn.create' }], ['no user verification', { flags: 0x01 }], ['nobody present', { flags: 0x04 }],
  ])('refuses %s', (_n, tamper) => {
    expect(() => checkAssertionContext(p.confirm(CHALLENGE, tamper), ctx)).toThrow(PasskeyMismatch);
  });
});

describe('public keys from the browser', () => {
  it('reads the SPKI form and refuses anything else', () => {
    const p = softPasskey();
    expect(keyFromSpki(p.spki)).toEqual(p.key);
    expect(keyFromSpki(null)).toBeNull();
    expect(keyFromSpki(p.spki.slice(0, 80))).toBeNull();
    const other = new Uint8Array(p.spki.slice(0)); other[20] ^= 1;
    expect(keyFromSpki(other.buffer)).toBeNull();
  });
  it('refuses a point that is not on the curve', () => {
    expect(parseKey(`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`)).toBeNull();
    expect(parseKey(`0x${'00'.repeat(32)}`, `0x${'00'.repeat(32)}`)).toBeNull();
    expect(parseKey(1, null)).toBeNull();
  });
});

describe('which cards', () => {
  const account = accountOf(softPasskey().key);
  const card = (stages: unknown[]) => cardCall({ ...mintMeta, stages } as never, account);
  it('one free sponsorable block', () => {
    const c = card([{ blockId: 'jebi.nft.mint' }])!;
    expect(c.target).toBe(JEBI_NFT_ADDRESS);
    expect(c.data.toLowerCase()).toBe(`0x6a627842${'0'.repeat(24)}${account.slice(2).toLowerCase()}`);
  });
  it.each([
    ['two blocks', [{ blockId: 'jebi.nft.mint' }, { blockId: 'jebi.nft.mint' }]], ['a block that sends ETH', [{ blockId: 'jebi.eth.transfer' }]],
    ['a block that is not sponsored', [{ blockId: 'jebi.eas.stamp' }]], ['an unknown block', [{ blockId: 'x.y' }]], ['a legacy card', [{ blockId: null }]], ['no blocks', []],
    ['a card that names another contract', [{ blockId: 'jebi.nft.mint', target: '0x2222222222222222222222222222222222222222' }]],
  ])('not %s', (_n, stages) => expect(card(stages)).toBeNull());
});

describe('the check before the passkey signs', () => {
  const p = softPasskey();
  const account = accountOf(p.key);
  const call = cardCall(mintMeta, account)!;
  const expected = { key: p.key, call, nonce: 0n, deployed: false };
  const op = {
    ...draftOperation({ key: p.key, call, nonce: 0n, deployed: false, fees: { maxFeePerGas: '0x1e8480', maxPriorityFeePerGas: '0xf4240' } }),
    callGasLimit: '0x186a0', verificationGasLimit: '0xc3500', preVerificationGas: '0xea60', ...sponsorFields(),
  } as RpcUserOperation;
  const other = accountOf(softPasskey().key);
  const otherCall = cardCall(mintMeta, other)!;
  const draftFor = (key: PublicKey, c = call) => draftOperation({ key, call: c, nonce: 0n, deployed: false, fees: { maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x1' } });

  it('hashes the operation it checked', () => {
    expect(checkedHash(op, expected, NOW)).toBe(userOpHashV09(op, CHAIN_ID));
    expect(sponsoredUntil(op)).toBe(NOW + 120);
  });
  const bad: [string, Partial<RpcUserOperation>][] = [
    ['another sender', { sender: other }], ['another nonce', { nonce: '0x1' }],
    ['a mint to somebody else', { callData: draftFor(p.key, { ...call, data: otherCall.data }).callData }],
    ['another contract', { callData: draftFor(p.key, { ...call, target: '0x2222222222222222222222222222222222222222' }).callData }],
    ['trailing bytes', { callData: `${op.callData}00` }], ['an owner that is not this passkey', { factoryData: draftFor(softPasskey().key).factoryData }],
    ['another factory', { factory: PAYMASTER }], ['no factory for a new account', { factory: undefined, factoryData: undefined }],
    ['no paymaster', { paymaster: undefined, paymasterData: undefined }], ['the zero paymaster', { paymaster: `0x${'0'.repeat(40)}` }],
    ['a sponsorship that is over', { paymasterData: encodePaymasterData(NOW, 0, `0x${'ab'.repeat(65)}`) }],
    ['a sponsorship of days', { paymasterData: encodePaymasterData(NOW + 86_400, 0, `0x${'ab'.repeat(65)}`) }],
    ['huge gas', { verificationGasLimit: '0xffffffff' }], ['no call gas', { callGasLimit: '0x0' }], ['a huge fee', { maxFeePerGas: '0xffffffffffff' }], ['a delegation', { eip7702Auth: {} }],
  ];
  it.each(bad)('refuses %s', (_n, over) => {
    expect(() => checkedHash({ ...op, ...over }, expected, NOW)).toThrow(UnsafeOperation);
  });
  it('refuses the v0.9 trailing paymaster signature, which the hash would leave out', () => {
    expect(() => checkedHash({ ...op, paymasterData: `${op.paymasterData!}0041${PAYMASTER_SIGNATURE_MAGIC.slice(2)}` }, expected, NOW)).toThrow();
  });
  it('refuses a creation for an account that exists', () => {
    expect(() => checkedHash(op, { ...expected, deployed: true }, NOW)).toThrow(UnsafeOperation);
  });
});

describe('the server client', () => {
  const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
  const op = { sender: PAYMASTER } as RpcUserOperation;
  it('sends the documented request and keeps only the documented fields', async () => {
    const f = answer({ jsonrpc: '2.0', id: 1, result: { ...sponsorFields(), callData: '0xdead', sender: '0xbeef', sponsor: {} } });
    const got = await sponsorService(f as never).sponsor(op, { card: 'mint0001', stage: 0 });
    expect(got).toEqual(sponsorFields());
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/paymaster/v09');
    expect(JSON.parse(init.body as string)).toMatchObject({ method: 'pm_getPaymasterData', params: [op, '0x433709009B8330FDa32311DF1C2AFA402eD8D009', '0x164ce', { card: 'mint0001', stage: 0 }] });
  });
  it('tells a daily limit from other refusals, and shows the reason', async () => {
    // The server's own words (lib/erc7677.ts REFUSED).
    const said = async (m: string) => {
      const e = await sponsorService(answer({ error: { code: -32000, message: `not sponsored: ${m}` } }) as never).sponsor(op, { card: 'x', stage: 0 }).catch((x) => x);
      return [isLimit(e), serviceMessage(e)];
    };
    expect(await said('this account has used its sponsored operations for today')).toEqual([true, 'This account has used its free runs for today.']);
    expect(await said('today\'s sponsored new accounts are used up')).toEqual([true, 'JEBI has made as many new accounts as it can today.']);
    for (const m of ['today\'s sponsored operations are used up', 'today\'s gas budget for sponsored operations is used up']) expect(await said(m)).toEqual([true, 'Today’s free runs on JEBI are used up.']);
    expect(await said('too many sponsored operations from this network today')).toEqual([true, 'There were too many free runs from your network today.']);
    expect(await said('sponsored gas is for DOJANG-verified accounts')).toEqual([false, expect.stringMatching(/only for accounts verified with Dojang.*with a wallet/)]);
    expect(await said('sponsorship is paused (paymaster deposit low)')).toEqual([false, expect.stringMatching(/paused/)]);
    expect(await said('something new')).toEqual([false, 'JEBI could not prepare this run. Try again in a moment.']);
    expect(isLimit(new ServiceError(-32000, 'not sponsored: an earlier operation of this account can still run; wait for its result'))).toBe(false);
    expect(serviceMessage(new ServiceError(-32005, 'too many requests'))).toMatch(/Wait a minute/);
    expect(serviceMessage(new ServiceError(-32603, 'stack trace'))).not.toMatch(/stack/);
  });
  it('a lost or malformed answer is "no answer", never a result', async () => {
    const lost = sponsorService((async () => { throw new TypeError('offline'); }) as never);
    await expect(lost.send(op)).rejects.toBeInstanceOf(NoAnswer);
    await expect(sponsorService((async () => new Response('<html>', { status: 502 })) as never).send(op)).rejects.toBeInstanceOf(NoAnswer);
    await expect(sponsorService(answer({ result: { paymaster: 'x' } }) as never).stub(op, { card: 'x', stage: 0 })).rejects.toBeInstanceOf(NoAnswer);
  });
  it('only a sealed state is a result; states it does not know are "waiting"', async () => {
    const s = async (r: unknown) => sponsorService(answer({ result: r }) as never).status(CHALLENGE);
    expect(await s({ state: 'sealed', success: true, transactionHash: CHALLENGE })).toEqual({ state: 'sealed', success: true, transactionHash: CHALLENGE });
    for (const state of ['pending', 'preconfirmed', 'signed', 'brand-new']) expect(await s({ state, success: true, transactionHash: CHALLENGE })).toEqual({ state: 'waiting' });
    expect(await s({ state: 'sealed', success: 'yes' })).toEqual({ state: 'waiting' });
    for (const state of ['expired', 'refused', 'unknown']) expect(await s({ state })).toEqual({ state });
  });
  it('needs both features on', async () => {
    const on = (features: object) => sponsorService(answer({ features }) as never).available();
    expect(await on({ paymasterV09: true, bundlerV09: true })).toBe(true);
    expect(await on({ paymasterV09: true })).toBe(false);
    expect(await on({})).toBe(false);
  });
});

describe('what the browser remembers', () => {
  const p = softPasskey();
  it('round trips, and ignores anything malformed', () => {
    const m = memoryStorage();
    passkeyStore(RP, () => m).savePasskey({ credentialId: p.id, key: p.key });
    expect(passkeyStore(RP, () => m).passkey()).toEqual({ credentialId: p.id, key: p.key });
    expect(passkeyStore('other.example', () => m).passkey()).toBeNull();
    expect([...m.map.values()].join()).not.toMatch(/private|secret/i);
    for (const v of ['{', '[]', '1', JSON.stringify({ credentialId: p.id, key: { x: p.key.x, y: p.key.x } }), JSON.stringify({ credentialId: '<b>', key: p.key })]) {
      m.setItem(`jebi.passkey.${RP}`, v);
      expect(passkeyStore(RP, () => m).passkey()).toBeNull();
    }
  });
  it('works for the visit when storage is blocked', () => {
    const s = passkeyStore(RP, () => { throw new Error('blocked'); });
    expect(s.passkey()).toBeNull();
    s.savePasskey({ credentialId: p.id, key: p.key });
    expect(s.passkey()?.key).toEqual(p.key);
  });
});

describe('browsers', () => {
  const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
  it.each([
    [`${IOS} Mobile/15E148 Twitter for iPhone/11.0`, 'X'], [`${IOS} Mobile/15E148 Instagram 380.0`, 'Instagram'],
    [`${ANDROID.replace('Pixel 9', 'Pixel 9; wv')} KAKAOTALK 25.1`, 'KakaoTalk'], [ANDROID.replace('Pixel 9', 'Pixel 9; wv'), 'this app'], [`${IOS} Mobile/15E148`, 'this app'],
    [`${IOS} Version/18.5 Mobile/15E148 Safari/604.1`, null], [`${IOS} CriOS/140.0 Mobile/15E148 Safari/604.1`, null], [ANDROID, null],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', null],
  ])('%s → %s', (ua, app) => expect(inAppBrowser(ua)).toBe(app));
  it('hands the exact card to the phone’s browser', () => {
    const url = 'https://jebi.app/b/mint0001?x=1';
    expect(openInBrowserLink(url, `${ANDROID} KAKAOTALK`)).toBe('kakaotalk://web/openExternal?url=https%3A%2F%2Fjebi.app%2Fb%2Fmint0001%3Fx%3D1');
    expect(openInBrowserLink(url, `${ANDROID} Instagram`)).toBe('intent://jebi.app/b/mint0001?x=1#Intent;scheme=https;action=android.intent.action.VIEW;end');
    expect(openInBrowserLink(url, `${IOS} Twitter`)).toBe('x-safari-https://jebi.app/b/mint0001?x=1');
    expect(openInBrowserLink('http://localhost:3000/b/x', IOS)).toBeNull();
    expect(openInBrowserLink('javascript:alert(1)', IOS)).toBeNull();
  });
  it('passkeys belong to the site host', () => {
    expect(hostMatches('jebi.app', 'jebi.app')).toBe(true);
    expect(hostMatches('www.jebi.app', 'jebi.app')).toBe(true);
    expect(hostMatches('evil-jebi.app', 'jebi.app')).toBe(false);
    expect(hostMatches('jebi-app.onrender.com', 'jebi.app')).toBe(false);
  });
});
