/**
 * REGRESSION — the three Giwater Earn vaults (earnUSD, sentUSD, yzSyrup). They are one ERC-4626
 * vault shape on the same USDC, so a card over each must be built, routed and credited exactly like
 * the earnUSD one: routeToken through JebiRouter (USDC in, TokenCallRouted evidence) or a direct
 * `deposit(assets, receiver)` re-derived for the executor. A run on one vault never counts for a
 * card over another.
 */
import { describe, it, expect } from 'vitest';
import { decodeFunctionData, encodeFunctionData, parseAbi, type Hex } from 'viem';
import { PARTNER_ADDRESSES, cardIdOf } from '@jebi/core';
import { verifyExecution, verifyBatchExecution, PointsError, type ReceiptClient } from '../../src/lib/points';
import { toPostResponse, stageTargets } from '../../src/lib/call-logic';
import { routerLog } from './fixtures';

const CREATOR = '0x1111111111111111111111111111111111111111';
const USER = '0x2222222222222222222222222222222222222222' as const;
const OTHER = '0x5555555555555555555555555555555555555555' as const;
const ROUTER = { address: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, feeBps: 100 };
const TX = `0x${'ab'.repeat(32)}`;
const CREATED = new Date('2026-12-01T00:00:00Z');
const AFTER = BigInt(Math.floor(CREATED.getTime() / 1000) + 3600);
const DEPOSIT = parseAbi(['function deposit(uint256 assets, address receiver) returns (uint256 shares)']);
const APPROVE = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);
const SELECTOR = '0x6e553f65';
const USDC = PARTNER_ADDRESSES.giwaterMockUsdc;
const postOpts = (over: Record<string, unknown> = {}) => ({ baseUrl: 'https://j.test', stampSchemaUid: `0x${'1'.repeat(64)}` as const, demoAttestations: {}, now: 1000n, ...over });

const VAULTS = [
  { blockId: 'giwater.earn.deposit', vault: PARTNER_ADDRESSES.giwaterEarnUsd, shortId: 'earn0001' },
  { blockId: 'giwater.sentusd.deposit', vault: PARTNER_ADDRESSES.giwaterSentUsd, shortId: 'sent0001' },
  { blockId: 'giwater.yzsyrup.deposit', vault: PARTNER_ADDRESSES.giwaterYzSyrup, shortId: 'yzsy0001' },
] as const;

const card = (blockId: string, shortId: string) => ({
  shortId, template: 'chain', creator: CREATOR, title: 't', description: 'd', icon: 'https://j.test/card-icon.png',
  params: JSON.stringify({ stages: [{ blockId, params: {} }] }), createdAt: CREATED,
});
type Log = { address: string; topics: string[]; data: string };
const client = (r: { from: string; to: string | null; input?: Hex; value?: bigint; logs?: Log[] }): ReceiptClient => ({
  getTransactionReceipt: async () => ({ status: 'success', from: r.from, to: r.to, blockHash: `0x${'b1'.repeat(32)}`, logs: r.logs ?? [] }),
  getTransaction: async () => ({ input: r.input ?? '0x', to: r.to, from: r.from, value: r.value ?? 0n }),
  getBlock: async () => ({ timestamp: AFTER }),
});
const tokenEv = (shortId: string, target: string, over: Record<string, unknown> = {}) => routerLog(ROUTER.address, 'TokenCallRouted', {
  sender: USER, target, creator: CREATOR, cardId: cardIdOf(shortId), selector: SELECTOR, tokenIn: USDC,
  spent: 9_900_990n, fee: 99_010n, creatorCut: 69_307n, ethSpent: 0n, ethFee: 0n, ...over,
}) as Log;
const deposit = (assets: bigint, receiver: Hex) => encodeFunctionData({ abi: DEPOSIT, functionName: 'deposit', args: [assets, receiver] });

