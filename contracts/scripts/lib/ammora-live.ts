/**
 * The Ammora curves the site offers from its live catalog (GET /api/ammora/curves), checked on
 * chain before the router is opened for them: each must have been made by the Ammora factory (its
 * LaunchCreated log at the block the site names), be an EIP-1167 clone of Ammora's curve
 * implementation, be quoted in WETH and be trading. Read-only: the caller sends the setCalls.
 */
import { getAddress, parseAbi, parseAbiItem, type Address, type Hex, type PublicClient } from '../../../packages/core/node_modules/viem';
import { PARTNER_ADDRESSES } from '../../../packages/core/src/index';

export const AMMORA_FACTORY = '0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA';
/** Ammora's ALCSegmentedPoolV4 implementation: every curve is an EIP-1167 clone of it. */
export const CURVE_IMPLEMENTATION = '0x014133029714f185D976549Dd4Ea2d6Aca9EC031';
const LAUNCH_CREATED = parseAbiItem('event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)');
const CURVE_ABI = parseAbi(['function quoteToken() view returns (address)', 'function status() view returns (uint8)']);

export interface SiteCurve { curve: Address; label: string; createdBlock: number }

/** The site's offered curves; [] (with the reason) when the site has no live catalog or cannot be read. */
export async function fetchOfferedCurves(siteUrl: string): Promise<{ curves: SiteCurve[]; note?: string }> {
  const url = `${siteUrl.replace(/\/$/, '')}/api/ammora/curves`;
  let body: { source?: string; curves?: unknown };
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    if (!res.ok) return { curves: [], note: `${url} answered ${res.status}` };
    body = await res.json();
  } catch (e) {
    return { curves: [], note: `${url} could not be read (${(e as Error).message})` };
  }
  if (body.source !== 'live') return { curves: [], note: `${url} has no live catalog yet (source ${String(body.source)})` };
  if (!Array.isArray(body.curves)) return { curves: [], note: `${url}: unexpected reply` };
  const curves: SiteCurve[] = [];
  for (const c of body.curves as { curve?: unknown; label?: unknown; createdBlock?: unknown }[]) {
    if (typeof c?.curve !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(c.curve) || !Number.isInteger(c.createdBlock)) continue;
    curves.push({ curve: getAddress(c.curve), label: typeof c.label === 'string' ? c.label.slice(0, 60) : '', createdBlock: c.createdBlock as number });
  }
  return { curves };
}

/** Why a curve the site offers may not be opened on the router, or null when it checks out. */
export async function checkLiveCurve(pub: PublicClient, c: SiteCurve): Promise<string | null> {
  const logs = await pub.getLogs({ address: AMMORA_FACTORY, event: LAUNCH_CREATED, args: { curve: c.curve }, fromBlock: BigInt(c.createdBlock), toBlock: BigInt(c.createdBlock) });
  if (!logs.length) return `no LaunchCreated from the Ammora factory for it at block ${c.createdBlock}`;
  const cloneCode = `0x363d3d373d3d3d363d73${CURVE_IMPLEMENTATION.slice(2)}5af43d82803e903d91602b57fd5bf3`.toLowerCase();
  const code = ((await pub.getCode({ address: c.curve })) ?? '0x').toLowerCase() as Hex;
  if (code !== cloneCode) return 'not a clone of the Ammora curve implementation';
  const quote = await pub.readContract({ address: c.curve, abi: CURVE_ABI, functionName: 'quoteToken' });
  if (quote.toLowerCase() !== PARTNER_ADDRESSES.weth.toLowerCase()) return `quoted in ${quote}, not WETH`;
  const status = await pub.readContract({ address: c.curve, abi: CURVE_ABI, functionName: 'status' });
  if (status !== 1) return `status ${status}, not trading`;
  return null;
}
