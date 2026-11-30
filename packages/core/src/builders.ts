import { encodeFunctionData, parseAbi, parseEther, isAddress, encodeAbiParameters } from 'viem';
import type { TxPayload } from './types';
import { ADDRESSES, CHAIN_ID } from './chain';
import { textRuleServerError } from './text-rule';

const ERC20_ABI = parseAbi(['function transfer(address to, uint256 amount) returns (bool)']);
const NFT_ABI = parseAbi(['function mint(address to) returns (uint256)']);
const NAMES_ABI = parseAbi(['function claim(string name)']);
// Kept in lockstep with JebiNames._isValidName so the card rejects bad names
// before the wallet ever prompts.
export const JEBI_NAME_PATTERN = '[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])';
/** The .jebi name input: what the card shows and checks, and what the server's message names. */
export const JEBI_NAME_RULE = { label: 'Your name (a-z, 0-9, -)', pattern: JEBI_NAME_PATTERN, minLength: 3, maxLength: 32 } as const;
const NAME_RE = new RegExp(`^(?:${JEBI_NAME_PATTERN})$`);
const EAS_ABI = parseAbi([
  'struct AttestationRequestData { address recipient; uint64 expirationTime; bool revocable; bytes32 refUID; bytes data; uint256 value; }',
  'struct AttestationRequest { bytes32 schema; AttestationRequestData data; }',
  'function attest(AttestationRequest request) payable returns (bytes32)',
]);

function assertAddress(v: string, name: string): asserts v is `0x${string}` {
  if (!isAddress(v)) throw new Error(`invalid ${name} address: ${v}`);
}

export function buildTransferTx(args: {
  recipient: string; token: string | null; amountEth: string;
}): TxPayload {
  assertAddress(args.recipient, 'recipient');
  if (!/^\d+(\.\d+)?$/.test(args.amountEth)) throw new Error(`invalid amount: ${args.amountEth}`);
  const wei = parseEther(args.amountEth);
  if (wei <= 0n) throw new Error('amount must be positive');
  if (args.token === null) {
    return { to: args.recipient, data: '0x', value: wei.toString(), chainId: CHAIN_ID };
  }
  assertAddress(args.token, 'token');
  return {
    to: args.token,
    data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [args.recipient, wei] }),
    value: '0',
    chainId: CHAIN_ID,
  };
}

export function buildMintTx(args: { nftContract: string; account: string }): TxPayload {
  assertAddress(args.nftContract, 'nftContract');
  assertAddress(args.account, 'account');
  return {
    to: args.nftContract,
    data: encodeFunctionData({ abi: NFT_ABI, functionName: 'mint', args: [args.account] }),
    value: '0',
    chainId: CHAIN_ID,
  };
}

// JebiNames.claim(name): the claimant is msg.sender, and the contract itself asks GIWA's
// DojangScroll whether msg.sender is verified, so the transaction carries only the name.
export function buildRegisterNameTx(args: { registrar: string; name: string }): TxPayload {
  assertAddress(args.registrar, 'registrar');
  if (!NAME_RE.test(args.name)) {
    throw new Error(textRuleServerError(JEBI_NAME_RULE, args.name) ?? 'Your name: enter a name.');
  }
  return {
    to: args.registrar,
    data: encodeFunctionData({ abi: NAMES_ABI, functionName: 'claim', args: [args.name] }),
    value: '0',
    chainId: CHAIN_ID,
  };
}

export function buildStampTx(args: {
  schemaUid: `0x${string}`; eventId: string; account: string; stampedAt: bigint;
}): TxPayload {
  assertAddress(args.account, 'account');
  if (args.eventId.length === 0 || args.eventId.length > 256) {
    throw new Error('invalid eventId: must be non-empty and <= 256 chars');
  }
  const data = encodeAbiParameters(
    [{ type: 'string' }, { type: 'uint64' }],
    [args.eventId, args.stampedAt],
  );
  return {
    to: ADDRESSES.eas,
    data: encodeFunctionData({
      abi: EAS_ABI,
      functionName: 'attest',
      args: [{
        schema: args.schemaUid,
        // zero refUID: standalone attestation, no parent
        data: { recipient: args.account, expirationTime: 0n, revocable: false, refUID: `0x${'0'.repeat(64)}`, data, value: 0n },
      }],
    }),
    value: '0',
    chainId: CHAIN_ID,
  };
}
