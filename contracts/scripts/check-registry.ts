/**
 * Recomputes every seed block's spec hash, target, selector and chain from @jebi/core and checks
 * them against JebiRegistry (curated ids), and checks the JebiRouter allowlist the seed needs.
 * Exit code 1 on any mismatch.
 *   pnpm --filter @jebi/contracts check-registry [registryAddress]
 * Env: JEBI_REGISTRY (default: the manifest's registry), GIWA_RPC.
 */
import {
  blockRegistry, registryEntryOf, registryClient, readRegistryBlock, readRegistryBlocksByStatus, REGISTRY_STATUSES,
  routerCallsFor, JEBI_DEPLOYMENTS, JEBI_ROUTER_ABI, registryBlockId,
} from '../../packages/core/src/index';

const address = (process.argv[2] ?? process.env.JEBI_REGISTRY ?? JEBI_DEPLOYMENTS.registry) as `0x${string}`;
const client = registryClient(process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/');

async function main() {
  let bad = 0;
  const [verified, revoked, proposed] = await Promise.all([2, 3, 1].map((s) => readRegistryBlocksByStatus(client, address, s as 1 | 2 | 3)));
  console.log(`registry ${address}: ${verified.length} verified, ${revoked.length} revoked, ${proposed.length} proposed; ${blockRegistry.blocks.length} blocks in the seed`);
  for (const block of blockRegistry.blocks) {
    const want = registryEntryOf(block, '');
    const got = await readRegistryBlock(client, address, block.id);
    const status = REGISTRY_STATUSES[got.status] ?? 'unknown';
    const problems = [];
    if (status === 'none') problems.push('not registered');
    else {
      if (got.specHash !== want.specHash) problems.push(`specHash ${got.specHash} != ${want.specHash}`);
      if (got.target.toLowerCase() !== want.target.toLowerCase()) problems.push(`target ${got.target} != ${want.target}`);
      if (got.selector !== want.selector) problems.push(`selector ${got.selector} != ${want.selector}`);
      if (got.ethSend !== want.ethSend) problems.push(`ethSend ${got.ethSend} != ${want.ethSend}`);
      if (got.chainId !== want.chainId) problems.push(`chainId ${got.chainId} != ${want.chainId}`);
      if (status !== 'verified') problems.push(`status ${status}`);
    }
    if (problems.length) bad++;
    console.log(`${problems.length ? 'MISMATCH' : 'ok      '} ${block.id.padEnd(26)} ${status.padEnd(9)} ${problems.join('; ')}`);
  }
  for (const r of [...verified, ...revoked].filter((r) => r.id === registryBlockId(r.slug) && !blockRegistry.get(r.slug))) {
    console.log(`extra    ${r.slug.padEnd(26)} ${(REGISTRY_STATUSES[r.status] ?? '?').padEnd(9)} curated, not in the seed`);
  }
  for (const r of proposed) console.log(`proposal ${r.slug.padEnd(26)} by ${r.registrant} (awaiting review)`);

  if (address.toLowerCase() === JEBI_DEPLOYMENTS.registry.toLowerCase()) {
    for (const c of routerCallsFor(blockRegistry.blocks)) {
      const ok = await client.readContract({ address: JEBI_DEPLOYMENTS.router, abi: JEBI_ROUTER_ABI as never, functionName: 'allowedCall', args: [c.target, c.selector] });
      const watch = c.watchToken
        ? String(await client.readContract({ address: JEBI_DEPLOYMENTS.router, abi: JEBI_ROUTER_ABI as never, functionName: 'watchToken', args: [c.target] })).toLowerCase() === c.watchToken.toLowerCase()
        : true;
      if (!ok || !watch) bad++;
      console.log(`${ok && watch ? 'ok      ' : 'MISMATCH'} router ${c.target} ${c.selector}${c.watchToken ? ` watch ${c.watchToken}${watch ? '' : ' NOT SET'}` : ''} (${c.blocks.join(', ')})`);
    }
  }
  console.log(bad ? `${bad} item(s) differ` : 'every seed block and router call matches the chain');
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
