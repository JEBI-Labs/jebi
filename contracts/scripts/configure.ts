/**
 * Owner-only configuration of the deployed contracts, derived from the @jebi/core seed and sent
 * from the ADMIN key. Idempotent: reads the chain first and only sends what is missing.
 *
 *   JEBI_ADMIN_KEY=0x… pnpm --filter @jebi/contracts configure [--dry-run] [--ammora-live-only]
 * `--ammora-live-only` runs step 1's live Ammora part alone (.github/workflows/ammora-router.yml, hourly).
 *
 *  1. JebiRouter: `setWatchToken` for targets that pull their payment token without an allowance,
 *     THEN `setCalls` for every (target, selector) the seed routes (routerCallsFor), so no pair is
 *     ever allowed while its watched token is unset (routerConfigPlan).
 *     Then the Ammora curves the site offers from its live catalog (GET {JEBI_SITE_URL}/api/ammora/curves)
 *     that the router does not allow yet: each is checked on chain first (made by the Ammora
 *     factory, a clone of the curve implementation, quoted in WETH, trading; see lib/ammora-live.ts)
 *     and opened for the Ammora swap selector. Until then the site builds those calls direct (no
 *     commission). Skipped, with a note, when the site cannot be read.
 *  2. JebiRegistry: `registerMany` for seed blocks with no curated record (or a Revoked one), in
 *     chunks; `setSpec` for Verified blocks whose spec hash changed.
 *  3. JebiNames: `setAttesterId(id, true)` for the Dojang attester ids JEBI accepts.
 * Addresses come from packages/core/src/deployments.ts (generated from the deployments manifest).
 * Env: GIWA_RPC, JEBI_URI_BASE (registry entry uris; default https://jebi-app.onrender.com),
 * JEBI_SITE_URL (where the live Ammora list is read; default JEBI_URI_BASE).
 */
import {
  createPublicClient, createWalletClient, http, parseAbi, formatEther, zeroAddress, type Hex, type Address,
} from '../../packages/core/node_modules/viem';
import { privateKeyToAccount } from '../../packages/core/node_modules/viem/accounts';
import {
  giwaSepolia, JEBI_DEPLOYMENTS, JEBI_ROUTER_ABI, JEBI_REGISTRY_ABI, DOJANG_ATTESTER_IDS, blockRegistry,
  routerCallsFor, routerConfigPlan, registryEntryOf, registryBlockId, blockSelector,
} from '../../packages/core/src/index';
import { fetchOfferedCurves, checkLiveCurve } from './lib/ammora-live';

