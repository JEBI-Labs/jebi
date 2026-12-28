/** Every path of a passkey run, with a software passkey and a server that answers as its contract says. */
import { describe, expect, it } from 'vitest';
import { decodeAbiParameters, type Hex } from 'viem';
import { CHAIN_ID, JEBI_NFT_ADDRESS, userOpHashV09, type CallGetResponse, type RpcUserOperation } from '@jebi/core';
import { createPasskeyFlow, type PasskeyState } from '../src/app/_lib/passkey/flow';
import { accountOf } from '../src/app/_lib/passkey/operation';
import { NoAnswer, ServiceError } from '../src/app/_lib/passkey/service';
import { passkeyStore } from '../src/app/_lib/passkey/store';
import { cancelled, fakeDevice, fakeWorld, memoryStorage, NOW, ORIGIN, RP, softPasskey, type SoftPasskey } from './passkey-helpers';

const meta = { stages: [{ blockId: 'jebi.nft.mint', target: JEBI_NFT_ADDRESS.toLowerCase() }], creator: { address: '0x1111111111111111111111111111111111111111' } } as unknown as CallGetResponse;
const TX = `0x${'cd'.repeat(32)}` as Hex;
const SEALED = { state: 'sealed', success: true, transactionHash: TX } as const;

function setup(o: { passkeys?: SoftPasskey[]; storage?: ReturnType<typeof memoryStorage>; world?: ReturnType<typeof fakeWorld>; card?: string } = {}) {
  const world = o.world ?? fakeWorld();
  const storage = o.storage ?? memoryStorage();
  const device = fakeDevice(o.passkeys ?? []);
  const clock = { now: NOW };
  const flow = createPasskeyFlow({
    meta, card: o.card ?? 'mint0001', rpId: RP, origin: ORIGIN, device, service: world.service, chain: world.chain, store: passkeyStore(RP, () => storage),
    now: () => clock.now, sleep: async () => { await new Promise((r) => setTimeout(r, 0)); },
  });
  const seen: PasskeyState[] = [];
  flow.subscribe(() => seen.push(flow.state));
  const until = async (...at: PasskeyState['at'][]) => {
    for (let i = 0; i < 500 && !at.includes(flow.state.at); i++) await new Promise((r) => setTimeout(r, 0));
    expect(at).toContain(flow.state.at);
    return flow.state;
  };
  return { world, storage, device, clock, flow, seen, until };
}
const pendingIn = (s: ReturnType<typeof memoryStorage>) => JSON.parse(s.getItem(`jebi.passkey.run.${RP}`) ?? 'null');
const prompts = (d: ReturnType<typeof fakeDevice>) => d.log.map((x) => x.kind);

describe('first run', () => {
  it('two prompts: one creates the passkey, one runs the card and makes the account', async () => {
    const t = setup();
    t.world.statuses = [{ state: 'waiting' }, SEALED];
    await t.flow.open();
    expect(t.flow.state).toEqual({ at: 'start' });
    expect(t.device.log).toEqual([]);
    await t.flow.create();
    const account = accountOf(t.device.passkeys[0].key);
    expect(t.flow.state).toEqual({ at: 'review', account, isNew: true, note: undefined });
    await t.flow.run();
    expect(await t.until('done')).toEqual({ at: 'done', account, txHash: TX, opHash: expect.stringMatching(/^0x[0-9a-f]{64}$/), other: false });
    expect(prompts(t.device)).toEqual(['create', 'confirm']);

    const [op] = t.world.sent;
    expect(op.sender).toBe(account);
    expect(op.factory).toBeTruthy();
    // The prompt was for the hash of exactly what was sent.
    expect(t.device.log[1].challenge).toBe(userOpHashV09(op, CHAIN_ID));
    expect(pendingIn(t.storage)).toBeNull();
  });
  it('the same passkey runs again with one prompt and no account creation', async () => {
    const p = softPasskey();
    const t = setup({ passkeys: [p] });
    passkeyStore(RP, () => t.storage).savePasskey({ credentialId: p.id, key: p.key });
    t.world.accounts.set(accountOf(p.key).toLowerCase(), 3n);
    t.world.status = SEALED;
    await t.flow.open();
    expect(t.flow.state).toMatchObject({ at: 'review', isNew: false });
    await t.flow.run();
    await t.until('done');
    expect(prompts(t.device)).toEqual(['confirm']);
    expect(t.world.sent[0]).toMatchObject({ nonce: '0x3' });
    expect(t.world.sent[0].factory).toBeUndefined();
  });
  it('nobody is asked to make a passkey when JEBI would not pay', async () => {
    const t = setup();
    t.world.fail.stub = new ServiceError(-32000, 'not sponsored: sponsored gas is for DOJANG-verified accounts');
    await t.flow.open();
    expect(t.flow.state).toEqual({ at: 'paused', message: expect.stringMatching(/verified with Dojang/) });
    t.world.fail = {}; t.world.on = false;
    await t.flow.open();
    expect(t.flow.state.at).toBe('paused');
    expect(t.device.log).toEqual([]);
    expect(t.world.calls).not.toContain('sponsor');
  });
});

