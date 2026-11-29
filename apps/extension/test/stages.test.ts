import { describe, expect, it } from 'vitest';
import type { StageSummary, TxPayload } from '@jebi/core';
import {
  arrivingFrom, claimStage, fillHref, isChainMismatch, isInsufficientFunds, parseRecipient, plannedSends, searchOf,
  stageChainOf, stageSummaryText, totalValue, upcomingCrossChain, allBlocksVerified,
} from '../utils/stages';

const tx = (value: string, chainId = 91342): TxPayload => ({ to: '0x0000000000000000000000000000000000000001', data: '0x', value, chainId });
const stage = (i: number, chainId: number, over: Partial<StageSummary> = {}): StageSummary => ({
  index: i, total: 3, blockId: `b${i}`, blockName: `Block ${i}`, projectName: 'GIWA', projectVerified: true, chainId, label: `Step ${i}`, routed: false, ...over,
});
const bridgeWrapBuy = [stage(0, 11155111), stage(1, 91342), stage(2, 91342)];

describe('stage sequencing', () => {
  it('defaults a stage to GIWA Sepolia', () => {
    expect(stageChainOf({})).toBe(91342);
    expect(stageChainOf({ chainId: 11155111 })).toBe(11155111);
  });
  it('sends approvals in order before the call, each on its chain', () => {
    const plan = plannedSends({ approvals: [tx('0'), tx('0')], transaction: tx('5') }, 91342);
    expect(plan.map((p) => p.kind)).toEqual(['approval', 'approval', 'call']);
    expect(plan.every((p) => p.chainId === 91342)).toBe(true);
    expect(plannedSends({ transaction: tx('1', 11155111) }, 91342)).toEqual([{ kind: 'call', tx: tx('1', 11155111), chainId: 11155111 }]);
  });
  it('sums value across approvals and the call', () => {
    expect(totalValue([tx('0'), tx('1000000000000000000'), tx('25')])).toBe(1000000000000000025n);
  });
  it('flags the stage after a cross-chain one', () => {
    expect(upcomingCrossChain({ stages: bridgeWrapBuy, stage: 0 })).toEqual({ from: 11155111, to: 91342 });
    expect(upcomingCrossChain({ stages: bridgeWrapBuy, stage: 1 })).toBeNull();
    expect(upcomingCrossChain({ stages: bridgeWrapBuy, stage: 2 })).toBeNull();
    expect(upcomingCrossChain({})).toBeNull();
  });
  it('remembers where funds are arriving from when the chain changes', () => {
    expect(arrivingFrom({ chainId: 11155111 }, { chainId: 91342 })).toBe(11155111);
    expect(arrivingFrom({ chainId: 91342 }, { chainId: 91342 })).toBeNull();
    expect(arrivingFrom({}, {})).toBeNull();
  });
  it('names the stage in a points claim only for multi-stage cards', () => {
    expect(claimStage({ stages: [stage(0, 91342)], stage: 0 })).toBeUndefined();
    expect(claimStage({})).toBeUndefined();
    expect(claimStage({ stages: bridgeWrapBuy, stage: 2 })).toBe(2);
    expect(claimStage({ stages: bridgeWrapBuy })).toBe(0);
  });
  it('summarises stages for a card row', () => {
    expect(stageSummaryText(bridgeWrapBuy)).toBe('3 stages · Step 0 → Step 1 → Step 2');
    expect(stageSummaryText([stage(0, 91342, { label: 'Mint', projectName: 'JEBI' })])).toBe('Mint · JEBI');
    expect(allBlocksVerified(bridgeWrapBuy)).toBe(true);
    expect(allBlocksVerified([stage(0, 1, { projectVerified: false })])).toBe(false);
    expect(allBlocksVerified([])).toBe(false);
  });
  it('fills hrefs and keeps only the query for the worker', () => {
    const href = fillHref('https://www.jebi.app/api/calls/ab12cd34?stage=1&amount={amount}', { amount: '0.01 ' });
    expect(href).toBe('https://www.jebi.app/api/calls/ab12cd34?stage=1&amount=0.01%20');
    expect(searchOf(href)).toBe('?stage=1&amount=0.01%20');
    expect(searchOf('/api/calls/ab12cd34?stage=2')).toBe('?stage=2');
    expect(searchOf('/api/calls/ab12cd34')).toBe('');
  });
});

describe('error classification', () => {
  it('recognises insufficient funds and chain mismatches through causes', () => {
    expect(isInsufficientFunds(new Error('insufficient funds for gas * price + value'))).toBe(true);
    expect(isInsufficientFunds({ message: 'x', cause: { shortMessage: 'exceeds the balance of the account' } })).toBe(true);
    expect(isChainMismatch(new Error('Unrecognized chain ID "0x164ce"'))).toBe(true);
    expect(isInsufficientFunds(new Error('nonce too low'))).toBe(false);
  });
});

describe('parseRecipient', () => {
  it('accepts addresses, .jebi names and handles', () => {
    expect(parseRecipient(' 0x5Cd191D81F460D08247CD96722148C0D29D1BC91 ')).toEqual({ kind: 'address', address: '0x5Cd191D81F460D08247CD96722148C0D29D1BC91' });
    expect(parseRecipient('Sunny.jebi')).toEqual({ kind: 'name', name: 'sunny', display: 'sunny.jebi' });
    expect(parseRecipient('sunny')).toEqual({ kind: 'name', name: 'sunny', display: 'sunny.jebi' });
    expect(parseRecipient('@Sunny_Dev')).toEqual({ kind: 'name', name: 'sunny-dev', display: '@Sunny_Dev' });
  });
  it('rejects what cannot be a recipient', () => {
    expect(parseRecipient('').kind).toBe('invalid');
    expect(parseRecipient('0x1234').kind).toBe('invalid');
    expect(parseRecipient('@ab').kind).toBe('invalid');
    expect(parseRecipient('@_lead').kind).toBe('invalid');
    expect(parseRecipient('no spaces.jebi').kind).toBe('invalid');
  });
});