const RPC = process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/';
const URI_BASE = process.env.JEBI_URI_BASE ?? 'https://jebi-app.onrender.com';
const SITE_URL = process.env.JEBI_SITE_URL ?? URI_BASE;
const DRY = process.argv.includes('--dry-run');
/** Only step 1b (open the router for the site's live Ammora curves): what the scheduled job runs. */
const LIVE_ONLY = process.argv.includes('--ammora-live-only');
// The public RPC rate-limits bursts: retry with a growing delay.
const transport = () => http(RPC, { retryCount: 6, retryDelay: 1000 });
const CHUNK = 6;
const NAMES_ABI = parseAbi([
  'function attesterIds() view returns (bytes32[])',
  'function setAttesterId(bytes32 attesterId, bool accepted)',
  'function owner() view returns (address)',
]);
const OWNER_ABI = parseAbi(['function owner() view returns (address)']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const key = process.env.JEBI_ADMIN_KEY as Hex | undefined;
  if (!key) throw new Error('JEBI_ADMIN_KEY is required (configuration is owner-only)');
  const admin = privateKeyToAccount(key);
  const pub = createPublicClient({ chain: giwaSepolia, transport: transport() });
  const wallet = createWalletClient({ account: admin, chain: giwaSepolia, transport: transport() });
  const router = JEBI_DEPLOYMENTS.router as Address;
  const registry = JEBI_DEPLOYMENTS.registry as Address;
  const names = JEBI_DEPLOYMENTS.names as Address;
  for (const [n, a] of [['JebiRouter', router], ['JebiRegistry', registry], ['JebiNames', names]] as const) {
    const owner = await pub.readContract({ address: a, abi: OWNER_ABI, functionName: 'owner' });
    if (owner.toLowerCase() !== admin.address.toLowerCase()) throw new Error(`${n} is owned by ${owner}, not by this key`);
  }
  console.log(`admin ${admin.address}, balance ${formatEther(await pub.getBalance({ address: admin.address }))} ETH${DRY ? ' (dry run)' : ''}`);
  const sent: string[] = [];
  const send = async (label: string, args: Parameters<typeof wallet.writeContract>[0]) => {
    if (DRY) return console.log(`[dry-run] ${label}`);
    const hash = await wallet.writeContract(args);
    const rc = await pub.waitForTransactionReceipt({ hash });
    console.log(`${label}: ${hash} (${rc.status}, gas ${rc.gasUsed})`);
    if (rc.status !== 'success') throw new Error(`${label} reverted`);
    sent.push(hash);
    while ((await pub.getBlockNumber()) < rc.blockNumber) await sleep(1000);
  };

  // 1. Router: watched tokens first, then the allowlist (routerConfigPlan keeps that order).
  const calls = routerCallsFor(blockRegistry.blocks);
  const allowed = new Map<string, boolean>();
  const watched = new Map<string, string>();
  for (const c of LIVE_ONLY ? [] : calls) {
    const ok = await pub.readContract({ address: router, abi: JEBI_ROUTER_ABI, functionName: 'allowedCall', args: [c.target, c.selector] });
    allowed.set(`${c.target.toLowerCase()}:${c.selector}`, ok);
    let note = '';
    if (c.watchToken) {
      const w = await pub.readContract({ address: router, abi: JEBI_ROUTER_ABI, functionName: 'watchToken', args: [c.target] });
      watched.set(c.target.toLowerCase(), w);
      note = w.toLowerCase() === c.watchToken.toLowerCase() ? `, watches ${w}` : `, watch token MISSING (want ${c.watchToken}, has ${w})`;
    }
    console.log(`router ${ok ? 'ok     ' : 'MISSING'} ${c.target} ${c.selector} (${c.blocks.join(', ')})${note}`);
  }
  const plan = LIVE_ONLY ? [] : routerConfigPlan(calls, {
    allowed: (c) => allowed.get(`${c.target.toLowerCase()}:${c.selector}`) === true,
    watched: (t) => watched.get(t.toLowerCase()) ?? zeroAddress,
  });
  for (const step of plan) {
    if (step.kind === 'setWatchToken') {
      await send(`router setWatchToken(${step.target}, ${step.token}) (${step.blocks.join(', ')})`, {
        address: router, abi: JEBI_ROUTER_ABI, functionName: 'setWatchToken', args: [step.target, step.token],
      } as never);
    } else {
      await send(`router setCalls(${step.calls.length}: ${step.calls.map((c) => `${c.target} ${c.selector}`).join(', ')})`, {
        address: router, abi: JEBI_ROUTER_ABI, functionName: 'setCalls',
        args: [step.calls.map((c) => c.target), step.calls.map((c) => c.selector), true],
      } as never);
    }
  }
  // 1b. The Ammora curves the site offers now (its live catalog), not yet allowed.
  const ammoraBuy = blockRegistry.get('ammora.curve.buy');
  if (ammoraBuy) {
    const selector = blockSelector(ammoraBuy);
    const { curves, note } = await fetchOfferedCurves(SITE_URL);
    if (note) console.log(`ammora live curves: skipped (${note})`);
    const seen = new Set(calls.filter((c) => c.selector === selector).map((c) => c.target.toLowerCase()));
    const open: Address[] = [];
    for (const c of curves) {
      if (seen.has(c.curve.toLowerCase())) continue;
      const ok = await pub.readContract({ address: router, abi: JEBI_ROUTER_ABI, functionName: 'allowedCall', args: [c.curve, selector] });
      if (ok) { console.log(`router ok      ${c.curve} ${selector} (ammora live: ${c.label})`); continue; }
      const why = await checkLiveCurve(pub as never, c);
      if (why) { console.warn(`router SKIP    ${c.curve} (ammora live: ${c.label}): ${why}`); continue; }
      console.log(`router MISSING ${c.curve} ${selector} (ammora live: ${c.label})`);
      open.push(c.curve);
    }
    for (let i = 0; i < open.length; i += 20) {
      const chunk = open.slice(i, i + 20);
      await send(`router setCalls(ammora live ×${chunk.length})`, {
        address: router, abi: JEBI_ROUTER_ABI, functionName: 'setCalls', args: [chunk, chunk.map(() => selector), true],
      } as never);
    }
  }
  if (LIVE_ONLY) {
    console.log(`done (ammora live only): ${sent.length} transaction(s); admin balance ${formatEther(await pub.getBalance({ address: admin.address }))} ETH`);
    return;
  }

  // 2. Registry entries.
  const toRegister = [];
  for (const b of blockRegistry.blocks) {
    const want = registryEntryOf(b, URI_BASE);
    const rec = (await pub.readContract({ address: registry, abi: JEBI_REGISTRY_ABI, functionName: 'getBlock', args: [registryBlockId(b.id)] })) as { status: number; specHash: Hex };
    if (rec.status === 0 || rec.status === 3) toRegister.push(want);
    else if (rec.status === 2 && rec.specHash.toLowerCase() !== want.specHash.toLowerCase()) {
      await send(`registry setSpec(${b.id})`, { address: registry, abi: JEBI_REGISTRY_ABI, functionName: 'setSpec', args: [registryBlockId(b.id), want.specHash, want.uri] } as never);
    }
  }
  console.log(`registry: ${blockRegistry.blocks.length - toRegister.length} of ${blockRegistry.blocks.length} seed blocks already current`);
  for (let i = 0; i < toRegister.length; i += CHUNK) {
    const chunk = toRegister.slice(i, i + CHUNK);
    await send(`registry registerMany(${chunk.map((e) => e.slug).join(', ')})`, { address: registry, abi: JEBI_REGISTRY_ABI, functionName: 'registerMany', args: [chunk] } as never);
  }

  // 3. Names attester ids.
  const have = ((await pub.readContract({ address: names, abi: NAMES_ABI, functionName: 'attesterIds' })) as Hex[]).map((x) => x.toLowerCase());
  for (const id of DOJANG_ATTESTER_IDS) {
    if (!have.includes(id.toLowerCase())) await send(`names setAttesterId(${id.slice(0, 10)}…, true)`, { address: names, abi: NAMES_ABI, functionName: 'setAttesterId', args: [id, true] } as never);
  }
  console.log(`done: ${sent.length} transaction(s); admin balance ${formatEther(await pub.getBalance({ address: admin.address }))} ETH`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
