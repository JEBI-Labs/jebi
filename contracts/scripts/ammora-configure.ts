/**
 * Ammora curves + tAMM staking: the on-chain half of the change, run by the contracts' admin
 * (owner of JebiRouter and JebiRegistry, 0x33bE20bAb24296974b1632d4DFFA9F8d7435dC30) with its own
 * key. Run it BEFORE the matching web change is merged: the live site offers the new curves as soon
 * as it deploys, and an unlisted curve would fail on the router.
 *
 *   # dry run (default): no key needed, sends nothing, prints the state and the planned transactions
 *   pnpm --filter @jebi/contracts ammora-configure
 *   # send them, from the admin key
 *   JEBI_ADMIN_KEY=0x… pnpm --filter @jebi/contracts ammora-configure --execute
 *
 * Exactly, and only:
 *  (a) JebiRouter.setCalls for every routed Ammora call not yet allowed: each curve of
 *      `ammora.curve.buy` (AMMORA_CURVES) with swapExactInputWithReferral, and the tAMM pool with
 *      swapExactIn (`ammora.tamm.buy`). The staking block is never routed (the stake is credited
 *      to msg.sender), so nothing is allowed for it.
 *  (b) JebiRegistry: register the Ammora blocks that have no curated record (`ammora.tamm.buy`,
 *      `ammora.tamm.stake`),
 *      and setSpec for the Verified ones whose specHash differs (`ammora.curve.buy`, whose
 *      definition changed with the new curve list).
 * Idempotent: reads the chain first and only sends what is missing; a second run sends nothing.
 * Before planning, every curve is re-checked on chain (an EIP-1167 clone of Ammora's curve
 * implementation, quoted in WETH); a curve that fails the check stops the script.
 * Env: GIWA_RPC; JEBI_URI_BASE (registry entry uris; default: the base the registry already uses).
 */
import {
  createPublicClient, createWalletClient, http, parseAbi, formatEther, getAddress, type Hex, type Address,
} from '../../packages/core/node_modules/viem';
import { privateKeyToAccount } from '../../packages/core/node_modules/viem/accounts';
import {
  giwaSepolia, JEBI_DEPLOYMENTS, JEBI_ROUTER_ABI, JEBI_REGISTRY_ABI, blockRegistry, routerCallsFor, registryEntryOf,
  registryBlockId, AMMORA_CURVES, PARTNER_ADDRESSES, REGISTRY_STATUSES, type RegistryEntry,
} from '../../packages/core/src/index';

const RPC = process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/';
const EXECUTE = process.argv.includes('--execute');
/** The new admin (owner of the router and the registry since the ownership transfer). */
const EXPECTED_ADMIN = '0x33bE20bAb24296974b1632d4DFFA9F8d7435dC30';
/** Ammora's ALCSegmentedPoolV4 implementation: every curve is an EIP-1167 clone of it. */
const CURVE_IMPLEMENTATION = '0x014133029714f185D976549Dd4Ea2d6Aca9EC031';
/** Ammora's ARLCompoundingPoolV4 implementation (verified): the tAMM pool is a clone of it. */
const POOL_IMPLEMENTATION = '0x13bF46ff9D0AEc90F32766205859117475B0FA1C';
const POOL_ABI = parseAbi(['function isActive() view returns (bool)']);
const AMMORA_BLOCKS = ['ammora.curve.buy', 'ammora.swap.buy', 'ammora.tamm.buy', 'ammora.tamm.stake'] as const;
const OWNER_ABI = parseAbi(['function owner() view returns (address)']);
const CURVE_ABI = parseAbi(['function quoteToken() view returns (address)', 'function status() view returns (uint8)', 'function baseToken() view returns (address)']);
const ERC20_ABI = parseAbi(['function symbol() view returns (string)']);
const CURVE_STATUS = ['pending', 'trading', 'ready to migrate', 'migrated', 'pending (block)'];