describe('finding the account again', () => {
  it('a used passkey on a new device: one prompt to find it, nothing asked of the server', async () => {
    const p = softPasskey();
    const t = setup({ passkeys: [p] });
    t.world.accounts.set(accountOf(p.key).toLowerCase(), 1n);
    await t.flow.open();
    await t.flow.find();
    expect(t.flow.state).toMatchObject({ at: 'review', account: accountOf(p.key), isNew: false });
    expect(t.device.log).toHaveLength(1);
    expect(JSON.parse(t.storage.getItem(`jebi.passkey.${RP}`)!)).toEqual({ credentialId: p.id, key: p.key });
  });
  it('created but never run, then storage cleared: a second confirmation gives the same account', async () => {
    const t = setup();
    await t.flow.open();
    await t.flow.create();
    const account = accountOf(t.device.passkeys[0].key);
    const again = setup({ passkeys: t.device.passkeys, world: t.world });
    await again.flow.open();
    await again.flow.find();
    expect(again.flow.state).toEqual({ at: 'again' });
    await again.flow.again();
    expect(again.flow.state).toMatchObject({ at: 'review', account, isNew: true });
    expect(again.device.log[1].id).toBe(t.device.passkeys[0].id);
  });
  it('a browser that does not hand over the key still finds the right account before anything is sent', async () => {
    const t = setup();
    t.device.handsOverKey = false;
    await t.flow.open();
    await t.flow.create();
    expect(t.flow.state.at).toBe('again');
    await t.flow.again();
    expect(t.flow.state.at).toBe('again');
    await t.flow.again();
    expect(t.flow.state).toMatchObject({ at: 'review', account: accountOf(t.device.passkeys[0].key) });
    expect(t.world.sent).toEqual([]);
  });
  it('an unreadable chain costs one more prompt, never a wrong account', async () => {
    const p = softPasskey();
    const t = setup({ passkeys: [p] });
    t.world.accounts.set(accountOf(p.key).toLowerCase(), 1n);
    await t.flow.open();
    t.world.fail.chain = new Error('rpc');
    await t.flow.find();
    expect(t.flow.state.at).toBe('again');
    t.world.fail.chain = undefined;
    await t.flow.again();
    expect(t.flow.state).toMatchObject({ at: 'review', account: accountOf(p.key), isNew: false });
  });
  it('closing the sheet right after creation still saves the key', async () => {
    const t = setup();
    await t.flow.open();
    const making = t.flow.create();
    t.flow.close();
    await making;
    expect(passkeyStore(RP, () => t.storage).passkey()?.key).toEqual(t.device.passkeys[0].key);
  });
  it('an answer for another challenge or site is refused', async () => {
    for (const tamper of [{ challenge: `0x${'00'.repeat(32)}` as Hex }, { origin: 'https://evil.example' }, { rpId: 'evil.example' }, { flags: 1 }]) {
      const t = setup({ passkeys: [softPasskey()] });
      await t.flow.open();
      t.device.tamper = tamper;
      await t.flow.find();
      expect(t.flow.state).toMatchObject({ at: 'start', note: expect.stringMatching(/did not work/) });
      expect(t.storage.map.size).toBe(0);
    }
  });
  it('a saved key that is not this passkey’s (tampered storage) is never used to send', async () => {
    const [p, evil] = [softPasskey(), softPasskey()];
    const t = setup({ passkeys: [p] });
    passkeyStore(RP, () => t.storage).savePasskey({ credentialId: p.id, key: evil.key });
    await t.flow.open();
    await t.flow.run();
    expect(t.flow.state).toMatchObject({ at: 'start', note: expect.stringMatching(/does not match/) });
    expect(t.world.sent).toEqual([]);
    expect(passkeyStore(RP, () => t.storage).passkey()).toBeNull();
    await t.flow.find();
    await t.flow.again();
    expect(t.flow.state).toMatchObject({ at: 'review', account: accountOf(p.key) });
  });
});

