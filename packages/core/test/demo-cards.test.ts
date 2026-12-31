import { describe, expect, it } from 'vitest';
import { decodeFunctionData, keccak256, parseEther, toHex, type Hex } from 'viem';
import {
  BLOCK_GATES, CREW_AGE_GATE, DEMO_EVENTS, DEMO_KRW_ABI, EVENT_PASS_ABI, JEBI_DEPLOYMENTS, KOREAN_ID_GATE, KPROOF, YEONGDEUNGPO_GATE, MEETUP_AGE_GATE, NO_KRW_RATE,
  PROOF_GATES, WHISKY_AGE_GATE, YONGSAN_GATE, blockRegistry, buildBlockApprovals, buildBlockTx, gateConfig, gatePrecheck, regionsHash, validateBlockDef,
} from '../src';

const ALICE = '0x18c9bC617aE03be5D877e49598c1485AE28EaC18';
const CREATOR = '0x664bB672e306DC304ADAE5F0d0663844fEB74984';
const ctx = (userParams = {}) => ({ creatorParams: {}, userParams, account: ALICE, creator: CREATOR, now: 0n });

describe('gates of the demo cards', () => {
  it('hashes regions exactly as KProof does', () => {
    // Values computed with the input code of demo.koreanproof.com (2026-12-31).
    expect(regionsHash(YONGSAN_GATE.regions!)).toBe('0x918720ad2917ddb8f8265d066d5b0363597b687a6d126e9025a9cbd5b08dce40');
    expect(regionsHash(YEONGDEUNGPO_GATE.regions!)).toBe('0x2c54f3b9d0cf8364569bbdd72414d3624ddbcece59c55e4b3ba74dbeb603ed1e');
    const both = [...YONGSAN_GATE.regions!, ...YEONGDEUNGPO_GATE.regions!];
    expect(regionsHash(both)).toBe('0xfd797f905c9245cea0e0b69b57c15f0ec08f1f9e3d5ddeefc02650acc3bac27d');
    expect(regionsHash(both.reverse())).toBe('0xfd797f905c9245cea0e0b69b57c15f0ec08f1f9e3d5ddeefc02650acc3bac27d');
    for (const bad of [[], [{ area: '' }], [{ area: '서울특별시  용산구' }], [{ area: '서울특별시, 용산구' }], [{ area: '가'.repeat(22) }], [both[0], both[0]]]) expect(() => regionsHash(bad)).toThrow();
  });

  it('ages are whole years on the day of the event', () => {
    const age = (birth: string, day: string) => Number(day.slice(0, 4)) - Number(birth.slice(0, 4)) - (day.slice(4) < birth.slice(4) ? 1 : 0);
    const next = (d: string, by: number) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6) + by)).toISOString().slice(0, 10).replace(/-/g, '');
    for (const [gate, day, min, max] of [[CREW_AGE_GATE, '20270130', 19, 39], [MEETUP_AGE_GATE, '20270123', 20, 30], [WHISKY_AGE_GATE, '20270101', 19, null]] as const) {
      const [{ from, to }] = gate.conditions;
      expect([age(to, day), age(next(to, 1), day)], gate.slug).toEqual([min, min - 1]);
      if (max) expect([age(from, day), age(next(from, -1), day)], gate.slug).toEqual([max, max + 1]);
    }
  });

  it('each gate has its own scope and question, and the verifier of its circuit', () => {
    const configs = PROOF_GATES.map((g) => gateConfig(g, ALICE));
    for (const k of ['scope', 'question'] as const) expect(new Set(configs.map((c) => c[k])).size).toBe(PROOF_GATES.length);
    expect(new Set(PROOF_GATES.map((g) => g.id)).size).toBe(PROOF_GATES.length);
    expect(gateConfig(YEONGDEUNGPO_GATE, ALICE).verifier).toBe(KPROOF.regionVerifier);
    expect(gateConfig(KOREAN_ID_GATE, ALICE).verifier).toBe(KPROOF.birthDateVerifier);
    for (const g of PROOF_GATES) expect([...`${g.appLabel} · 받을 지갑 0x1234…5678`].length).toBeLessThanOrEqual(80);
  });
});