async function main() {
  const pub = createPublicClient({ chain: giwaSepolia, transport: http(RPC) });
  const router = JEBI_DEPLOYMENTS.router as Address;
  const registry = JEBI_DEPLOYMENTS.registry as Address;

  // Who may send: the owner of both contracts. In --execute mode it must be this key.
  const owners = await Promise.all([router, registry].map((a) => pub.readContract({ address: a, abi: OWNER_ABI, functionName: 'owner' })));
  console.log(`JebiRouter   ${router} owner ${owners[0]}`);
  console.log(`JebiRegistry ${registry} owner ${owners[1]}`);
  for (const o of owners) {
    if (o.toLowerCase() !== EXPECTED_ADMIN.toLowerCase()) console.warn(`  note: owner ${o} is not the expected admin ${EXPECTED_ADMIN}`);
  }
  let admin: ReturnType<typeof privateKeyToAccount> | null = null;
  if (EXECUTE) {
    const key = process.env.JEBI_ADMIN_KEY as Hex | undefined;
    if (!key) throw new Error('--execute needs JEBI_ADMIN_KEY (the owner\'s key) in the environment');
    admin = privateKeyToAccount(key);
    for (const o of owners) if (o.toLowerCase() !== admin.address.toLowerCase()) throw new Error(`this key (${admin.address}) does not own ${o === owners[0] ? 'JebiRouter' : 'JebiRegistry'} (owner ${o})`);
    console.log(`admin ${admin.address}, balance ${formatEther(await pub.getBalance({ address: admin.address }))} ETH`);
  } else {
    console.log('DRY RUN: nothing is sent. Add --execute (with JEBI_ADMIN_KEY) to send.');
  }

  // 0. Re-check every listed curve on chain.
  const cloneCode = `0x363d3d373d3d3d363d73${CURVE_IMPLEMENTATION.slice(2)}5af43d82803e903d91602b57fd5bf3`.toLowerCase();
  console.log('\ncurves (AMMORA_CURVES):');
  for (const c of AMMORA_CURVES) {
    const addr = c.value as Address;
    if (getAddress(addr) !== addr) throw new Error(`${addr} is not checksummed`);
    const code = (await pub.getCode({ address: addr }))?.toLowerCase();
    const quote = await pub.readContract({ address: addr, abi: CURVE_ABI, functionName: 'quoteToken' });
    const status = await pub.readContract({ address: addr, abi: CURVE_ABI, functionName: 'status' });
    const base = await pub.readContract({ address: addr, abi: CURVE_ABI, functionName: 'baseToken' });
    const symbol = await pub.readContract({ address: base, abi: ERC20_ABI, functionName: 'symbol' });
    const clone = code === cloneCode;
    const weth = quote.toLowerCase() === PARTNER_ADDRESSES.weth.toLowerCase();
    const symbolOk = c.label.endsWith(`(${symbol})`);
    const retired = 'retired' in c && c.retired;
    console.log(`  ${addr} ${c.label.padEnd(30)} clone ${clone ? 'yes' : 'NO'} | WETH ${weth ? 'yes' : 'NO'} | symbol ${symbol}${symbolOk ? '' : ' (MISMATCH)'} | ${CURVE_STATUS[status] ?? status}${retired ? ' (retired)' : ''}`);
    if (!clone || !weth || !symbolOk) throw new Error(`curve ${addr} failed its on-chain check: fix AMMORA_CURVES before configuring`);
    if (status !== 1 && !retired) console.warn(`  note: ${c.label} is not trading; its cards will say so (the call stays allowed)`);
  }

  // ...and the tAMM pool of `ammora.tamm.buy`: a clone of the verified ARLCompoundingPoolV4,
  // baseToken tAMM, quoteToken WETH, active.
  {
    const pool = PARTNER_ADDRESSES.ammoraTammPool as Address;
    const poolClone = `0x363d3d373d3d3d363d73${POOL_IMPLEMENTATION.slice(2)}5af43d82803e903d91602b57fd5bf3`.toLowerCase();
    const code = (await pub.getCode({ address: pool }))?.toLowerCase();
    const base = await pub.readContract({ address: pool, abi: CURVE_ABI, functionName: 'baseToken' });
    const quote = await pub.readContract({ address: pool, abi: CURVE_ABI, functionName: 'quoteToken' });
    const active = await pub.readContract({ address: pool, abi: POOL_ABI, functionName: 'isActive' });
    const ok = code === poolClone && base.toLowerCase() === PARTNER_ADDRESSES.ammoraTamm.toLowerCase() && quote.toLowerCase() === PARTNER_ADDRESSES.weth.toLowerCase();
    console.log(`\ntAMM pool ${pool}: clone ${code === poolClone ? 'yes' : 'NO'} | base tAMM ${base.toLowerCase() === PARTNER_ADDRESSES.ammoraTamm.toLowerCase() ? 'yes' : 'NO'} | WETH ${quote.toLowerCase() === PARTNER_ADDRESSES.weth.toLowerCase() ? 'yes' : 'NO'} | ${active ? 'active' : 'NOT active'}`);
    if (!ok) throw new Error('the tAMM pool failed its on-chain check: fix PARTNER_ADDRESSES.ammoraTammPool before configuring');
  }

  // (a) Router allowlist for the Ammora blocks.
  const ammora = blockRegistry.blocks.filter((b) => (AMMORA_BLOCKS as readonly string[]).includes(b.id));
  const calls = routerCallsFor(ammora);
  const missing: typeof calls = [];
  console.log('\nJebiRouter.allowedCall:');
  for (const c of calls) {
    const ok = await pub.readContract({ address: router, abi: JEBI_ROUTER_ABI, functionName: 'allowedCall', args: [c.target, c.selector] });
    console.log(`  ${ok ? 'allowed' : 'MISSING'} ${c.target} ${c.selector} (${c.blocks.join(', ')})`);
    if (!ok) missing.push(c);
  }

  // (b) Registry records for the Ammora blocks.
  const onchainUri = ((await pub.readContract({ address: registry, abi: JEBI_REGISTRY_ABI, functionName: 'getBlock', args: [registryBlockId('ammora.curve.buy')] })) as { uri: string }).uri;
  const uriBase = process.env.JEBI_URI_BASE ?? (onchainUri.match(/^(https?:\/\/[^/]+)\/api\/registry\//)?.[1] ?? 'https://jebi.app');
  const toRegister: RegistryEntry[] = [];
  const toSetSpec: RegistryEntry[] = [];
  console.log(`\nJebiRegistry (entry uris under ${uriBase}):`);
  for (const b of ammora) {
    const want = registryEntryOf(b, uriBase);
    const rec = (await pub.readContract({ address: registry, abi: JEBI_REGISTRY_ABI, functionName: 'getBlock', args: [registryBlockId(b.id)] })) as { status: number; specHash: Hex; uri: string };
    const status = REGISTRY_STATUSES[rec.status] ?? String(rec.status);
    const same = rec.specHash.toLowerCase() === want.specHash.toLowerCase();
    console.log(`  ${b.id}: ${status}, on chain ${rec.specHash}, wanted ${want.specHash}${same ? ' (current)' : ''}`);
    if (rec.status === 0 || rec.status === 3) toRegister.push(want);
    else if (rec.status === 2 && !same) toSetSpec.push(want);
    else if (rec.status === 1) console.warn(`  note: ${b.id} is only Proposed; review it by hand`);
  }

  // The plan.
  type Req = { address: Address; abi: typeof JEBI_ROUTER_ABI | typeof JEBI_REGISTRY_ABI; functionName: string; args: readonly unknown[] };
  const plan: { label: string; req: Req; owner: Address }[] = [];
  if (missing.length) {
    plan.push({
      label: `JebiRouter.setCalls([${missing.map((c) => c.target).join(', ')}], [${missing.map((c) => c.selector).join(', ')}], true)`,
      req: { address: router, abi: JEBI_ROUTER_ABI, functionName: 'setCalls', args: [missing.map((c) => c.target), missing.map((c) => c.selector), true] },
      owner: owners[0],
    });
  }
  if (toRegister.length) {
    plan.push({
      label: `JebiRegistry.registerMany(${toRegister.map((e) => `{ slug ${e.slug}, target ${e.target}, selector ${e.selector}, specHash ${e.specHash}, uri ${e.uri} }`).join(', ')})`,
      req: { address: registry, abi: JEBI_REGISTRY_ABI, functionName: 'registerMany', args: [toRegister] },
      owner: owners[1],
    });
  }
  for (const e of toSetSpec) {
    plan.push({
      label: `JebiRegistry.setSpec(${registryBlockId(e.slug)} /* ${e.slug} */, ${e.specHash}, ${e.uri})`,
      req: { address: registry, abi: JEBI_REGISTRY_ABI, functionName: 'setSpec', args: [registryBlockId(e.slug), e.specHash, e.uri] },
      owner: owners[1],
    });
  }

  console.log(`\nplanned transactions: ${plan.length}`);
  plan.forEach((p, i) => console.log(`  ${i + 1}. ${p.label}`));
  if (!plan.length) return console.log('nothing to do: the chain already matches this code.');
  // Each one simulated from the owner's address (eth_call, no key): a revert shows up here.
  for (const [i, p] of plan.entries()) {
    await pub.simulateContract({ ...p.req, account: p.owner } as never);
    console.log(`  ${i + 1}. simulated from ${p.owner}: ok`);
  }
  if (!EXECUTE) return console.log('\n(dry run) re-run with --execute and JEBI_ADMIN_KEY to send them.');

  const wallet = createWalletClient({ account: admin!, chain: giwaSepolia, transport: http(RPC) });
  for (const p of plan) {
    const hash = await wallet.writeContract(p.req as never);
    const rc = await pub.waitForTransactionReceipt({ hash });
    console.log(`${rc.status === 'success' ? 'ok  ' : 'FAIL'} ${hash} (gas ${rc.gasUsed}) ${p.label.slice(0, 80)}…`);
    if (rc.status !== 'success') throw new Error('transaction reverted; nothing after it was sent');
    // Wait for the RPC to serve the new block before the next nonce/read.
    while ((await pub.getBlockNumber()) < rc.blockNumber) await new Promise((r) => setTimeout(r, 1000));
  }
  console.log(`done; admin balance ${formatEther(await pub.getBalance({ address: admin!.address }))} ETH. Re-run without --execute to confirm "nothing to do".`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
