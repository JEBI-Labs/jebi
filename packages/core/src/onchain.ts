/**
 * JebiRegistry (contracts/contracts/JebiRegistry.sol) — the on-chain record of JEBI blocks.
 *
 * Each block is pinned on chain by `specHash = keccak256(utf8(canonicalJson(block)))`: the block's
 * definition serialised with sorted keys and no whitespace, `undefined` fields dropped. Anyone can
 * recompute it from the seed (or from the JSON at the entry's `uri`) and compare.
 */
import { createPublicClient, encodeAbiParameters, http, keccak256, parseAbi, stringToBytes, toFunctionSelector, type AbiFunction } from 'viem';
import { giwaSepolia } from './chain';
import type { BlockDef } from './blocks';

export const JEBI_REGISTRY_ABI = parseAbi([
  'struct Block { string slug; address target; bytes4 selector; bool ethSend; uint64 chainId; uint8 status; address registrant; bytes32 specHash; string uri; }',
  'struct Entry { string slug; address target; bytes4 selector; bool ethSend; uint64 chainId; bytes32 specHash; string uri; }',
  'function getBlock(bytes32 blockId) view returns (Block)',
  'function isVerified(bytes32 blockId) view returns (bool)',
  'function isVerifiedCall(address target, bytes4 selector) view returns (bool)',
  'function idOf(string slug) pure returns (bytes32)',
  'function proposalIdOf(string slug, address registrant) pure returns (bytes32)',
  'function blockCount(uint8 status) view returns (uint256)',
  'function verifiedCount() view returns (uint256)',
  'function proposedCount() view returns (uint256)',
  'function blockIds(uint8 status, uint256 offset, uint256 limit) view returns (bytes32[])',
  'function blocksPage(uint8 status, uint256 offset, uint256 limit) view returns (bytes32[] ids, Block[] blocks)',
  'function openProposals(address registrant) view returns (uint256)',
  'function controls(address target, address account) view returns (bool)',
  'function register(Entry e) returns (bytes32)',
  'function registerMany(Entry[] entries)',
  'function propose(string slug, address target, bytes4 selector, uint64 chainId, bytes32 specHash, string uri) returns (bytes32)',
  'function cancel(bytes32 blockId)',
  'function verify(bytes32 blockId)',
  'function reject(bytes32 blockId)',
  'function revoke(bytes32 blockId)',
  'function remove(bytes32 blockId)',
  'function setSpec(bytes32 blockId, bytes32 specHash, string uri)',
  'function owner() view returns (address)',
  'event BlockProposed(bytes32 indexed blockId, string slug, address indexed target, bytes4 selector, address indexed registrant, bytes32 specHash, string uri)',
]);

/** JebiRegistry.Status, by its uint8 value. */
export const REGISTRY_STATUSES = ['none', 'proposed', 'verified', 'revoked'] as const;
export type RegistryStatus = (typeof REGISTRY_STATUSES)[number];

export const ZERO_SELECTOR = '0x00000000' as const;
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;

/** JSON with object keys sorted at every level, no whitespace, `undefined` dropped. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') return JSON.stringify(value.toString());
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** keccak256 of the block definition's canonical JSON. */
export function blockSpecHash(block: unknown): `0x${string}` {
  return keccak256(stringToBytes(canonicalJson(block)));
}

/** keccak256(utf8(slug)) — the CURATED registry key (owner-registered blocks). */
export function registryBlockId(slug: string): `0x${string}` {
  return keccak256(stringToBytes(slug));
}

/** keccak256(abi.encode(slug, registrant)) — the id of a self-registration proposal. */
export function proposalBlockId(slug: string, registrant: `0x${string}`): `0x${string}` {
  return keccak256(encodeAbiParameters([{ type: 'string' }, { type: 'address' }], [slug, registrant]));
}

/** The 4-byte selector of a block's call; 0x00000000 for a plain ETH send. */
export function blockSelector(block: Pick<BlockDef, 'abi'>): `0x${string}` {
  if (!block.abi) return ZERO_SELECTOR;
  const items = parseAbi([block.abi] as readonly string[]) as readonly { type?: string }[];
  const fn = items.find((x) => x.type === 'function') as AbiFunction | undefined;
  return fn ? toFunctionSelector(fn) : ZERO_SELECTOR;
}

export interface RegistryEntry {
  slug: string;
  target: `0x${string}`;
  selector: `0x${string}`;
  /** A plain ETH send to a fixed target (selector 0x00000000). */
  ethSend: boolean;
  chainId: bigint;
  specHash: `0x${string}`;
  uri: string;
}

/**
 * The `register` input for a seed block: fixed target and its selector, or address(0) and
 * 0x00000000 when the creator picks the target (the call cannot be pinned to one contract).
 */
export function registryEntryOf(block: BlockDef, uriBase: string): RegistryEntry {
  const fixed = typeof block.target === 'string';
  return {
    slug: block.id,
    target: fixed ? (block.target as `0x${string}`) : ZERO_ADDRESS,
    selector: fixed ? blockSelector(block) : ZERO_SELECTOR,
    ethSend: fixed && !block.abi,
    chainId: BigInt(block.chainId),
    specHash: blockSpecHash(block),
    uri: `${uriBase.replace(/\/$/, '')}/api/registry/${block.id}`,
  };
}

/**
 * What the card server and /api/registry report about a block's on-chain record. `unverifiable`:
 * the registry could not be read (and no fresh copy was cached), so the trust mark fails closed.
 */