describe('before anything is sent', () => {
  const ready = async (o: Parameters<typeof setup>[0] = {}) => {
    const t = setup(o);
    await t.flow.open();
    await t.flow.create();
    expect(t.flow.state.at).toBe('review');
    return t;
  };
  it('a closed prompt sends nothing, and the next press asks at once without a new sponsorship', async () => {
    const t = await ready();
    t.device.fail = cancelled();
    await t.flow.run();
    expect(t.flow.state).toMatchObject({ at: 'review', note: expect.stringMatching(/Nothing was sent/) });
    expect(t.world.sent).toEqual([]);
    expect(pendingIn(t.storage)).toBeNull();
    t.device.fail = null; t.world.status = SEALED;
    await t.flow.run();
    await t.until('done');
    expect(t.world.calls.filter((c) => c === 'sponsor')).toHaveLength(1);
  });
  it('a closed create prompt leaves no trace', async () => {
    const t = setup();
    await t.flow.open();
    t.device.fail = cancelled();
    await t.flow.create();
    expect(t.flow.state).toMatchObject({ at: 'start', note: expect.stringMatching(/closed/) });
    await t.flow.find();
    expect(t.flow.state).toMatchObject({ at: 'start', note: expect.stringMatching(/create one/) });
    expect(t.storage.map.size).toBe(0);
  });
  it('whatever the server adds or changes, the passkey is not asked to sign it', async () => {
    const evil = accountOf(softPasskey().key);
    const attempts: ((op: RpcUserOperation) => object)[] = [
      () => ({ sender: evil }), () => ({ callData: '0xdeadbeef' }), () => ({ nonce: '0x9' }), () => ({ factoryData: '0x00' }),
      () => ({ paymasterData: '0x' }), () => ({ paymaster: `0x${'0'.repeat(40)}` }), () => ({ paymasterVerificationGasLimit: '0xffffffffff' }),
    ];
    for (const onSponsor of attempts) {
      const t = await ready();
      t.world.onSponsor = onSponsor;
      await t.flow.run();
      expect(t.flow.state.at).toBe('paused');
      expect(prompts(t.device)).toEqual(['create']);
      expect(t.world.sent).toEqual([]);
    }
  });
  it('a daily limit is its own state and keeps the account', async () => {
    const t = await ready();
    t.world.fail.sponsor = new ServiceError(-32000, 'not sponsored: today\'s sponsored new accounts are used up');
    await t.flow.run();
    expect(t.flow.state).toMatchObject({ at: 'limit', message: 'JEBI has made as many new accounts as it can today.' });
    expect(passkeyStore(RP, () => t.storage).passkey()).not.toBeNull();
    expect(prompts(t.device)).toEqual(['create']);
  });
  it('closing the sheet while the prompt is open sends nothing', async () => {
    const t = await ready();
    t.device.before = () => t.flow.close();
    await t.flow.run();
    expect(t.world.sent).toEqual([]);
  });
  it('an answer after the sponsorship ended is not sent', async () => {
    const t = await ready();
    t.device.before = () => { t.clock.now += 130; };
    await t.flow.run();
    expect(t.flow.state).toMatchObject({ at: 'review', note: expect.stringMatching(/too long/) });
    expect(t.world.sent).toEqual([]);
  });
  it('a device clock that is an hour off does not matter', async () => {
    const t = setup();
    t.clock.now = NOW - 3600; t.world.status = SEALED;
    await t.flow.open();
    await t.flow.create();
    await t.flow.run();
    await t.until('done');
  });
  it('two presses are one run', async () => {
    const t = await ready();
    t.world.status = SEALED;
    await Promise.all([t.flow.run(), t.flow.run()]);
    await t.until('done');
    expect(t.world.sent).toHaveLength(1);
  });
});

