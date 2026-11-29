/** Shared fixtures for the regression suites (converted from the web audit PoCs). */
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, parseAbi, type Hex } from 'viem';
import {
  JEBI_NFT_ADDRESS, JEBI_ROUTER_ABI, SIMPLE_7702_ACCOUNT, SIMPLE_ACCOUNT_ABI, delegationDesignator, numberToHexSafe,
  type RpcUserOperation,
} from './core-extras';
import { DEFAULT_PAYMASTER_LIMITS, type PaymasterLimits } from '../../src/lib/config';
import { deriveSponsoredCall } from '../../src/lib/sponsor';
import type { UserOpPolicyDeps } from '../../src/lib/userop';
import type { BlinkRow } from '../../src/lib/call-logic';

export const NOW = 1_800_000_000n;
export const BASE_FEE = 323n; // GIWA Sepolia, 2026-11-29 (gas price ≈ 0.001 gwei = basefee + 1e6 tip)
export const DELEGATED = delegationDesignator(SIMPLE_7702_ACCOUNT);
export const postOpts = { baseUrl: 'https://j.test', stampSchemaUid: `0x${'1'.repeat(64)}` as const, demoAttestations: {} };

export const mintCard: BlinkRow = {
  shortId: 'mint0001', creator: '0x1111111111111111111111111111111111111111', title: 'T', description: 'D', icon: 'https://j.test/card-icon.png',
  template: 'chain', params: JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }] }),
};
export const tipCard: BlinkRow = { ...mintCard, shortId: 'tip00001', params: JSON.stringify({ stages: [{ blockId: 'jebi.eth.transfer', params: { recipient: '0x2222222222222222222222222222222222222222' } }] }) };

const NFT = parseAbi(['function mint(address to) returns (uint256)']);
export const mintData = (to: Hex) => encodeFunctionData({ abi: NFT, functionName: 'mint', args: [to] });
export const exec = (target: Hex, value: bigint, data: Hex) => encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: 'execute', args: [target, value, data] });
export const hex = numberToHexSafe;

/** A correctly sized, correctly priced operation for `sender` minting to itself. */
export function goodOp(sender: Hex, over: Partial<RpcUserOperation> = {}): RpcUserOperation {
  return {
    sender, nonce: '0x0', callData: exec(JEBI_NFT_ADDRESS, 0n, mintData(sender)),
    callGasLimit: hex(160_000n), verificationGasLimit: hex(120_000n), preVerificationGas: hex(80_000n),
    maxFeePerGas: hex(2_000_000n), maxPriorityFeePerGas: hex(1_000_000n),
    paymasterVerificationGasLimit: hex(100_000n), paymasterPostOpGasLimit: '0x0', signature: '0x', ...over,
  };
}

export const CONTEXT = { card: mintCard.shortId, stage: 0 };

export function policyDeps(code: Record<string, Hex | undefined>, over: Partial<UserOpPolicyDeps> = {}, limits: Partial<PaymasterLimits> = {}): UserOpPolicyDeps {
  const cards = new Map([mintCard, tipCard].map((c) => [c.shortId, c]));
  return {
    limits: { ...DEFAULT_PAYMASTER_LIMITS, requireDojang: false, ...limits },
    now: () => NOW,
    baseFee: async () => BASE_FEE,
    getCode: async (a) => code[a.toLowerCase()],
    dojang: async () => ({ verified: true, source: 'giwa' }),
    loadCard: async (id) => cards.get(id) ?? null,
    derive: (blink, stage, account) => deriveSponsoredCall(blink, stage, account, {}, { postOpts, now: () => NOW }),
    ...over,
  };
}

/** A JebiRouter event log as the router emits it (topics + ABI-encoded data). */
export function routerLog(address: string, eventName: 'CallRouted' | 'Paid' | 'TokenCallRouted', args: Record<string, unknown>) {
  const ev = JEBI_ROUTER_ABI.find((x) => x.type === 'event' && x.name === eventName)! as { inputs: readonly { name: string; type: string; indexed?: boolean }[] };
  const topics = encodeEventTopics({ abi: JEBI_ROUTER_ABI, eventName, args } as never) as string[];
  const plain = ev.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(plain as never, plain.map((i) => args[i.name]) as never);
  return { address, topics, data };
}