export interface OnchainBlockInfo {
  registered: boolean;
  status: RegistryStatus | 'unverifiable';
  registrant: `0x${string}` | null;
  specHashMatches: boolean;
}

/** A raw on-chain registry record (JebiRegistry.getBlock), with its id when read from a page. */
export interface RegistryRecord {
  slug: string; target: `0x${string}`; selector: `0x${string}`; ethSend?: boolean; chainId: bigint; status: number;
  registrant: `0x${string}`; specHash: `0x${string}`; uri: string;
  id?: `0x${string}`;
}

/** Status value of the sentinel record a reader returns when the registry was unreadable. */
export const UNVERIFIABLE_STATUS = 255;

/**
 * Records keyed by slug that stand for "the registry could not be read": every lookup returns a
 * sentinel record, so `onchainInfo` reports `unverifiable` and no block counts as verified.
 */
export class UnverifiableRegistryRecords extends Map<string, RegistryRecord> {
  readonly unverifiable = true;
  override get(slug: string): RegistryRecord {
    return {
      slug, target: ZERO_ADDRESS, selector: ZERO_SELECTOR, chainId: 0n, status: UNVERIFIABLE_STATUS,
      registrant: ZERO_ADDRESS, specHash: `0x${'0'.repeat(64)}`, uri: '',
    };
  }
}

/** The subset of a viem PublicClient the registry readers need. */
export interface RegistryReadClient {
  readContract(args: { address: `0x${string}`; abi: typeof JEBI_REGISTRY_ABI; functionName: string; args?: readonly unknown[] }): Promise<unknown>;
}

/** A GIWA Sepolia client for scripts (the web server passes its own). */
export function registryClient(rpcUrl = 'https://sepolia-rpc.giwa.io/'): RegistryReadClient {
  return createPublicClient({ chain: giwaSepolia, transport: http(rpcUrl) }) as unknown as RegistryReadClient;
}

/** Reads one CURATED block's record by slug (status 0 when absent). */
export async function readRegistryBlock(client: RegistryReadClient, address: `0x${string}`, slug: string): Promise<RegistryRecord> {
  const id = registryBlockId(slug);
  return { ...((await client.readContract({ address, abi: JEBI_REGISTRY_ABI, functionName: 'getBlock', args: [id] })) as RegistryRecord), id };
}

/** JebiRegistry.MAX_PAGE. */
export const REGISTRY_PAGE = 100;

/**
 * Reads up to `max` records with `status` (1 proposed, 2 verified, 3 revoked), one page
 * (REGISTRY_PAGE) per call, in the registry's per-status order.
 */
export async function readRegistryBlocksByStatus(
  client: RegistryReadClient, address: `0x${string}`, status: 1 | 2 | 3, max = 1000,
): Promise<RegistryRecord[]> {
  const count = Number(await client.readContract({ address, abi: JEBI_REGISTRY_ABI, functionName: 'blockCount', args: [status] }));
  const out: RegistryRecord[] = [];
  for (let offset = 0; offset < Math.min(count, max); offset += REGISTRY_PAGE) {
    const [ids, blocks] = (await client.readContract({
      address, abi: JEBI_REGISTRY_ABI, functionName: 'blocksPage', args: [status, BigInt(offset), BigInt(REGISTRY_PAGE)],
    })) as [readonly `0x${string}`[], readonly RegistryRecord[]];
    blocks.forEach((b, i) => out.push({ ...b, id: ids[i] }));
  }
  return out.slice(0, max);
}

/**
 * The records that decide trust marks: Verified and Revoked blocks under their CURATED id
 * (keccak256(slug)). Proposals never count, even if verified under their own id: they are listed
 * separately (readRegistryBlocksByStatus(…, 1)). Both lists are owner-created, so bounded.
 */
export async function readCuratedRegistryBlocks(client: RegistryReadClient, address: `0x${string}`): Promise<RegistryRecord[]> {
  const [verified, revoked] = await Promise.all([
    readRegistryBlocksByStatus(client, address, 2), readRegistryBlocksByStatus(client, address, 3),
  ]);
  return [...verified, ...revoked].filter((r) => r.id === registryBlockId(r.slug));
}

/**
 * Every record (Verified, Revoked, then at most `maxProposed` Proposed ones), paginated. For
 * listings such as the registry page; trust decisions use readCuratedRegistryBlocks.
 */
export async function readAllRegistryBlocks(client: RegistryReadClient, address: `0x${string}`, maxProposed = 200): Promise<RegistryRecord[]> {
  const [verified, revoked, proposed] = await Promise.all([
    readRegistryBlocksByStatus(client, address, 2), readRegistryBlocksByStatus(client, address, 3),
    readRegistryBlocksByStatus(client, address, 1, maxProposed),
  ]);
  return [...verified, ...revoked, ...proposed];
}

/** The on-chain facts about a seed block, given its record (or none). */
export function onchainInfo(block: BlockDef, record: RegistryRecord | undefined): OnchainBlockInfo {
  if (record?.status === UNVERIFIABLE_STATUS) return { registered: false, status: 'unverifiable', registrant: null, specHashMatches: false };
  const status = record ? REGISTRY_STATUSES[record.status] ?? 'none' : 'none';
  if (!record || status === 'none') return { registered: false, status: 'none', registrant: null, specHashMatches: false };
  return {
    registered: true, status, registrant: record.registrant,
    specHashMatches: record.specHash.toLowerCase() === blockSpecHash(block).toLowerCase(),
  };
}
