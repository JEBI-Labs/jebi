import { describe, it, expect, vi } from 'vitest';
import { decodeFunctionData, parseAbi, verifyTypedData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { JEBI_NFT_ADDRESS, sponsorSalt, buildMintTx, type TxPayload } from '@jebi/core';
import {
  checkEligibility, deriveSponsoredCall, parseSponsorPolicy, parseSponsorRequest, submitSponsored,
  DEFAULT_SPONSOR_POLICY, SponsorError, type SubmitDeps,
} from '../src/lib/sponsor';
import { verifyExecution, PointsError, type ReceiptClient } from '../src/lib/points';
import { toGetResponse } from '../src/lib/call-logic';
import { eligibilityUrl, sponsoredRequest, SPONSOR_TTL_SECONDS } from '../src/app/_lib/sponsor-client';

const user = privateKeyToAccount('0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba');
const CREATOR = '0x1111111111111111111111111111111111111111';
const RELAYER = '0x445e725faa4473605b717f537ed5f948fceedde7';
const base = { shortId: 'spon1234', creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png' };
const mintCard = { ...base, template: 'chain', params: JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }] }) };
const sendCard = { ...base, template: 'chain', params: JSON.stringify({ stages: [{ blockId: 'jebi.eth.transfer', params: { recipient: CREATOR } }] }) };
const NOW = 1_800_000_000n;
const ROUTER = { address: '0x9999999999999999999999999999999999999999' as const, feeBps: 100 };

function deps(over: Partial<SubmitDeps> = {}): SubmitDeps & { sent: TxPayload[] } {
  const sent: TxPayload[] = [];
  const nonces = new Set<string>();
  return {
    sent,
    policy: { ...DEFAULT_SPONSOR_POLICY, requireDojang: false },
    now: () => NOW,
    relayerBalance: async () => 10n ** 18n,
    countSince: async () => 0,
    dojang: async () => ({ verified: false, source: null } as never),
    getCode: async () => undefined,
    queueHealthy: async () => true,
    salt: sponsorSalt('https://j.test'),
    postOpts: { baseUrl: 'https://j.test', stampSchemaUid: `0x${'1'.repeat(64)}`, demoAttestations: {} },
    verifyTypedData: (args) => verifyTypedData(args as unknown as Parameters<typeof verifyTypedData>[0]),
    reserve: async (row) => (nonces.has(`${row.account}:${row.nonce}`) ? { ok: false, reason: 'replay' } : (nonces.add(`${row.account}:${row.nonce}`), { ok: true, id: 'row1' })),
    estimateGas: async () => 70_000n,
    send: async (tx) => { sent.push(tx); return `0x${'ee'.repeat(32)}`; },
    markSubmitted: async () => {},
    markFailed: async () => {},
    ...over,
  };
}

async function signedRequest(d: SubmitDeps, over: { stage?: number; nonce?: bigint } = {}) {
  const elig = await checkEligibility(mintCard, over.stage ?? 0, user.address, {}, d);
  const { typedData, body } = sponsoredRequest({ shortId: mintCard.shortId, stage: 0, account: user.address, eligibility: elig, nowSeconds: Number(NOW), nonce: over.nonce ?? 1n });
  return parseSponsorRequest(body(await user.signTypedData(typedData)));
}

describe('sponsorship config', () => {
  it('is off without a valid JEBI_RELAYER_KEY; defaults 3 per wallet, 200 global, DOJANG required; bad values turn it off', () => {
    const K = `0x${'a'.repeat(64)}`;
    expect(parseSponsorPolicy({})).toBeUndefined();
    expect(parseSponsorPolicy({ JEBI_RELAYER_KEY: '0xabc' })).toBeUndefined();
    expect(parseSponsorPolicy({ JEBI_RELAYER_KEY: K })).toMatchObject({ perWalletDaily: 3, globalDaily: 200, requireDojang: true, gasLimit: 150_000n, cooldownSeconds: 30 });
    expect(parseSponsorPolicy({ JEBI_RELAYER_KEY: K, JEBI_SPONSOR_REQUIRE_DOJANG: 'false', JEBI_SPONSOR_DAILY_PER_WALLET: '1' })).toMatchObject({ perWalletDaily: 1, requireDojang: false });
    expect(parseSponsorPolicy({ JEBI_RELAYER_KEY: K, JEBI_SPONSOR_DAILY_GLOBAL: '-1' })).toBeUndefined();
  });
});

