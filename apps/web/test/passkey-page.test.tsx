/** The passkey dialog's states, which cards offer it, its switch, and that its runs earn no points. */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { encodeAbiParameters, encodeFunctionData, keccak256, pad, parseAbi, stringToBytes, type Hex } from 'viem';
import { ENTRY_POINT_ABI, ENTRY_POINT_V08, ENTRY_POINT_V09, JEBI_NFT_ADDRESS, packUserOp, type CallGetResponse } from '@jebi/core';
import { ToastProvider } from '../src/app/_components/ui/Toast';
import { PasskeyView, titleOf, type PasskeyActions, type ViewState } from '../src/app/b/[shortId]/PasskeyView';
import { accountOf } from '../src/app/_lib/passkey/operation';
import { featureFlags, loadConfig } from '../src/lib/config';
import { passkeyRunnable } from '../src/lib/passkey';
import { toGetResponse } from '../src/lib/call-logic';
import { PointsError, verifyBatchExecution, verifyExecution, type ReceiptClient } from '../src/lib/points';
import { softPasskey } from './passkey-helpers';

const creator = '0x1111111111111111111111111111111111111111';
const blink = (stages: { blockId: string; params?: object }[]) => ({
  shortId: 'mint0001', creator, title: 'Free GOURD', description: 'D', icon: 'https://j.test/i.png', template: 'chain',
  params: JSON.stringify({ stages: stages.map((s) => ({ params: {}, ...s })) }), createdAt: new Date('2026-11-29T00:00:00Z'),
});
const metaOf = (b: ReturnType<typeof blink>) => toGetResponse(b, { baseUrl: 'https://j.test', dojang: { verified: false, source: null } });
const mint = blink([{ blockId: 'jebi.nft.mint' }]);
const account = accountOf(softPasskey().key);
const TX = `0x${'cd'.repeat(32)}` as Hex;
const none = () => {};
const actions: PasskeyActions = { onCreate: none, onFind: none, onAgain: none, onRun: none, onSwitch: none, onRecheck: none, onRestart: none, onDismiss: none, onClose: none };
const html = (state: ViewState, meta: CallGetResponse = metaOf(mint)) => renderToStaticMarkup(<ToastProvider><PasskeyView state={state} meta={meta} actions={actions} /></ToastProvider>);
const text = (s: ViewState) => html(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const STATES: ViewState[] = [
  { at: 'in-app', app: 'X', url: 'https://jebi.app/b/mint0001', openLink: 'x-safari-https://jebi.app/b/mint0001' }, { at: 'in-app', app: 'this app', url: 'https://jebi.app/b/mint0001', openLink: null },
  { at: 'unsupported', url: 'https://jebi.app/b/mint0001' }, { at: 'checking' }, { at: 'paused', message: 'Paused.' }, { at: 'start' }, { at: 'start', note: 'Closed.' }, { at: 'again' },
  { at: 'review', account, isNew: true }, { at: 'review', account, isNew: false, note: 'Again.' },
  ...(['create', 'find', 'prepare', 'sign', 'send'] as const).map((step) => ({ at: 'working' as const, step })),
  { at: 'limit', account, message: 'Used up.' }, { at: 'waiting', account, other: false }, { at: 'waiting', account, other: true },
  { at: 'unknown', account, other: false, over: false }, { at: 'unknown', account, other: false, over: true },
  { at: 'done', account, txHash: TX, opHash: TX, other: false }, { at: 'done', account, txHash: TX, opHash: TX, other: true }, { at: 'failed', account, message: 'No.' }, { at: 'failed', account, message: 'No.', txHash: TX },
];

describe('the dialog', () => {
  it.each(STATES)('$at has a title, words, and something to do or to wait for', (s) => {
    expect(titleOf(s).length).toBeGreaterThan(3);
    const h = html(s);
    expect(h).toMatch(/<button|<a |role="status"/);
    // Vocabulary and tone of the site.
    expect(text(s)).not.toMatch(/\baction\b|blink|undefined|NaN|!|\p{Extended_Pictographic}/iu);
  });
  it('before creating: new separate testnet account, loss, no points, two prompts', () => {
    const t = text({ at: 'start' });
    for (const w of [/new, separate account on the GIWA Sepolia testnet/, /not linked to any wallet/, /If you lose the passkey, you lose the account/, /do not earn points/, /asks twice/]) expect(t).toMatch(w);
  });
  it('before running: the call, the contract, who pays, the full account', () => {
    const h = html({ at: 'review', account, isNew: true });
    const t = text({ at: 'review', account, isNew: true });
    expect(t).toContain('Mint GOURD NFT, by JEBI');
    expect(t).toContain('mint(to: your account)');
    expect(t).toContain(account);
    expect(t).toContain('Your new account, created by this run');
    expect(h).toContain(`${JEBI_NFT_ADDRESS}, open in the explorer`);
    expect(text({ at: 'review', account, isNew: false })).not.toContain('Your new account');
  });
  it('an unknown result offers a check, not a run', () => {
    const h = html({ at: 'unknown', account, other: false, over: false });
    expect(h).toContain('Check again');
    expect(h).not.toMatch(/Run with passkey|Start again|Try again/);
    expect(html({ at: 'waiting', account, other: false })).not.toContain('<button');
  });
  it('success links to the transaction', () => expect(html({ at: 'done', account, txHash: TX, opHash: TX, other: false })).toContain(`/tx/${TX}`));
  it('a prompt that was closed is announced', () => expect(html({ at: 'start', note: 'Closed.' })).toMatch(/role="alert"[^>]*>.*Closed\./));
});

describe('which cards offer it', () => {
  it('one free sponsorable block, and nothing else', () => {
    const runs = (b: ReturnType<typeof blink>) => passkeyRunnable(b, metaOf(b));
    expect(runs(mint)).toBe(true);
    expect(runs(blink([{ blockId: 'jebi.nft.mint' }, { blockId: 'jebi.nft.mint' }]))).toBe(false);
    expect(runs(blink([{ blockId: 'giwa.weth.wrap' }]))).toBe(false);
    expect(runs(blink([{ blockId: 'jebi.eth.transfer', params: { recipient: creator } }]))).toBe(false);
  });
  it('the shown target must be the block’s', () => {
    const m = metaOf(mint);
    expect(passkeyRunnable(mint, { ...m, stages: [{ ...m.stages![0], target: creator }] })).toBe(false);
  });
});

describe('JEBI_PASSKEY', () => {
  const V09 = { JEBI_PAYMASTER_V09: '0x00000000000000000000000000000000000000f9', JEBI_PAYMASTER_V09_SIGNER_KEY: `0x${'11'.repeat(32)}`, JEBI_BUNDLER_V09_URL: 'https://bundler.test/' };
  const load = (env: Record<string, string>) => loadConfig({ NEXT_PUBLIC_BASE_URL: 'https://jebi.app', ...V09, ...env });
  it('is off unless switched on', () => {
    expect(load({}).passkey).toBeUndefined();
    expect(load({ JEBI_PASSKEY: 'false', JEBI_PASSKEY_RP_ID: 'jebi.app' }).passkey).toBeUndefined();
    expect(featureFlags(load({})).passkey).toBe(false);
  });
  it('uses the site host, or a parent of it', () => {
    expect(load({ JEBI_PASSKEY: 'true' }).passkey).toEqual({ rpId: 'jebi.app' });
    expect(load({ JEBI_PASSKEY: 'true', NEXT_PUBLIC_BASE_URL: 'https://staging.jebi.app', JEBI_PASSKEY_RP_ID: 'jebi.app' }).passkey).toEqual({ rpId: 'jebi.app' });
    expect(load({ JEBI_PASSKEY: 'true', NEXT_PUBLIC_BASE_URL: 'http://localhost:3000' }).passkey).toEqual({ rpId: 'localhost' });
  });
  it.each(Object.keys(V09))('without %s it stays off and is reported', (k) => {
    const c = load({ JEBI_PASSKEY: 'true', [k]: '' });
    expect(c.passkey).toBeUndefined();
    expect(c.problems.map((p) => p.feature)).toContain('passkey');
  });
  it.each(['evil.example', 'https://jebi.app', 'app', 'www.jebi.app', 'jebi.app:443'])('a wrong RP ID (%s) switches it off and is reported', (rp) => {
    const c = load({ JEBI_PASSKEY: 'true', JEBI_PASSKEY_RP_ID: rp });
    expect(c.passkey).toBeUndefined();
    expect(c.problems.map((p) => p.feature)).toContain('passkey');
  });
});

describe('points', () => {
  const T_TRANSFER = keccak256(stringToBytes('Transfer(address,address,uint256)'));
  const EOA = '0x2222222222222222222222222222222222222222';
  const mintLog = (to: string) => ({ address: JEBI_NFT_ADDRESS, topics: [T_TRANSFER, pad('0x0'), pad(to as Hex), pad('0x5')], data: '0x' });
  const op = packUserOp({ sender: account, nonce: '0x0', callData: '0x', callGasLimit: '0x1', verificationGasLimit: '0x1', preVerificationGas: '0x1', maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x1', signature: encodeAbiParameters([{ type: 'bytes' }], ['0x']) });
  const input = encodeFunctionData({ abi: ENTRY_POINT_ABI, functionName: 'handleOps', args: [[op], EOA] });
  const direct = encodeFunctionData({ abi: parseAbi(['function mint(address to)']), functionName: 'mint', args: [account] });
  const client = (r: { from: string; to: string; logs: object[] }, tx = { input, to: r.to, from: r.from, value: 0n }) => ({
    getTransactionReceipt: vi.fn(async () => ({ status: 'success', blockHash: `0x${'02'.repeat(32)}`, ...r })), getTransaction: vi.fn(async () => tx),
    getBlock: vi.fn(async () => ({ timestamp: 1_800_000_000n })),
  }) as unknown as ReceiptClient;
  const single = (c: ReceiptClient, extra = {}) => verifyExecution({ blink: mint, txHash: TX, clientFor: () => c, ...extra });
  const batch = (c: ReceiptClient) => verifyBatchExecution({ blink: mint, txHash: TX, stages: [0], clientFor: () => c });

  it.each([ENTRY_POINT_V09, ENTRY_POINT_V09.toLowerCase(), ENTRY_POINT_V08])('a run through the EntryPoint (%s) is refused, whoever bundled it', async (to) => {
    for (const from of [EOA, account]) for (const minted of [account, from]) {
      const c = client({ from, to, logs: [mintLog(minted)] });
      await expect(single(c)).rejects.toThrow(/do not earn points/);
      await expect(batch(c)).rejects.toThrow(/do not earn points/);
      await expect(single(c, { sponsor: { relayer: from, lookup: async () => ({ account, shortId: 'mint0001', stage: 0 }) } })).rejects.toBeInstanceOf(PointsError);
    }
  });
  it('a wallet that mints for a passkey account, or runs its operation inside its own batch, earns nothing for it', async () => {
    const c = client({ from: EOA, to: JEBI_NFT_ADDRESS, logs: [mintLog(account)] }, { input: direct, to: JEBI_NFT_ADDRESS, from: EOA, value: 0n });
    await expect(single(c)).rejects.toBeInstanceOf(PointsError);
    await expect(batch(client({ from: EOA, to: EOA, logs: [mintLog(account)] }))).rejects.toThrow(/no claimed stage is evidenced/);
  });
});
