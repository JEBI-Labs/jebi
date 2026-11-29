import { decodeResolved, resolveCalldata } from '../../utils/moi';
import { isBackgroundError, rpc } from '../../utils/messages';
import { JEBI_NAMES } from './config';

/** Name → wallet address, or null for "unclaimed". Survives the timeline's rescans. */
const cache = new Map<string, `0x${string}` | null>();

export type NameResolution =
  | { status: 'resolved'; address: `0x${string}` }
  | { status: 'unclaimed' }
  | { status: 'error'; message: string };

/**
 * Asks the JebiNames registrar who owns a `.jebi` name, over the background worker's RPC hop.
 * Shared by the per-tweet tip button and the panel's Send tab.
 */
export async function resolveName(name: string): Promise<NameResolution> {
  if (!JEBI_NAMES) return { status: 'error', message: 'Name lookup is not configured in this build.' };
  const cached = cache.get(name);
  if (cached !== undefined) return cached ? { status: 'resolved', address: cached } : { status: 'unclaimed' };

  const res = await rpc<string>('eth_call', [{ to: JEBI_NAMES, data: resolveCalldata(name) }, 'latest']);
  if (isBackgroundError(res)) return { status: 'error', message: res.error };

  const address = typeof res === 'string' ? decodeResolved(res) : null;
  cache.set(name, address);
  console.info('[JEBI] MOI resolved', `${name}.jebi`, '->', address ?? 'unclaimed');
  return address ? { status: 'resolved', address } : { status: 'unclaimed' };
}
