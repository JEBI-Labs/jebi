/**
 * REGRESSION — sponsored calls (lib/sponsor.ts) and the relayer transaction lifecycle
 * (lib/relayer-tx.ts). Converted from test/audit/sponsor-audit.test.ts and the "relayer nonce
 * wedge" suspicion; each test asserts the SAFE behaviour and keeps the audit id in its name.
 */
import { describe, it, expect } from 'vitest';
import { keccak256, verifyTypedData, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sponsoredCallTypedData, sponsorSalt, JEBI_NFT_ADDRESS, SIMPLE_7702_ACCOUNT, delegationDesignator, type TxPayload } from '@jebi/core';
import {
  checkEligibility, deriveSponsoredCall, submitSponsored, DEFAULT_SPONSOR_POLICY, SponsorError, PAUSED,
  type SponsorRequest, type SubmitDeps,
} from '../../src/lib/sponsor';
import { memoryReservations } from '../../src/lib/reservation';
import { bumpFees, nextNonce, reconcile, relayerFees, sendRelayed, RelayerPaused, type RelayerDeps, type RelayerRow, type RelayerStore } from '../../src/lib/relayer-tx';
import { DEFAULT_RELAYER_TX } from '../../src/lib/config';

const user = privateKeyToAccount('0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba');
const CREATOR = '0x1111111111111111111111111111111111111111';
const NOW = 1_800_000_000n;
const SALT = sponsorSalt('https://j.test');
const mintCard = {
  shortId: 'audit001', creator: CREATOR, title: 'T', description: 'D', icon: 'https://x.test/i.png',
  template: 'chain', params: JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }] }),
};
const postOpts = { baseUrl: 'https://j.test', stampSchemaUid: `0x${'1'.repeat(64)}` as const, demoAttestations: {} };
const tick = (ms = 1) => new Promise((r) => setTimeout(r, ms));

/** In-memory stand-in for sponsor-deps.ts with the SAME semantics: atomic reservation, every row counts. */
function world(policy = { ...DEFAULT_SPONSOR_POLICY, cooldownSeconds: 0 }, code: Record<string, Hex | undefined> = {}) {
  const mem = memoryReservations<{ id: string; account: string; nonce: string; at: number; status: string }>();
  const sent: { tx: TxPayload; gas: bigint }[] = [];
  const deps: SubmitDeps = {
    policy,
    now: () => NOW,
    relayerBalance: async () => 3_000_000_000_000_000n,
    countSince: async (_since, account) => { await tick(); return mem.rows.filter((r) => !account || r.account === account).length; },
    dojang: async () => { await tick(5); return { verified: true, source: 'giwa' } as never; },
    getCode: async (a) => code[a.toLowerCase()],
    queueHealthy: async () => true,
    salt: SALT,
    postOpts,
    verifyTypedData: (args) => verifyTypedData(args as unknown as Parameters<typeof verifyTypedData>[0]),
    reserve: async (row) => {
      await tick();
      if (mem.rows.some((r) => r.account === row.account && r.nonce === row.nonce)) return { ok: false, reason: 'replay' };
      const r = await mem.reserve({ id: `row${mem.rows.length}`, account: row.account, nonce: row.nonce, at: Number(NOW) * 1000, status: 'pending' },
        { perAccount: policy.perWalletDaily, global: policy.globalDaily, cooldownSeconds: policy.cooldownSeconds }, new Date(Number(NOW) * 1000));
      return r.ok ? { ok: true, id: r.row.id } : { ok: false, reason: r.reason };
    },
    estimateGas: async () => { await tick(); return 70_000n; },
    send: async (tx, gas) => { sent.push({ tx, gas }); return `0x${sent.length.toString(16).padStart(64, '0')}`; },
    markSubmitted: async (id) => { mem.rows.find((r) => r.id === id)!.status = 'submitted'; },
    markFailed: async (id) => { mem.rows.find((r) => r.id === id)!.status = 'failed'; },
  };
  return { deps, rows: mem.rows, sent };
}

