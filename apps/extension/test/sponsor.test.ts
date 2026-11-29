import { describe, expect, it } from 'vitest';
import { encodeFunctionData, hashTypedData, keccak256, parseAbi, toHex } from 'viem';
import { calldataHash, SPONSOR_DOMAIN_BASE, SPONSORED_CALL_TYPES, sponsorSalt } from '@jebi/core';
import {
  eligibilityPath, readEligibility, readSponsorSubmit, shouldSponsor, signFailure, sponsoredRequest, SPONSOR_TTL_SECONDS, SPONSORED_LABEL,
} from '../utils/sponsor';
// The site's own builder: read, never edited — the extension must sign exactly what the site signs.
import * as site from '../../web/src/app/_lib/sponsor-client';

const ACCOUNT = '0xdd76a0308758631b5efd960f75cf4d6d606eb237' as const;
const NFT = '0x0B21C2A18b935cD4Bd478852b5d76C76D9b14629' as const;
const mintData = encodeFunctionData({ abi: parseAbi(['function mint(address to) returns (uint256)']), functionName: 'mint', args: [ACCOUNT] });
const SALT = sponsorSalt('https://jebi-app.onrender.com');
const eligible = { eligible: true, remaining: 3, call: { target: NFT, dataHash: calldataHash(mintData), salt: SALT } };

