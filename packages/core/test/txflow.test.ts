import { describe, it, expect } from 'vitest';
import { encodeErrorResult, encodeFunctionData, parseAbi } from 'viem';
import {
  approvalsStillNeeded, classifyEstimateError, decodeApproval, estimateCallGas, readAllowance, revertReason,
  runStepSends, sendFailureMessage, waitForAllowance, type RpcRead,
} from '../src/txflow';
import type { TxPayload } from '../src/types';

const ERC20 = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);
const TOKEN = '0x4200000000000000000000000000000000000006' as const;
const ROUTER = '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const;
const ME = '0x1111111111111111111111111111111111111111' as const;
const approve = (amount: bigint): TxPayload => ({
  to: TOKEN, data: encodeFunctionData({ abi: ERC20, functionName: 'approve', args: [ROUTER, amount] }), value: '0', chainId: 91342,
});
const word = (v: bigint) => `0x${v.toString(16).padStart(64, '0')}`;
const noSleep = async () => {};

/** An RPC whose allowance answers come from a list (the last one repeats). */
function allowanceRpc(answers: Array<bigint | Error>): { read: RpcRead; calls: number } {
  const state = { calls: 0 };
  const read: RpcRead = async (method) => {
    expect(method).toBe('eth_call');
    const a = answers[Math.min(state.calls++, answers.length - 1)];
    if (a instanceof Error) throw a;
    return word(a);
  };
  return Object.assign(state, { read });
}

describe('approvals', () => {
  it('decodes an approve payload', () => {
    expect(decodeApproval(approve(5n))).toEqual({ token: TOKEN, spender: ROUTER, amount: 5n });
    expect(decodeApproval({ to: TOKEN, data: '0x' })).toBeNull();
  });

  it('skips an approve the existing allowance covers (a retry no longer approves twice)', async () => {
    expect(await approvalsStillNeeded(allowanceRpc([10n]).read, ME, [approve(10n)])).toEqual([]);
    expect(await approvalsStillNeeded(allowanceRpc([9n]).read, ME, [approve(10n)])).toHaveLength(1);
    // Unreadable allowance: keep the approve.
    expect(await approvalsStillNeeded(allowanceRpc([new Error('Failed to fetch')]).read, ME, [approve(10n)])).toHaveLength(1);
  });

  it('readAllowance reads the first word', async () => {
    expect(await readAllowance(allowanceRpc([42n]).read, TOKEN, ME, ROUTER)).toBe(42n);
  });

  it('waits until the allowance is visible through the RPC', async () => {
    const rpc = allowanceRpc([0n, 0n, 10n]);
    expect(await waitForAllowance(rpc.read, ME, approve(10n), { sleep: noSleep })).toBe(true);
    expect(rpc.calls).toBe(3);
  });

  it('gives up after the timeout', async () => {
    let t = 0;
    const out = await waitForAllowance(allowanceRpc([0n]).read, ME, approve(10n), { timeoutMs: 3000, intervalMs: 1000, sleep: async (ms) => { t += ms; }, now: () => t });
    expect(out).toBe(false);
  });
});

describe('estimateCallGas', () => {
  const tx = { to: ROUTER, data: '0x12345678' as const, value: '1000' };

  it('adds a 25% margin and sends the value', async () => {
    let seen: unknown;
    const read: RpcRead = async (_m, params) => { seen = params[0]; return '0x5a0bf'; }; // 368831
    const out = await estimateCallGas(read, ME, tx);
    expect(out).toEqual({ kind: 'ok', estimate: 368_831n, gas: 461_039n });
    expect(seen).toEqual({ from: ME, to: ROUTER, data: '0x12345678', value: '0x3e8' });
  });

  it('a revert is reported readably (and retried first)', async () => {
    let n = 0;
    const data = encodeErrorResult({ abi: parseAbi(['error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)']), errorName: 'ERC20InsufficientAllowance', args: [ROUTER, 0n, 10n] });
    const read: RpcRead = async () => { n++; throw new Error(`execution reverted ${data}`); };
    const out = await estimateCallGas(read, ME, tx, { retries: 2, sleep: noSleep });
    expect(n).toBe(3);
    expect(out.kind).toBe('revert');
    expect(out.kind === 'revert' && out.message).toContain('the token approval does not cover this amount yet');
    expect(out.kind === 'revert' && out.message).toContain('Nothing was sent');
  });

  it('a revert that later succeeds (lagging node) gives the estimate', async () => {
    let n = 0;
    const read: RpcRead = async () => { if (n++ === 0) throw new Error('execution reverted'); return '0x5208'; };
    expect((await estimateCallGas(read, ME, tx, { retries: 1, sleep: noSleep })).kind).toBe('ok');
  });

  it('a transport failure means "send without gas"', async () => {
    const read: RpcRead = async () => { throw new Error('RPC request failed (503)'); };
    expect((await estimateCallGas(read, ME, tx)).kind).toBe('unavailable');
  });

  it('insufficient funds is its own answer', async () => {
    expect(classifyEstimateError(new Error('insufficient funds for gas * price + value')).kind).toBe('funds');
  });
});

