import { describe, it, expect, vi } from 'vitest';
import { blockRegistry, blockSelector, blockSpecHash, onchainInfo, registryBlockId, type RegistryRecord } from '@jebi/core';
import { stageSummaries, toGetResponse } from '../src/lib/call-logic';
import { createRecordCache, parseRegistryAddress, MAX_STALE_MS } from '../src/lib/onchain-registry';
import { buildListing, suggestSlug, writableSignatures } from '../src/app/_lib/listing';

const CREATOR = '0x1111111111111111111111111111111111111111';
const REG = '0x0Ba200a06F1f4EB55344A6C7983BBdC9a36447ee' as const;
const base = { shortId: 'reg12345', creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png' };
const card = { ...base, template: 'chain', params: JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }, { blockId: 'sae.teth.claim', params: {} }] }) };
const dojang = { verified: true, source: 'upbit' as const };

function record(id: string, over: Partial<RegistryRecord> = {}): RegistryRecord {
  const b = blockRegistry.get(id)!;
  return {
    slug: id, target: typeof b.target === 'string' ? b.target : '0x0000000000000000000000000000000000000000', selector: blockSelector(b),
    chainId: BigInt(b.chainId), status: 2, registrant: CREATOR, specHash: blockSpecHash(b), uri: '', ...over,
  };
}

describe('JEBI_REGISTRY: onchain facts on stage summaries', () => {
  it('unset (no records) → summaries exactly as before', () => {
    const s = stageSummaries(card);
    expect(s.every((x) => x.onchain === undefined)).toBe(true);
    expect(s.every((x) => x.projectVerified)).toBe(true);
  });

  it('verified only when the seed, the registry status and the spec hash all agree', () => {
    const onchain = new Map([
      ['jebi.nft.mint', record('jebi.nft.mint')],
      ['sae.teth.claim', record('sae.teth.claim', { specHash: `0x${'ab'.repeat(32)}` })],
    ]);
    const s = stageSummaries(card, { onchain });
    expect(s[0].onchain).toEqual({ registered: true, status: 'verified', registrant: CREATOR, specHashMatches: true });
    expect(s[0].projectVerified).toBe(true);
    expect(s[1].onchain?.specHashMatches).toBe(false);
    expect(s[1].projectVerified).toBe(false);
    expect(toGetResponse(card, { baseUrl: 'https://j.test', dojang, onchain }).trust?.blocksVerified).toBe(false);
  });

  it('a revoked or missing record is not verified', () => {
    expect(stageSummaries(card, { onchain: new Map([['jebi.nft.mint', record('jebi.nft.mint', { status: 3 })]]) })[0].projectVerified).toBe(false);
    expect(stageSummaries(card, { onchain: new Map() })[0]).toMatchObject({ projectVerified: false, onchain: { registered: false } });
  });

  it('onchainInfo for a block whose record is fine', () => {
    expect(onchainInfo(blockRegistry.get('jebi.nft.mint')!, record('jebi.nft.mint')).specHashMatches).toBe(true);
  });
});