describe('sponsored typed data', () => {
  it('pins the EIP-712 domain (version 2, per-deployment salt — web audit S-4) and the SponsoredCall type', () => {
    expect(SPONSOR_DOMAIN_BASE).toEqual({ name: 'JEBI', version: '2', chainId: 91342, verifyingContract: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' });
    expect(SALT).toBe('0x' + SALT.slice(2)); // 32 bytes
    expect(SALT).toHaveLength(66);
    const encodeType = `SponsoredCall(${SPONSORED_CALL_TYPES.SponsoredCall.map((f) => `${f.type} ${f.name}`).join(',')})`;
    expect(encodeType).toBe('SponsoredCall(string card,uint256 stage,address account,address target,bytes32 dataHash,uint256 nonce,uint256 deadline)');
    expect(keccak256(toHex(encodeType))).toBe('0xc682200ad72289da1cd5e76e571cac3f0dc5af0f2559ed6dd76a7038496b01be');
  });

  it('builds exactly the site’s typed data and body for the same inputs', () => {
    const args = { shortId: 'ab12cd34', stage: 1, account: ACCOUNT, eligibility: eligible, params: { amount: '0.1' }, nowSeconds: 1_800_000_000, nonce: 42n };
    const mine = sponsoredRequest(args);
    const theirs = site.sponsoredRequest(args);
    expect(mine.typedData).toEqual(theirs.typedData);
    expect(hashTypedData(mine.typedData)).toBe(hashTypedData(theirs.typedData));
    expect(mine.body('0xsig' as `0x${string}`)).toEqual(theirs.body('0xsig' as `0x${string}`));
    expect(SPONSOR_TTL_SECONDS).toBe(site.SPONSOR_TTL_SECONDS);
    expect(eligibilityPath('ab12cd34', 2, ACCOUNT, { amount: '1' })).toBe(site.eligibilityUrl('ab12cd34', 2, ACCOUNT, { amount: '1' }));
  });

  it('pins the digest of a fixed request (any drift in domain, type or message breaks this)', () => {
    const { typedData } = sponsoredRequest({ shortId: 'ab12cd34', stage: 0, account: ACCOUNT, eligibility: eligible, nowSeconds: 1_800_000_000, nonce: 7n });
    expect(typedData.message.deadline).toBe(1_800_000_600n);
    expect(hashTypedData(typedData)).toMatchInlineSnapshot(`"0x6b8ab385e5bd110e12b0e4271f9be9e1d3a0628aea937297f63e171b240593d6"`);
  });

  it('serialises for eth_signTypedData_v4 with the EIP712Domain type and decimal strings', () => {
    const { json } = sponsoredRequest({ shortId: 'ab12cd34', stage: 0, account: ACCOUNT, eligibility: eligible, nowSeconds: 1_800_000_000, nonce: 7n });
    const parsed = JSON.parse(json);
    expect(parsed.primaryType).toBe('SponsoredCall');
    expect(parsed.types.EIP712Domain.map((f: { name: string }) => f.name)).toEqual(['name', 'version', 'chainId', 'verifyingContract', 'salt']);
    expect(parsed.domain.salt).toBe(SALT);
    expect(parsed.message.nonce).toBe('7');
    expect(parsed.message.deadline).toBe('1800000600');
    expect(parsed.domain.chainId).toBe(91342);
  });

  it('refuses to build for an ineligible answer', () => {
    expect(() => sponsoredRequest({ shortId: 'x', stage: 0, account: ACCOUNT, eligibility: { eligible: false, remaining: 0 }, nowSeconds: 0 })).toThrow();
  });
});

describe('eligibility decision', () => {
  it('reads answers defensively', () => {
    expect(readEligibility(eligible)?.eligible).toBe(true);
    expect(readEligibility({ eligible: true, remaining: 1 })?.eligible).toBe(false); // no call to sign
    expect(readEligibility({ eligible: true, remaining: 1, call: { target: '0x12', dataHash: '0x34' } })?.eligible).toBe(false);
    // An answer without the deployment salt (an old server) is not signable.
    expect(readEligibility({ eligible: true, remaining: 1, call: { target: NFT, dataHash: calldataHash(mintData) } })?.eligible).toBe(false);
    expect(readEligibility({ eligible: false, reason: 'Sponsorship is paused: …', remaining: 2 })).toMatchObject({ eligible: false, remaining: 2 });
    expect(readEligibility({ error: 'not found' })).toBeNull();
    expect(readEligibility(null)).toBeNull();
  });
  it('sponsors only a sponsorable, eligible, single step that was not turned off', () => {
    const e = readEligibility(eligible);
    expect(shouldSponsor({ sponsorable: true, eligibility: e, off: false, batching: false })).toBe(true);
    expect(shouldSponsor({ sponsorable: false, eligibility: e, off: false, batching: false })).toBe(false);
    expect(shouldSponsor({ sponsorable: true, eligibility: e, off: true, batching: false })).toBe(false);
    expect(shouldSponsor({ sponsorable: true, eligibility: e, off: false, batching: true })).toBe(false);
    expect(shouldSponsor({ sponsorable: true, eligibility: readEligibility({ eligible: false, remaining: 0 }), off: false, batching: false })).toBe(false);
    expect(shouldSponsor({ sponsorable: true, eligibility: null, off: false, batching: false })).toBe(false);
    expect(SPONSORED_LABEL).toBe('Gas free · sponsored');
  });
});

describe('fallback decision', () => {
  const hash = `0x${'ab'.repeat(32)}`;
  it('classifies the submit answer', () => {
    expect(readSponsorSubmit(200, { txHash: hash, remaining: 2 })).toEqual({ kind: 'ok', txHash: hash });
    expect(readSponsorSubmit(503, { error: 'Sponsorship is paused: the JEBI relayer is low on gas.' }).kind).toBe('paused');
    expect(readSponsorSubmit(403, { error: 'Sponsorship is paused: …' }).kind).toBe('paused');
    expect(readSponsorSubmit(404, { error: 'sponsorship is not enabled' }).kind).toBe('paused');
    expect(readSponsorSubmit(403, { error: 'This wallet has used its 3 sponsored calls for today.' })).toEqual({ kind: 'error', message: 'This wallet has used its 3 sponsored calls for today.' });
    expect(readSponsorSubmit(200, { txHash: '0x12' }).kind).toBe('error');
    expect(readSponsorSubmit(502, null)).toEqual({ kind: 'error', message: 'Sponsorship failed (502).' });
  });
  it('a rejected signature cancels; any other signing failure pays as usual', () => {
    expect(signFailure({ code: 4001, message: 'User rejected the request.' })).toBe('cancelled');
    expect(signFailure(new Error('User denied message signature'))).toBe('cancelled');
    expect(signFailure({ code: 4200, message: 'eth_signTypedData_v4 is not supported' })).toBe('fallback');
    expect(signFailure({ code: -32603, message: 'Internal error' })).toBe('fallback');
  });
});
