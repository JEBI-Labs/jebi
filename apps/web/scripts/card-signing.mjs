/**
 * Card publishing signatures for plain-Node scripts (no TypeScript loader): the same content hash
 * and EIP-712 PublishCard typed data as @jebi/core card-proof.ts. test/regression/scripts.test.ts
 * pins both against @jebi/core, so they cannot drift.
 */
import { getAddress, keccak256, stringToBytes } from 'viem';

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') return JSON.stringify(value.toString());
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function cardContentHash(c) {
  return keccak256(stringToBytes(canonicalJson({
    template: c.template, creator: c.creator.toLowerCase(), title: c.title, description: c.description,
    icon: c.icon ?? null, params: c.params ?? null, issuedAt: c.issuedAt,
  })));
}

export function cardPublishTypedData(c) {
  return {
    domain: { name: 'JEBI cards', version: '1', chainId: 91342 },
    types: {
      PublishCard: [
        { name: 'notice', type: 'string' }, { name: 'title', type: 'string' }, { name: 'creator', type: 'address' },
        { name: 'contentHash', type: 'bytes32' }, { name: 'issuedAt', type: 'uint256' },
      ],
    },
    primaryType: 'PublishCard',
    message: { notice: 'Sign to publish. No gas.', title: c.title, creator: getAddress(c.creator), contentHash: cardContentHash(c), issuedAt: BigInt(c.issuedAt) },
  };
}

/** The POST /api/blinks body for `card`, signed by `account` (a viem LocalAccount). */
export async function signedBody(card, account, issuedAt = Math.floor(Date.now() / 1000)) {
  const content = { ...card, creator: account.address, issuedAt };
  return { ...content, signature: await account.signTypedData(cardPublishTypedData(content)) };
}