describe('registry record cache', () => {
  // Pages per status (2 verified, 3 revoked); proposals (1) must never be read for trust.
  const fakeClient = (records: RegistryRecord[], fail = false) => ({
    readContract: vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
      if (fail) throw new Error('rpc down');
      const status = Number(args?.[0]);
      if (status === 1) throw new Error('proposals must not be read for trust marks');
      const mine = records.filter((r) => r.status === status);
      if (functionName === 'blockCount') return BigInt(mine.length);
      if (functionName === 'blocksPage') return [mine.map((r) => registryBlockId(r.slug)), mine];
      throw new Error(functionName);
    }),
  });

  it('is off without an address, reads once per 60 s, and keeps the last good copy for a while when the chain fails', async () => {
    expect(await createRecordCache(fakeClient([]), undefined)()).toBeUndefined();
    let t = 0;
    const client = fakeClient([record('jebi.nft.mint')]);
    const read = createRecordCache(client, REG, () => t);
    expect((await read())!.get('jebi.nft.mint')?.status).toBe(2);
    const calls = client.readContract.mock.calls.length;
    t = 30_000;
    await read();
    expect(client.readContract.mock.calls.length).toBe(calls);
    t = 61_000;
    client.readContract.mockImplementation(async () => { throw new Error('rpc down'); });
    expect((await read())!.get('jebi.nft.mint')?.status).toBe(2); // stale copy, still young
    t = MAX_STALE_MS + 1;
    const expired = await read();
    expect(onchainInfo(blockRegistry.get('jebi.nft.mint')!, expired!.get('jebi.nft.mint')).status).toBe('unverifiable');
  });

  it('fails closed (R-1): never read → every block is unverifiable and no stage counts as verified', async () => {
    const records = await createRecordCache(fakeClient([], true), REG)();
    expect(records).toBeDefined();
    const s = stageSummaries(card, { onchain: records });
    expect(s.every((x) => x.onchain?.status === 'unverifiable' && !x.projectVerified)).toBe(true);
    expect(toGetResponse(card, { baseUrl: 'https://j.test', dojang, onchain: records }).trust?.blocksVerified).toBe(false);
  });

  it('only curated ids count: a verified proposal under its own id is ignored', async () => {
    const rec = record('jebi.nft.mint');
    const client = { readContract: vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
      const status = Number(args?.[0]);
      if (functionName === 'blockCount') return status === 2 ? 1n : 0n;
      return [[`0x${'12'.repeat(32)}`], [rec]]; // id != keccak256(slug)
    }) };
    const records = await createRecordCache(client, REG)();
    expect(records!.get('jebi.nft.mint')).toBeUndefined();
  });

  it('parses the address strictly', () => {
    expect(parseRegistryAddress(undefined)).toBeUndefined();
    expect(parseRegistryAddress(' ')).toBeUndefined();
    expect(parseRegistryAddress(REG)).toBe(REG);
    expect(() => parseRegistryAddress('0x12')).toThrow('JEBI_REGISTRY');
  });
});

describe('List your contract: the proposed block', () => {
  const input = {
    slug: 'acme.stake', projectName: 'Acme', name: 'Stake', description: 'Stake tokens', category: 'stake',
    target: '0x752Ca93f6F5EfC7B9465322D5d167a4AEb96094b', signature: 'function stake(uint256 amount, address beneficiary)',
  };

  it('builds a valid, unverified block with user params and a stable hash', () => {
    const r = buildListing(input);
    if (!r.ok) throw new Error(r.error);
    expect(r.block.project).toEqual({ id: 'acme', name: 'Acme', verified: false });
    expect(r.block.args).toEqual([
      { source: 'user', name: 'amount', param: 'amount', label: 'amount (uint256)' },
      { source: 'user', name: 'beneficiary', param: 'beneficiary', label: 'beneficiary (address)' },
    ]);
    expect(r.selector).toBe('0x7acb7757');
    expect(r.specHash).toBe(blockSpecHash(r.block));
    expect(buildListing(input)).toEqual(r);
  });

  it('refuses view functions, structs and bad signatures; payable adds an ETH amount', () => {
    expect(buildListing({ ...input, signature: 'function balanceOf(address) view returns (uint256)' })).toMatchObject({ ok: false });
    expect(buildListing({ ...input, signature: 'function go((uint256 a) p)' })).toMatchObject({ ok: false, error: expect.stringMatching(/struct/) });
    expect(buildListing({ ...input, signature: 'nope' })).toMatchObject({ ok: false });
    const pay = buildListing({ ...input, signature: 'function deposit() payable' });
    expect(pay.ok && pay.block.value).toEqual({ source: 'user', param: 'value', label: 'Amount (ETH)', unit: 'ether' });
  });

  it('lists the writable functions of an explorer ABI and suggests slugs', () => {
    const abi = [
      { type: 'function', name: 'withdrawToken', stateMutability: 'nonpayable', inputs: [{ name: 'token', type: 'address' }], outputs: [] },
      { type: 'function', name: 'feeBps', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint16' }] },
      { type: 'event', name: 'X', inputs: [] },
    ];
    expect(writableSignatures(abi)).toEqual(['function withdrawToken(address token)']);
    expect(writableSignatures(null)).toEqual([]);
    expect(suggestSlug('JEBI Router', 'function withdrawToken(address token)')).toBe('jebi-router.withdraw-token');
  });
});