describe('REGRESSION Giwater Earn vaults: build, route and points like earnUSD', () => {
  for (const { blockId, vault, shortId } of VAULTS) {
    const blink = card(blockId, shortId);

    it(`${blockId}: POST builds deposit on the vault directly, or routeToken in USDC through the router`, () => {
      const off = toPostResponse(blink, { amount: '10' }, USER, postOpts());
      expect(off.transaction.to).toBe(vault);
      expect(decodeFunctionData({ abi: DEPOSIT, data: off.transaction.data as Hex }).args).toEqual([10_000_000n, USER]);
      expect(off.approvals![0].to).toBe(USDC);
      expect(decodeFunctionData({ abi: APPROVE, data: off.approvals![0].data as Hex }).args).toEqual([vault, 10_000_000n]);
      const on = toPostResponse(blink, { amount: '10' }, USER, postOpts({ router: ROUTER }));
      expect(on.transaction.to).toBe(ROUTER.address);
      expect(decodeFunctionData({ abi: APPROVE, data: on.approvals![0].data as Hex }).args).toEqual([ROUTER.address, 10_000_000n]);
      expect(on.commission).toMatchObject({ symbol: 'USDC', decimals: 6, amount: '9900990', fee: '99010', total: '10000000', inclusive: true });
      expect(stageTargets(blink, { router: ROUTER })).toEqual([
        { index: 0, chainId: 91342, target: vault.toLowerCase(), routed: true, router: ROUTER.address.toLowerCase() },
      ]);
    });

    it(`${blockId}: a routed run is credited only for the router's TokenCallRouted naming this card, this vault, deposit and USDC`, async () => {
      const run = (logs: Log[]) => verifyExecution({ blink, txHash: TX, router: ROUTER, clientFor: () => client({ from: USER, to: ROUTER.address, logs }) });
      await expect(run([tokenEv(shortId, vault)])).resolves.toMatchObject({ routed: true, executor: USER.toLowerCase(), stage: 0, free: false });
      await expect(run([tokenEv('other001', vault)])).rejects.toThrow(/no JebiRouter event/);
      await expect(run([tokenEv(shortId, vault, { selector: '0xba087652' /* redeem */ })])).rejects.toThrow(/no JebiRouter event/);
      await expect(run([tokenEv(shortId, vault, { tokenIn: PARTNER_ADDRESSES.weth })])).rejects.toThrow(/no JebiRouter event/);
      await expect(run([tokenEv(shortId, vault, { spent: 0n })])).rejects.toThrow(/no JebiRouter event/);
      // The same deposit on another Giwater vault does not count for this card.
      for (const o of VAULTS.filter((x) => x.vault !== vault)) {
        await expect(run([tokenEv(shortId, o.vault)])).rejects.toThrow(/no JebiRouter event/);
      }
      // Batched: the same event evidences the stage.
      const batch = await verifyBatchExecution({ blink, txHash: TX, stages: [0], router: ROUTER, clientFor: () => client({ from: USER, to: USER, logs: [tokenEv(shortId, vault)] }) });
      expect(batch.stages).toEqual([{ stage: 0, credited: true }]);
    });

    it(`${blockId}: a direct run is credited only for deposit(assets > 0, executor) sent to this vault`, async () => {
      for (const router of [undefined, ROUTER]) {
        const run = (to: string, input: Hex) => verifyExecution({ blink, txHash: TX, router, clientFor: () => client({ from: USER, to, input }) });
        await expect(run(vault, deposit(5_000_000n, USER))).resolves.toMatchObject({ routed: false, executor: USER.toLowerCase(), free: false });
        await expect(run(vault, deposit(5_000_000n, OTHER))).rejects.toThrow(/does not match the card/);
        await expect(run(vault, deposit(0n, USER))).rejects.toThrow(/must be positive/);
        await expect(run(vault, '0x12345678')).rejects.toThrow(/function called/);
        for (const o of VAULTS.filter((x) => x.vault !== vault)) {
          // Refused as a target mismatch (no stage of this card targets that vault), not for any other reason.
          const err = await run(o.vault, deposit(5_000_000n, USER)).then(() => null, (e: unknown) => e);
          expect(err).toBeInstanceOf(PointsError);
          expect(err).toMatchObject({ message: 'transaction does not match this card', status: 400 });
        }
      }
    });
  }
});