describe('after sending', () => {
  const sent = async (fail?: unknown) => {
    const t = setup();
    await t.flow.open();
    await t.flow.create();
    if (fail) t.world.fail.send = fail;
    return t;
  };
  it('is written down before it leaves', async () => {
    const t = await sent();
    let stored: unknown;
    const send = t.world.service.send;
    t.world.service.send = async (op) => { stored = pendingIn(t.storage); return send(op); };
    t.world.status = SEALED;
    await t.flow.run();
    await t.until('done');
    expect(stored).toMatchObject({ hash: userOpHashV09(t.world.sent[0], CHAIN_ID), card: 'mint0001', nonce: '0x0' });
  });
  it('a lost answer is followed up, never sent again', async () => {
    const t = await sent(new NoAnswer('eth_sendUserOperation'));
    t.world.statuses = [{ state: 'waiting' }, { state: 'waiting' }, SEALED];
    await t.flow.run();
    await t.until('done');
    expect(t.world.sent).toHaveLength(1);
  });
  it('"already sent" from the server is not a failure while the run is known there', async () => {
    const t = await sent(new ServiceError(-32602, 'this operation was already sent; poll its status'));
    t.world.statuses = [{ state: 'waiting' }, SEALED];
    await t.flow.run();
    await t.until('done');
    expect(t.world.sent).toHaveLength(1);
  });
  it('a clear refusal that the server confirms ends the run', async () => {
    const t = await sent(new ServiceError(-32500, 'the bundler refused the operation: AA21'));
    t.world.status = { state: 'refused' };
    await t.flow.run();
    expect(t.flow.state).toMatchObject({ at: 'failed', message: expect.stringMatching(/could not send/) });
    expect(pendingIn(t.storage)).toBeNull();
  });
  it('no result: unknown, checked only when asked, still there after a reload', async () => {
    const t = await sent();
    await t.flow.run();
    expect(await t.until('unknown')).toMatchObject({ over: false });
    expect(pendingIn(t.storage)).not.toBeNull();
    const calls = t.world.calls.length;
    await new Promise((r) => setTimeout(r, 20));
    expect(t.world.calls).toHaveLength(calls);
    // Opening the card again (another one, even) resumes the check instead of offering a run.
    const back = setup({ storage: t.storage, world: t.world, passkeys: t.device.passkeys, card: 'other001' });
    void back.flow.open();
    expect(await back.until('waiting')).toMatchObject({ other: true });
    t.world.status = SEALED;
    expect(await back.until('done')).toMatchObject({ other: true });
    await t.flow.recheck();
    expect(t.world.sent).toHaveLength(1);
  });
  it('a reverted call says so, with the transaction', async () => {
    const t = await sent();
    t.world.status = { state: 'sealed', success: false, transactionHash: TX };
    await t.flow.run();
    expect(await t.until('failed')).toMatchObject({ txHash: TX, message: expect.stringMatching(/failed on chain/) });
  });
  it('without the server, the chain proves that it never ran once the sponsorship is over', async () => {
    const t = await sent();
    t.world.service.send = async (op) => { t.world.sent.push(op); throw new NoAnswer('x'); };
    t.world.fail.status = new NoAnswer('status');
    await t.flow.run();
    expect(await t.until('unknown')).toMatchObject({ over: false });
    t.world.time = NOW + 120 + 61;
    await t.flow.recheck();
    expect(t.flow.state).toMatchObject({ at: 'failed', message: expect.stringMatching(/did not go through/) });
  });
  it('a used nonce is not called a failure: it may have run', async () => {
    const t = await sent();
    t.world.status = { state: 'unknown' };
    await t.flow.run();
    t.world.time = NOW + 500;
    expect(await t.until('unknown')).toBeTruthy();
    await t.flow.recheck();
    expect(t.flow.state).toMatchObject({ at: 'unknown', over: true });
    await t.flow.dismiss();
    expect(t.flow.state).toMatchObject({ at: 'review', isNew: false });
  });
  it('a result that arrives while the sheet is closed is shown when it opens', async () => {
    const t = await sent();
    await t.flow.run();
    await t.until('waiting');
    t.flow.close();
    t.world.status = SEALED;
    await t.until('done');
    await new Promise((r) => setTimeout(r, 5));
    await t.flow.open();
    expect(t.flow.state.at).toBe('done');
  });
});

it('the signature names the passkey as owner 0', async () => {
  const t = setup();
  t.world.status = SEALED;
  await t.flow.open(); await t.flow.create(); await t.flow.run(); await t.until('done');
  const [w] = decodeAbiParameters([{ type: 'tuple', components: [{ name: 'ownerIndex', type: 'uint256' }, { name: 'signatureData', type: 'bytes' }] }], t.world.sent[0].signature!);
  expect(w.ownerIndex).toBe(0n);
  const [auth] = decodeAbiParameters([{ type: 'tuple', components: [{ name: 'a', type: 'bytes' }, { name: 'c', type: 'string' }, { name: 'ci', type: 'uint256' }, { name: 'ti', type: 'uint256' }, { name: 'r', type: 'bytes32' }, { name: 's', type: 'bytes32' }] }], w.signatureData);
  expect(auth.c.slice(Number(auth.ci))).toMatch(/^"challenge":"/);
  expect(auth.c.slice(Number(auth.ti))).toMatch(/^"type":"webauthn.get"/);
  expect(BigInt(auth.s)).toBeLessThanOrEqual(0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8n);
});