async function signed(nonce: bigint, account = user, salt = SALT): Promise<SponsorRequest> {
  const addr = account.address.toLowerCase() as `0x${string}`;
  const call = deriveSponsoredCall(mintCard, 0, addr, {}, { postOpts, now: () => NOW });
  const deadline = NOW + 600n;
  const typed = sponsoredCallTypedData({ card: mintCard.shortId, stage: 0n, account: addr, target: call.target, dataHash: call.dataHash, nonce, deadline }, salt);
  const signature = await account.signTypedData(typed);
  return { shortId: mintCard.shortId, stage: 0, account: addr, nonce: nonce.toString(), deadline: deadline.toString(), signature };
}

describe('REGRESSION sponsored calls (web audit S-1, S-2, S-4)', () => {
  it('S-2: the per-wallet and global caps are reserved atomically — 40 concurrent requests at cap 3 send exactly 3', async () => {
    const w = world({ ...DEFAULT_SPONSOR_POLICY, perWalletDaily: 3, globalDaily: 5, cooldownSeconds: 0 });
    const reqs = await Promise.all(Array.from({ length: 40 }, (_, i) => signed(BigInt(i + 1))));
    const results = await Promise.allSettled(reqs.map((r) => submitSponsored(mintCard, r, w.deps)));
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(3);
    expect(w.sent.length).toBe(3);
    expect(results.filter((r) => r.status === 'rejected').every((r) => ((r as PromiseRejectedResult).reason as SponsorError).status === 403)).toBe(true);
  });

  it('S-2b: failed sends count toward the cap — retries are not free', async () => {
    const w = world({ ...DEFAULT_SPONSOR_POLICY, perWalletDaily: 2, cooldownSeconds: 0 });
    w.deps.send = async () => { throw new Error('nonce too low'); };
    for (let i = 0; i < 2; i++) await expect(submitSponsored(mintCard, await signed(BigInt(100 + i)), w.deps)).rejects.toMatchObject({ status: 502 });
    w.deps.send = async () => `0x${'ab'.repeat(32)}`;
    await expect(submitSponsored(mintCard, await signed(200n), w.deps)).rejects.toMatchObject({ status: 403 });
    expect(w.rows.filter((r) => r.status === 'failed').length).toBe(2);
  });

  it('S-2c: a per-wallet cool-down spaces sponsored calls (failures included)', async () => {
    const w = world({ ...DEFAULT_SPONSOR_POLICY, perWalletDaily: 5, cooldownSeconds: 30 });
    await submitSponsored(mintCard, await signed(1n), w.deps);
    await expect(submitSponsored(mintCard, await signed(2n), w.deps)).rejects.toMatchObject({ status: 429 });
  });

  it('S-1: the relayed call carries a FIXED gas limit; a call needing more is refused before any send', async () => {
    const w = world();
    await submitSponsored(mintCard, await signed(1n), w.deps);
    expect(w.sent[0].gas).toBe(DEFAULT_SPONSOR_POLICY.gasLimit);
    expect(DEFAULT_SPONSOR_POLICY.gasLimit).toBeLessThanOrEqual(150_000n);
    const heavy = world();
    heavy.deps.estimateGas = async () => 10_500_000n; // the PoC's onERC721Received burner
    await expect(submitSponsored(mintCard, await signed(2n), heavy.deps)).rejects.toMatchObject({ status: 403, message: expect.stringMatching(/more gas/) });
    expect(heavy.sent.length).toBe(0);
    expect(heavy.rows[0].status).toBe('failed'); // and it counted
  });

  it('S-1: accounts with code are refused unless they are EOAs delegated to Simple7702Account', async () => {
    const CONTRACT_WALLET = '0x00000000000000000000000000000000000c0de1' as const;
    const DELEGATED = '0x00000000000000000000000000000000000c0de2' as const;
    const w = world(undefined, { [CONTRACT_WALLET]: '0x6080604052', [DELEGATED]: delegationDesignator(SIMPLE_7702_ACCOUNT) });
    w.deps.verifyTypedData = async () => true; // even if the contract "signs" (ERC-1271 always-valid)
    const req = (account: `0x${string}`): SponsorRequest => ({ shortId: mintCard.shortId, stage: 0, account, nonce: '1', deadline: (NOW + 60n).toString(), signature: '0x00' });
    await expect(submitSponsored(mintCard, req(CONTRACT_WALLET), w.deps)).rejects.toMatchObject({ status: 403, message: expect.stringMatching(/contract code/) });
    await expect(submitSponsored(mintCard, req(DELEGATED), w.deps)).resolves.toHaveProperty('txHash');
    const down = world();
    down.deps.getCode = async () => { throw new Error('rpc'); };
    expect((await checkEligibility(mintCard, 0, user.address, {}, down.deps)).eligible).toBe(false); // fail closed
    expect(w.sent.map((s) => s.tx.to.toLowerCase())).toEqual([JEBI_NFT_ADDRESS.toLowerCase()]);
  });

  it('S-4: the EIP-712 domain is bound to this deployment (verifyingContract + origin salt); another deployment’s signature is refused', async () => {
    const typed = sponsoredCallTypedData({ card: 'x', stage: 0n, account: user.address, target: CREATOR, dataHash: `0x${'0'.repeat(64)}`, nonce: 1n, deadline: 1n }, SALT);
    expect(typed.domain).toMatchObject({ name: 'JEBI', version: '2', chainId: 91342, verifyingContract: '0x7E05B723abf92141474b7cF6d54c4447828c6f65', salt: SALT });
    const w = world();
    const elsewhere = await signed(1n, user, sponsorSalt('https://another-jebi.example'));
    await expect(submitSponsored(mintCard, elsewhere, w.deps)).rejects.toMatchObject({ status: 401 });
    const e = await checkEligibility(mintCard, 0, user.address, {}, w.deps);
    expect(e.call?.salt).toBe(SALT);
  });

  it('nonce wedge: an unhealthy relayer queue pauses sponsorship (503) instead of queueing behind a stuck transaction', async () => {
    const w = world();
    w.deps.queueHealthy = async () => false;
    await expect(submitSponsored(mintCard, await signed(1n), w.deps)).rejects.toMatchObject({ status: 503, message: PAUSED });
    const busy = world();
    busy.deps.send = async () => { throw new RelayerPaused('relayer queue is full'); };
    await expect(submitSponsored(mintCard, await signed(2n), busy.deps)).rejects.toMatchObject({ status: 503 });
  });

  it('SOUND (kept): a signature is bound to card, stage, account, calldata, nonce and deadline; replay is refused', async () => {
    const w = world();
    const good = await signed(1n);
    const otherCard = { ...mintCard, shortId: 'audit002' };
    await expect(submitSponsored(otherCard, { ...good, shortId: 'audit002' }, w.deps)).rejects.toMatchObject({ status: 401 });
    await expect(submitSponsored(mintCard, { ...good, account: CREATOR }, w.deps)).rejects.toMatchObject({ status: 401 });
    await expect(submitSponsored(mintCard, { ...good, nonce: '2' }, w.deps)).rejects.toMatchObject({ status: 401 });
    await expect(submitSponsored(mintCard, { ...good, deadline: (NOW + 601n).toString() }, w.deps)).rejects.toMatchObject({ status: 401 });
    await submitSponsored(mintCard, good, w.deps);
    await expect(submitSponsored(mintCard, good, w.deps)).rejects.toMatchObject({ status: 409 });
    expect(w.sent.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
// The relayer transaction lifecycle (suspected "nonce wedge")
// ---------------------------------------------------------------------------------------------

function relayerWorld(opts: { chainPending?: number; receipts?: Record<string, 'success' | 'reverted'>; minedNonce?: number; failBroadcast?: boolean } = {}) {
  const rows: RelayerRow[] = [];
  const broadcast: { nonce: number; hash: Hex; maxFeePerGas: bigint }[] = [];
  let lock: Promise<unknown> = Promise.resolve();
  let clock = new Date('2026-11-30T00:00:00Z');
  const key = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
  const store: RelayerStore = {
    highestLiveNonce: async (_tx, s) => { const live = rows.filter((r) => r.sender === s && r.status !== 'failed'); return live.length ? Math.max(...live.map((r) => r.nonce)) : null; },
    pendingCount: async (_tx, s) => rows.filter((r) => r.sender === s && ['sending', 'sent'].includes(r.status)).length,
    insert: async (_tx, row) => { const id = `t${rows.length}`; rows.push({ ...row, id, attempts: 1, prevHashes: '', createdAt: clock }); return id; },
    update: async (_tx, id, data) => { Object.assign(rows.find((r) => r.id === id)!, data); },
    open: async (s) => rows.filter((r) => r.sender === s && ['sending', 'sent', 'stuck'].includes(r.status)),
    health: async (s) => ({ pending: rows.filter((r) => r.sender === s && r.status === 'sent').length, stuck: rows.filter((r) => r.status === 'stuck').length, oldestPendingSeconds: 0, healthy: !rows.some((r) => r.status === 'stuck') }),
    settle: async () => {},
  };
  const d: RelayerDeps = {
    signer: { address: key.address, sign: (tx) => key.signTransaction(tx) },
    chain: {
      chainId: 91342,
      pendingNonce: async () => { await tick(); return opts.chainPending ?? 0; },
      minedNonce: async () => opts.minedNonce ?? 0,
      baseFee: async () => 323n,
      sendRaw: async (raw) => {
        await tick();
        if (opts.failBroadcast) throw new Error('insufficient funds');
        const hash = keccak256(raw);
        const row = rows.find((r) => r.txHash === hash);
        broadcast.push({ nonce: row?.nonce ?? -1, hash, maxFeePerGas: BigInt(row?.maxFeePerGas ?? '0') });
        return hash;
      },
      receipt: async (h) => opts.receipts?.[h] ?? null,
    },
    store,
    locked: (fn) => { const run = lock.then(() => fn({} as never)); lock = run.catch(() => {}); return run; },
    policy: DEFAULT_RELAYER_TX,
    now: () => clock,
  };
  return { d, rows, broadcast, advance: (s: number) => { clock = new Date(clock.getTime() + s * 1000); } };
}
const req = { kind: 'relay' as const, to: JEBI_NFT_ADDRESS, data: '0x6a627842' as Hex, value: 0n, gas: 150_000n };

describe('REGRESSION relayer transaction lifecycle (web audit: nonce wedge, production-readiness)', () => {
  it('single writer: 10 concurrent sends get 10 distinct consecutive nonces, explicit gas and capped fees', async () => {
    const r = relayerWorld({ chainPending: 5 });
    r.d.policy = { ...DEFAULT_RELAYER_TX, maxPending: 100 };
    const hashes = await Promise.all(Array.from({ length: 10 }, () => sendRelayed(req, r.d)));
    expect(new Set(hashes).size).toBe(10);
    expect(r.rows.map((x) => x.nonce).sort((a, b) => a - b)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(r.rows.every((x) => x.gas === '150000' && BigInt(x.maxFeePerGas) <= DEFAULT_RELAYER_TX.maxFeePerGas)).toBe(true);
    expect(nextNonce(3, null)).toBe(3);
    expect(nextNonce(3, 7)).toBe(8);
    expect(relayerFees(323n, DEFAULT_RELAYER_TX)).toEqual({ maxFeePerGas: 323n * 2n + DEFAULT_RELAYER_TX.tip, maxPriorityFeePerGas: DEFAULT_RELAYER_TX.tip });
    expect(() => relayerFees(10n ** 12n, DEFAULT_RELAYER_TX)).toThrow(RelayerPaused);
  });

  it('the hash is written before the broadcast; a failed broadcast frees the nonce', async () => {
    const r = relayerWorld({ failBroadcast: true });
    await expect(sendRelayed(req, r.d)).rejects.toThrow(/insufficient funds/);
    expect(r.rows[0].status).toBe('failed');
    const ok = relayerWorld();
    await sendRelayed(req, ok.d);
    expect(ok.rows[0]).toMatchObject({ nonce: 0, status: 'sent' });
  });

  it('a full queue pauses (RelayerPaused) instead of stacking more transactions', async () => {
    const r = relayerWorld();
    for (let i = 0; i < DEFAULT_RELAYER_TX.maxPending; i++) await sendRelayed(req, r.d);
    await expect(sendRelayed(req, r.d)).rejects.toThrow(RelayerPaused);
  });

  it('reconciliation settles mined rows; a stuck one is replaced with the same nonce and higher fees, then marked stuck', async () => {
    const r = relayerWorld();
    const h0 = await sendRelayed(req, r.d);
    const h1 = await sendRelayed(req, r.d);
    (r.d.chain as { receipt: (h: Hex) => Promise<'success' | 'reverted' | null> }).receipt = async (h) => (h === h0 ? 'success' : null);
    await reconcile(r.d);
    expect(r.rows[0].status).toBe('mined');
    expect(r.rows[1].status).toBe('sent'); // too young to replace
    r.advance(DEFAULT_RELAYER_TX.stuckSeconds + 1);
    await reconcile(r.d);
    expect(r.rows[1]).toMatchObject({ nonce: 1, attempts: 2 });
    expect(r.rows[1].txHash).not.toBe(h1);
    expect(r.rows[1].prevHashes).toContain(h1);
    expect(BigInt(r.rows[1].maxFeePerGas)).toBeGreaterThan(BigInt(r.broadcast[1].maxFeePerGas) * 11n / 10n);
    for (let i = 0; i < DEFAULT_RELAYER_TX.maxReplacements + 1; i++) { r.advance(DEFAULT_RELAYER_TX.stuckSeconds * (i + 3)); await reconcile(r.d); }
    expect(r.rows[1].status).toBe('stuck');
    expect((await r.d.store.health(r.d.signer.address.toLowerCase(), new Date(), 4)).healthy).toBe(false);
    // An old broadcast of the replaced transaction that does get mined still settles the row.
    (r.d.chain as { receipt: (h: Hex) => Promise<'success' | 'reverted' | null> }).receipt = async (h) => (h === h1 ? 'success' : null);
    await reconcile(r.d);
    expect(r.rows[1]).toMatchObject({ status: 'mined', txHash: h1 });
    expect(bumpFees(100n, 10n, 1000n)).toEqual({ maxFeePerGas: 126n, maxPriorityFeePerGas: 13n });
  });

  it('a preconfirmed or unreadable receipt settles nothing, and the row is neither replaced, marked stuck nor dropped', async () => {
    const opts: Parameters<typeof relayerWorld>[0] = {};
    const r = relayerWorld(opts);
    const settled: string[] = [];
    r.d.store.settle = async (_id, s) => { settled.push(s); };
    const hash = await sendRelayed({ ...req, refId: 'call1' }, r.d);
    const chain = r.d.chain as { receipt: typeof r.d.chain.receipt };
    chain.receipt = async () => 'preconfirmed';
    expect(await reconcile(r.d)).toEqual({ settled: 0, replaced: 0, stuck: 0 });
    // Long past the replacement window, with the nonce already used on chain.
    opts.minedNonce = 1;
    r.advance(DEFAULT_RELAYER_TX.stuckSeconds * 10);
    await reconcile(r.d);
    chain.receipt = async () => { throw new Error('rpc down'); };
    await reconcile(r.d);
    expect(r.rows[0]).toMatchObject({ status: 'sent', attempts: 1, txHash: hash });
    expect(r.broadcast).toHaveLength(1);
    expect(settled).toEqual([]);
    // It then seals as reverted: that is the recorded outcome.
    chain.receipt = async () => 'reverted';
    await reconcile(r.d);
    expect(r.rows[0].status).toBe('reverted');
    expect(settled).toEqual(['reverted']);
  });

  it('mined between the receipt read and the nonce read: settled, not dropped; a nonce used elsewhere is still dropped', async () => {
    for (const [late, status] of [['success', 'mined'], ['preconfirmed', 'sent'], [null, 'failed']] as const) {
      const r = relayerWorld({ minedNonce: 1 });
      await sendRelayed(req, r.d);
      r.advance(DEFAULT_RELAYER_TX.stuckSeconds + 1);
      let reads = 0;
      (r.d.chain as { receipt: typeof r.d.chain.receipt }).receipt = async () => (reads++ === 0 ? null : late);
      await reconcile(r.d);
      expect(r.rows[0].status).toBe(status);
      expect(r.broadcast).toHaveLength(1);
    }
  });
});