describe('readable errors', () => {
  it('decodes Error(string), router errors, and plain messages', () => {
    const err = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: ['too late'] });
    expect(revertReason(`execution reverted ${err}`)).toBe('the contract said: too late');
    const fee = encodeErrorResult({ abi: parseAbi(['error FeeAboveMax(uint16 feeBps, uint16 maxFeeBps)']), errorName: 'FeeAboveMax', args: [200, 100] });
    expect(revertReason(fee)).toMatch(/commission changed/);
    expect(revertReason('execution reverted: STF')).toBe('the contract said: STF');
    expect(revertReason('execution reverted')).toBe('the contract rejected it');
    // An address in the message is not mistaken for revert data.
    expect(revertReason(`execution reverted from ${ME}`)).toBe('the contract rejected it');
  });

  it('"gas limit too high" maps to a helpful message', () => {
    const e = Object.assign(new Error('RPC 0x164ce Custom eth_sendRawTransaction: gas limit too high'), { code: -32603 });
    expect(sendFailureMessage(e)).toMatch(/gas limit the network refused/);
    expect(sendFailureMessage({ message: 'Internal error', cause: { message: 'gas limit too high' } })).not.toBeNull();
    expect(sendFailureMessage(new Error('nonce too low'))).toBeNull();
  });
});

describe('runStepSends', () => {
  const call: TxPayload = { to: ROUTER, data: '0x12345678', value: '0', chainId: 91342 };
  function io(opts: { allowance: bigint[]; estimate: () => Promise<string> }) {
    const sent: Array<{ kind: string; gas?: bigint }> = [];
    let n = 0;
    const read: RpcRead = async (method) => {
      if (method === 'eth_call') return word(opts.allowance[Math.min(n++, opts.allowance.length - 1)]);
      return opts.estimate();
    };
    return {
      sent,
      io: {
        account: ME, readFor: () => read, sleep: noSleep,
        send: async (_tx: TxPayload, kind: 'approval' | 'call', gas?: bigint) => { sent.push({ kind, gas }); return `0x${sent.length}`; },
        wait: async () => 'success' as const,
      },
    };
  }

  it('approve, wait for the allowance, then the call with our gas', async () => {
    const t = io({ allowance: [0n, 0n, 0n, 10n], estimate: async () => '0x5a0bf' });
    const out = await runStepSends(t.io, [approve(10n)], call, 91342);
    expect(out).toEqual({ kind: 'done', hash: '0x2' });
    expect(t.sent).toEqual([{ kind: 'approval', gas: undefined }, { kind: 'call', gas: 461_039n }]);
  });

  it('a retry with the allowance already in place sends only the call', async () => {
    const t = io({ allowance: [10n], estimate: async () => '0x5208' });
    await runStepSends(t.io, [approve(10n)], call, 91342);
    expect(t.sent.map((s) => s.kind)).toEqual(['call']);
  });

  it('a call our estimate says reverts is not handed to the wallet', async () => {
    const t = io({ allowance: [10n], estimate: async () => { throw new Error('execution reverted'); } });
    const out = await runStepSends(t.io, [approve(10n)], call, 91342);
    expect(out.kind).toBe('would-revert');
    expect(t.sent).toEqual([]);
  });

  it('no estimate (network): the call goes without gas, as before', async () => {
    const t = io({ allowance: [10n], estimate: async () => { throw new Error('RPC request failed (429)'); } });
    await runStepSends(t.io, [], call, 91342);
    expect(t.sent).toEqual([{ kind: 'call', gas: undefined }]);
  });
});