describe('deriving the sponsored call', () => {
  it('is the direct, zero-value mint to the signer — never routed', () => {
    const { tx, target, dataHash } = deriveSponsoredCall(mintCard, 0, user.address, {}, deps());
    expect(target).toBe(JEBI_NFT_ADDRESS);
    expect(tx.to).toBe(JEBI_NFT_ADDRESS);
    expect(tx.value).toBe('0');
    expect(decodeFunctionData({ abi: parseAbi(['function mint(address to)']), data: tx.data }).args[0]).toBe(user.address);
    expect(dataHash).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it('refuses a step that is not sponsorable', () => {
    expect(() => deriveSponsoredCall(sendCard, 0, user.address, { amount: '1' }, deps())).toThrow('not sponsorable');
  });
  it('GET marks the step sponsorable only when the relayer is configured', () => {
    const dojang = { verified: true, source: 'upbit' as const };
    expect(toGetResponse(mintCard, { baseUrl: 'x', dojang }).stages![0].sponsorable).toBeUndefined();
    expect(toGetResponse(mintCard, { baseUrl: 'x', dojang, sponsor: true }).stages![0].sponsorable).toBe(true);
    expect(toGetResponse(sendCard, { baseUrl: 'x', dojang, sponsor: true }).stages![0].sponsorable).toBeUndefined();
  });
});

describe('eligibility', () => {
  it('eligible with the call to sign and the remaining count', async () => {
    const e = await checkEligibility(mintCard, 0, user.address, {}, deps({ countSince: async (_s, a) => (a ? 1 : 5) }));
    expect(e).toMatchObject({ eligible: true, remaining: 2, call: { target: JEBI_NFT_ADDRESS } });
  });
  it('refuses: DOJANG required, per-wallet cap, global cap, paused relayer, unsponsorable step', async () => {
    const d = deps();
    expect(await checkEligibility(mintCard, 0, user.address, {}, { ...d, policy: { ...d.policy, requireDojang: true } })).toMatchObject({ eligible: false, reason: expect.stringMatching(/DOJANG/) });
    expect(await checkEligibility(mintCard, 0, user.address, {}, { ...d, countSince: async (_s, a) => (a ? 3 : 3) })).toMatchObject({ eligible: false, remaining: 0 });
    expect(await checkEligibility(mintCard, 0, user.address, {}, { ...d, countSince: async (_s, a) => (a ? 0 : 200) })).toMatchObject({ eligible: false, reason: expect.stringMatching(/used up/) });
    expect(await checkEligibility(mintCard, 0, user.address, {}, { ...d, relayerBalance: async () => 1n })).toMatchObject({ eligible: false, reason: expect.stringMatching(/paused/) });
    expect(await checkEligibility(sendCard, 0, user.address, {}, d)).toMatchObject({ eligible: false, reason: expect.stringMatching(/not sponsorable/) });
  });
});

describe('POST /api/sponsor logic', () => {
  it('verifies the EIP-712 signature, re-derives the call, sends from the relayer, and refuses a replay', async () => {
    const d = deps();
    const req = await signedRequest(d);
    const out = await submitSponsored(mintCard, req, d);
    expect(out.txHash).toBe(`0x${'ee'.repeat(32)}`);
    expect(d.sent).toHaveLength(1);
    expect(d.sent[0].to).toBe(JEBI_NFT_ADDRESS);
    await expect(submitSponsored(mintCard, req, d)).rejects.toMatchObject({ status: 409 });
  });

  it('a signature by someone else, or for another call, is refused (401)', async () => {
    const d = deps();
    const req = await signedRequest(d);
    const other = privateKeyToAccount('0x0123456789012345678901234567890123456789012345678901234567890123');
    await expect(submitSponsored(mintCard, { ...req, account: other.address.toLowerCase() as `0x${string}` }, d)).rejects.toMatchObject({ status: 401 });
    await expect(submitSponsored(mintCard, { ...req, deadline: String(NOW + 10n) }, d)).rejects.toMatchObject({ status: 401 });
  });

  it('expired, too-far deadlines and policy refusals', async () => {
    const d = deps();
    const req = await signedRequest(d);
    await expect(submitSponsored(mintCard, { ...req, deadline: String(NOW - 1n) }, d)).rejects.toThrow('expired');
    await expect(submitSponsored(mintCard, { ...req, deadline: String(NOW + 7200n) }, d)).rejects.toThrow('too far');
    await expect(submitSponsored(mintCard, req, { ...d, policy: { ...d.policy, requireDojang: true } })).rejects.toMatchObject({ status: 403 });
    await expect(submitSponsored(mintCard, req, { ...d, relayerBalance: async () => 0n })).rejects.toMatchObject({ status: 503 });
  });

  it('a reverting simulation is refused and the nonce row marked failed; nothing is sent', async () => {
    const markFailed = vi.fn(async () => {});
    const d = deps({ estimateGas: async () => { throw new Error('execution reverted: nope'); }, markFailed });
    await expect(submitSponsored(mintCard, await signedRequest(d), d)).rejects.toThrow('would revert');
    expect(markFailed).toHaveBeenCalled();
    expect(d.sent).toHaveLength(0);
  });

  it('parses the body strictly', () => {
    expect(() => parseSponsorRequest({})).toThrow(SponsorError);
    expect(() => parseSponsorRequest({ shortId: 'abcd', stage: 0, account: user.address, nonce: '-1', deadline: '1', signature: '0x00' })).toThrow('nonce');
    expect(() => parseSponsorRequest({ shortId: 'abcd', stage: 0, account: user.address, nonce: '1', deadline: '1', signature: '0x00', extra: 1 })).toThrow('unknown field');
  });
});

describe('points for a sponsored tx', () => {
  const TX = `0x${'ee'.repeat(32)}` as const;
  // The relayed transaction carries mint(signer); an ordinary one mint(sender).
  const client = (from: string, to: string = user.address): ReceiptClient => ({
    getTransactionReceipt: vi.fn(async () => ({ status: 'success' as const, from, to: JEBI_NFT_ADDRESS, blockHash: `0x${'b1'.repeat(32)}` as const })),
    getTransaction: vi.fn(async () => ({ input: buildMintTx({ nftContract: JEBI_NFT_ADDRESS, account: to }).data, to: JEBI_NFT_ADDRESS, from })),
    getBlock: vi.fn(async () => ({ timestamp: 0n })),
  });

  it('credits the signer recorded for the relayed tx, not the relayer', async () => {
    const res = await verifyExecution({
      blink: mintCard, txHash: TX, clientFor: () => client(RELAYER),
      sponsor: { relayer: RELAYER, lookup: async () => ({ account: user.address.toLowerCase(), shortId: mintCard.shortId, stage: 0 }) },
    });
    expect(res.executor).toBe(user.address.toLowerCase());
    expect(res.credits[0]).toEqual({ account: user.address.toLowerCase(), reason: 'execute', points: 10 });
  });

  it('refuses a relayer tx with no record, or recorded for another card', async () => {
    const run = (lookup: () => Promise<{ account: string; shortId: string; stage: number } | null>) =>
      verifyExecution({ blink: mintCard, txHash: TX, clientFor: () => client(RELAYER), sponsor: { relayer: RELAYER, lookup } });
    await expect(run(async () => null)).rejects.toBeInstanceOf(PointsError);
    await expect(run(async () => ({ account: user.address, shortId: 'other', stage: 0 }))).rejects.toThrow('not recorded');
  });

  it('unaffected for ordinary senders, and without the flag the relayer is just an executor', async () => {
    const lookup = vi.fn(async () => null);
    const res = await verifyExecution({ blink: mintCard, txHash: TX, clientFor: () => client(user.address), sponsor: { relayer: RELAYER, lookup } });
    expect(res.executor).toBe(user.address.toLowerCase());
    expect(lookup).not.toHaveBeenCalled();
    expect((await verifyExecution({ blink: mintCard, txHash: TX, clientFor: () => client(RELAYER, RELAYER), router: ROUTER })).executor).toBe(RELAYER);
  });
});

describe('card runner helpers', () => {
  it('eligibility URL carries the step params; the request expires after 10 minutes', async () => {
    expect(eligibilityUrl('s1', 2, '0xabc', { amount: '1' })).toBe('/api/sponsor/eligibility?amount=1&account=0xabc&shortId=s1&stage=2');
    const r = sponsoredRequest({
      shortId: 's1', stage: 0, account: user.address, nowSeconds: 100, nonce: 5n,
      eligibility: { eligible: true, remaining: 1, call: { target: JEBI_NFT_ADDRESS, dataHash: `0x${'00'.repeat(32)}`, salt: sponsorSalt('https://j.test') } },
    });
    expect(r.typedData.message.deadline).toBe(BigInt(100 + SPONSOR_TTL_SECONDS));
    expect(r.body('0x01')).toEqual({ shortId: 's1', stage: 0, account: user.address, nonce: '5', deadline: '700', signature: '0x01', params: {} });
    expect(() => sponsoredRequest({ shortId: 's', stage: 0, account: user.address, nowSeconds: 1, eligibility: { eligible: false, remaining: 0 } })).toThrow();
  });
});