describe('blocks of the demo cards', () => {
  it('a dKRW buy carries the signed price and the creator, and is not built without a price', () => {
    const block = blockRegistry.get('jebi.dkrw.buy')!;
    expect(() => buildBlockTx(block, ctx({ amount: '0.05' }))).toThrow(NO_KRW_RATE);
    const tx = buildBlockTx(block, { ...ctx({ amount: '0.05' }), krwRate: '0x1234' });
    expect(tx).toMatchObject({ to: JEBI_DEPLOYMENTS.demoKrw, value: parseEther('0.05').toString() });
    expect(decodeFunctionData({ abi: DEMO_KRW_ABI, data: tx.data }).args).toEqual([ALICE, CREATOR, '0x1234']);
    expect(() => validateBlockDef({ ...block, abi: 'function buy(address to, address referrer, uint256 rate) payable' })).toThrow(/krwRate/);
  });

  it('whisky and crew approve exactly their price; the crew needs a code', () => {
    const whisky = blockRegistry.get('jebi.whisky.buy')!;
    expect(decodeFunctionData({ abi: EVENT_PASS_ABI, data: buildBlockTx(whisky, ctx()).data }).args).toEqual([CREATOR, '']);
    expect(whisky.approvals).toEqual([{ token: JEBI_DEPLOYMENTS.demoKrw, spender: 'target', amount: parseEther('230000').toString() }]);
    expect(buildBlockApprovals(whisky, ctx())).toHaveLength(1);
    const crew = blockRegistry.get('jebi.crew.check-in')!;
    expect(crew.approvals![0].amount).toBe(parseEther('10000').toString());
    expect(decodeFunctionData({ abi: EVENT_PASS_ABI, data: buildBlockTx(crew, ctx({ code: 'HANGANG7' })).data }).args).toEqual([CREATOR, 'HANGANG7']);
    for (const code of ['', 'short', 'hangang7', 'TOOLONGFORACODE']) expect(() => buildBlockTx(crew, ctx({ code }))).toThrow();
    expect(blockRegistry.get('jebi.meetup.check-in')!.approvals).toBeUndefined();
  });

  it('says in Korean why a wallet cannot run a block', async () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const good = { passed: true, claimed: false, airdropped: 5n, balanceOf: 0n, totalMinted: 3n, codeHash: keccak256(toHex('HANGANG7')), opensAt: now - 60n, closesAt: now + 60n, krw: parseEther('230000') };
    const ask = (id: string, over: Partial<typeof good> & { failing?: Hex } = {}, query = { code: 'HANGANG7' }) => {
      const v = { ...good, ...over };
      return gatePrecheck({ readContract: async ({ address, functionName, args }: { address: string; functionName: keyof typeof good; args: unknown[] }) => {
        if (functionName === 'passed') return v.passed && args[0] !== v.failing;
        return functionName === 'balanceOf' && address === JEBI_DEPLOYMENTS.demoKrw ? v.krw : v[functionName];
      } }, id, ALICE, query);
    };
    for (const id of Object.keys(BLOCK_GATES).filter((i) => i !== 'jebi.ticket.claim')) {
      expect(await ask(id), id).toBeNull();
      expect(await ask(id, { passed: false }), id).toMatch(/분만 참여할 수 있습니다.*KProof/);
    }
    expect(await ask('jebi.crew.check-in', { failing: YONGSAN_GATE.id })).toMatch(/^서울 용산구에 사는 분만/);
    expect(await ask('jebi.dkrw.airdrop', { claimed: true })).toMatch(/이미 받으셨습니다/);
    expect(await ask('jebi.dkrw.airdrop', { airdropped: 1000n })).toMatch(/끝났습니다/);
    expect(await ask('jebi.whisky.buy', { balanceOf: 1n })).toMatch(/이미 받으셨습니다/);
    expect(await ask('jebi.whisky.buy', { totalMinted: BigInt(DEMO_EVENTS.whisky.maxSupply) })).toMatch(/모두 나갔습니다/);
    expect(await ask('jebi.whisky.buy', { krw: parseEther('229999') })).toMatch(/230,000 dKRW가 필요합니다/);
    expect(await ask('jebi.crew.check-in', { closesAt: now })).toMatch(/체크인 시간이 아닙니다/);
    expect(await ask('jebi.meetup.check-in', {}, { code: 'WRONG123' })).toMatch(/코드가 맞지 않습니다/);
  });
});
