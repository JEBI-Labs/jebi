/**
 * Moves every ownable JEBI contract (JebiRouter, JebiRegistry, JebiNames, VerifyingPaymaster and,
 * once recorded, JebiPaymasterV09 — all Ownable2Step) and the router treasury to NEW_OWNER (a fresh EOA or a Safe).
 *
 *   NEW_OWNER=0x… [NEW_TREASURY=0x…] pnpm --filter @jebi/contracts transfer-ownership [flags]
 *   (= pnpm --dir .. dlx vite-node@3.2.4 contracts/scripts/transfer-ownership.ts [flags])
 *
 * No flag (default): DRY RUN. Reads the chain, prints every transaction (to, function, calldata,
 *   `cast` equivalent) in order, and simulates each one with eth_call from the address that must
 *   send it. Sends nothing, needs no key.
 * --execute         Step 1, from the CURRENT owner (JEBI_ADMIN_KEY): router `setTreasury(NEW_TREASURY)`
 *                   if it differs, then `transferOwnership(NEW_OWNER)` on every contract.
 *                   Skips what is already done. Add --withdraw-fees to first pull the old
 *                   treasury's ETH and token fee balances (they go to the old treasury = admin).
 * --accept          Step 2, from the NEW owner (NEW_OWNER_KEY, an EOA): `acceptOwnership()` on every
 *                   contract whose pendingOwner is NEW_OWNER. For a Safe use --safe-json instead.
 * --safe-json=FILE  Writes a Safe{Wallet} Transaction Builder batch with the acceptOwnership calls.
 * --cancel          From the CURRENT owner: `transferOwnership(address(0))` on every contract with a
 *                   pending owner (OZ Ownable2Step: clears pendingOwner; the owner is unchanged).
 * --write-manifest  After step 2: checks on chain that every owner is NEW_OWNER and the treasury
 *                   is NEW_TREASURY, then writes roles.admin / roles.treasury into the manifest (and
 *                   packages/core/src/deployments.ts). Local files only.
 *
 * Env: GIWA_RPC. NEW_TREASURY defaults to NEW_OWNER.
 */
import { writeFileSync } from 'node:fs';
import {
  createPublicClient, createWalletClient, http, parseAbi, encodeFunctionData, formatEther, getAddress, isAddress,
  zeroAddress, type Address, type Hex,
} from '../../packages/core/node_modules/viem';
import { privateKeyToAccount } from '../../packages/core/node_modules/viem/accounts';
import { giwaSepolia } from '../../packages/core/src/chain';
import { readManifest, writeManifest } from './lib/manifest';

const RPC = process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/';
const flag = (f: string) => process.argv.includes(f);
const EXECUTE = flag('--execute');
const ACCEPT = flag('--accept');
const CANCEL = flag('--cancel');
const WITHDRAW = flag('--withdraw-fees');
const WRITE_MANIFEST = flag('--write-manifest');
const SAFE_JSON = process.argv.find((a) => a.startsWith('--safe-json='))?.slice('--safe-json='.length);
const ABI = parseAbi([
  'function owner() view returns (address)',
  'function pendingOwner() view returns (address)',
  'function transferOwnership(address newOwner)',
  'function acceptOwnership()',
  'function treasury() view returns (address)',
  'function setTreasury(address treasury_)',
  'function claimable(address) view returns (uint256)',
  'function claimableToken(address token, address account) view returns (uint256)',
  'function withdraw()',
  'function withdrawToken(address token)',
  'error OwnableUnauthorizedAccount(address account)',
  'error OwnableInvalidOwner(address owner)',
  'error ZeroAddress()',
  'error InvalidTreasury(address treasury)',
  'error NothingToWithdraw()',
]);
const FEE_TOKENS: Record<string, Address> = {
  tETH: '0xb3BdcB95C640518aDbf19C7EC4C210486E8Bd44a',
  WETH: '0x4200000000000000000000000000000000000006',
  USDC: '0xC7aA29e2FcB71c6396650F8Cc76dDA20714A5814',
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

interface Tx { label: string; to: Address; fn: 'transferOwnership' | 'acceptOwnership' | 'setTreasury' | 'withdraw' | 'withdrawToken'; args: unknown[]; from: Address; castSig: string }

async function main() {
  if (Number(EXECUTE) + Number(ACCEPT) + Number(CANCEL) > 1) throw new Error('use one of --execute, --accept, --cancel');
  const m = readManifest();
  if (!m) throw new Error('no manifest');
  const raw = process.env.NEW_OWNER?.trim();
  if (!raw || !isAddress(raw)) throw new Error('NEW_OWNER (an address: the new EOA or Safe) is required');
  const newOwner = getAddress(raw);
  const newTreasury = getAddress(process.env.NEW_TREASURY?.trim() || newOwner);
  if (newOwner === zeroAddress) throw new Error('NEW_OWNER must not be the zero address (use --cancel to clear a pending transfer)');

  const pub = createPublicClient({ chain: giwaSepolia, transport: http(RPC, { retryCount: 3, timeout: 20_000 }) });
  const read = <T>(address: Address, functionName: string, args: unknown[] = []) =>
    pub.readContract({ address, abi: ABI, functionName: functionName as never, args: args as never }) as Promise<T>;
  const router = getAddress(m.contracts.JebiRouter.address);
  const targets: [string, Address][] = [
    ['JebiRouter', router],
    ['JebiRegistry', getAddress(m.contracts.JebiRegistry.address)],
    ['JebiNames', getAddress(m.contracts.JebiNames.address)],
    ['VerifyingPaymaster', getAddress(m.contracts.VerifyingPaymaster.address)],
    ...(m.contracts.JebiPaymasterV09 ? [['JebiPaymasterV09', getAddress(m.contracts.JebiPaymasterV09.address)] as [string, Address]] : []),
  ];
  const ours = new Set([...Object.values(m.contracts).map((c) => c.address.toLowerCase())]);
  if (ours.has(newOwner.toLowerCase()) || ours.has(newTreasury.toLowerCase())) throw new Error('NEW_OWNER / NEW_TREASURY must not be a JEBI contract');

  const newCode = await pub.getCode({ address: newOwner });
  const newIsContract = !!newCode && newCode !== '0x' && !newCode.startsWith('0xef0100');
  const state = await Promise.all(targets.map(async ([name, a]) => ({ name, address: a, owner: await read<Address>(a, 'owner'), pending: await read<Address>(a, 'pendingOwner') })));
  const treasury = await read<Address>(router, 'treasury');

  console.log(`GIWA Sepolia via ${RPC}`);
  console.log(`NEW_OWNER    ${newOwner}${newIsContract ? ' (contract: a Safe? accept with --safe-json)' : ' (EOA)'}`);
  console.log(`NEW_TREASURY ${newTreasury}`);
  for (const s of state) console.log(`  ${s.name.padEnd(19)} ${s.address}  owner ${s.owner}  pending ${s.pending === zeroAddress ? '-' : s.pending}`);
  console.log(`  ${'JebiRouter'.padEnd(19)} treasury ${treasury}\n`);

  if (WRITE_MANIFEST) {
    const bad = state.filter((s) => !eq(s.owner, newOwner)).map((s) => `${s.name} owner ${s.owner}`);
    if (!eq(treasury, newTreasury)) bad.push(`treasury ${treasury}`);
    if (bad.length) throw new Error(`not moved yet: ${bad.join('; ')} — manifest left unchanged`);
    m.roles.admin = newOwner;
    m.roles.treasury = newTreasury;
    writeManifest(m);
    console.log('manifest roles.admin / roles.treasury updated (and packages/core/src/deployments.ts regenerated)');
    return;
  }

  // ---- plan
  const plan: Tx[] = [];
  const owner0 = state[0].owner;
  if (CANCEL) {
    for (const s of state) if (s.pending !== zeroAddress) plan.push({ label: `${s.name}: cancel pending ${s.pending}`, to: s.address, fn: 'transferOwnership', args: [zeroAddress], from: s.owner, castSig: '"transferOwnership(address)" 0x0000000000000000000000000000000000000000' });
  } else if (ACCEPT || SAFE_JSON) {
    for (const s of state) {
      if (eq(s.owner, newOwner)) { console.log(`${s.name}: already owned by NEW_OWNER`); continue; }
      if (!eq(s.pending, newOwner)) {
        console.log(`${s.name}: pendingOwner is ${s.pending}, not NEW_OWNER — run --execute first${ACCEPT ? ' (skipped)' : ' (kept in the batch; it reverts until then)'}`);
        if (ACCEPT) continue;
      }
      plan.push({ label: `${s.name}: acceptOwnership()`, to: s.address, fn: 'acceptOwnership', args: [], from: newOwner, castSig: '"acceptOwnership()"' });
    }
  } else {
    if (WITHDRAW || !EXECUTE) {
      const eth = await read<bigint>(router, 'claimable', [treasury]);
      if (eth > 0n) plan.push({ label: `JebiRouter: withdraw() ${formatEther(eth)} ETH of treasury fees (optional, to the old treasury)`, to: router, fn: 'withdraw', args: [], from: treasury, castSig: '"withdraw()"' });
      for (const [sym, t] of Object.entries(FEE_TOKENS)) {
        const amt = await read<bigint>(router, 'claimableToken', [t, treasury]);
        if (amt > 0n) plan.push({ label: `JebiRouter: withdrawToken(${sym}) ${amt} units of treasury fees (optional)`, to: router, fn: 'withdrawToken', args: [t], from: treasury, castSig: `"withdrawToken(address)" ${t}` });
      }
    }
    if (!eq(treasury, newTreasury)) plan.push({ label: `JebiRouter: setTreasury(${newTreasury})`, to: router, fn: 'setTreasury', args: [newTreasury], from: owner0, castSig: `"setTreasury(address)" ${newTreasury}` });
    for (const s of state) {
      if (eq(s.owner, newOwner)) { console.log(`${s.name}: already owned by NEW_OWNER`); continue; }
      if (eq(s.pending, newOwner)) { console.log(`${s.name}: transfer to NEW_OWNER already pending — next: --accept`); continue; }
      plan.push({ label: `${s.name}: transferOwnership(${newOwner})`, to: s.address, fn: 'transferOwnership', args: [newOwner], from: s.owner, castSig: `"transferOwnership(address)" ${newOwner}` });
    }
  }

  const mode = EXECUTE ? 'EXECUTE (step 1, current owner)' : ACCEPT ? 'EXECUTE (step 2, new owner)' : CANCEL ? 'EXECUTE (cancel, current owner)' : 'DRY RUN';
  console.log(`${mode}: ${plan.length} transaction(s)`);
  const keyEnv = ACCEPT || SAFE_JSON ? 'NEW_OWNER_KEY' : 'JEBI_ADMIN_KEY';
  let i = 0;
  for (const t of plan) {
    const data = encodeFunctionData({ abi: ABI, functionName: t.fn as never, args: t.args as never });
    let sim = 'ok';
    try {
      await pub.simulateContract({ account: t.from, address: t.to, abi: ABI, functionName: t.fn as never, args: t.args as never } as never);
    } catch (e) {
      const err = e as Error & { shortMessage?: string; cause?: { data?: { errorName?: string; args?: unknown[] } } };
      const decoded = err.cause?.data?.errorName ? `${err.cause.data.errorName}(${(err.cause.data.args ?? []).join(', ')})` : undefined;
      sim = `REVERTS (${decoded ?? (err.shortMessage ?? err.message).split('\n')[0]})`;
    }
    console.log(`${String(++i).padStart(2)}. ${t.label}`);
    console.log(`    from ${t.from}  to ${t.to}  data ${data}`);
    console.log(`    simulate (eth_call from sender): ${sim}`);
    console.log(`    cast send ${t.to} ${t.castSig} --rpc-url ${RPC} --private-key $${keyEnv}`);
  }

  if (SAFE_JSON) {
    const batch = {
      version: '1.0', chainId: String(m.chainId), createdAt: Date.now(),
      meta: { name: 'JEBI: acceptOwnership', description: `acceptOwnership() on ${plan.length} JEBI contracts`, txBuilderVersion: '1.16.5', createdFromSafeAddress: newOwner, createdFromOwnerAddress: '', checksum: '' },
      transactions: plan.filter((t) => t.fn === 'acceptOwnership').map((t) => ({ to: t.to, value: '0', data: encodeFunctionData({ abi: ABI, functionName: 'acceptOwnership' }), contractMethod: null, contractInputsValues: null })),
    };
    writeFileSync(SAFE_JSON, JSON.stringify(batch, null, 2) + '\n');
    console.log(`\nSafe Transaction Builder batch written to ${SAFE_JSON} (${batch.transactions.length} calls)`);
  }

  if (!EXECUTE && !ACCEPT && !CANCEL) {
    console.log(`\nNothing sent. Next: --execute (JEBI_ADMIN_KEY), then --accept (NEW_OWNER_KEY) or --safe-json=FILE for a Safe, then --write-manifest.`);
    return;
  }
  if (!plan.length) return console.log('nothing to send');

  // ---- send
  const key = process.env[keyEnv] as Hex | undefined;
  if (!key) throw new Error(`${keyEnv} is required for this step`);
  const account = privateKeyToAccount(key);
  if (ACCEPT && !eq(account.address, newOwner)) throw new Error(`${keyEnv} is ${account.address}, not NEW_OWNER`);
  if (ACCEPT && newIsContract) throw new Error('NEW_OWNER is a contract: accept through the Safe (--safe-json), not with a key');
  for (const t of plan) if (!eq(t.from, account.address)) throw new Error(`${t.label} must be sent by ${t.from}, but ${keyEnv} is ${account.address} — nothing sent`);
  const wallet = createWalletClient({ account, chain: giwaSepolia, transport: http(RPC) });
  console.log(`\nsender ${account.address}, balance ${formatEther(await pub.getBalance({ address: account.address }))} ETH`);
  for (const t of plan) {
    const hash = await wallet.writeContract({ address: t.to, abi: ABI, functionName: t.fn as never, args: t.args as never } as never);
    const rc = await pub.waitForTransactionReceipt({ hash });
    console.log(`${t.label}: ${hash} (${rc.status})`);
    if (rc.status !== 'success') throw new Error(`${t.label} reverted — stopping`);
    while ((await pub.getBlockNumber()) < rc.blockNumber) await sleep(1000); // load-balanced RPC
  }
  for (const [name, a] of targets) console.log(`  ${name.padEnd(19)} owner ${await read<Address>(a, 'owner')}  pending ${await read<Address>(a, 'pendingOwner')}`);
  console.log(`  ${'JebiRouter'.padEnd(19)} treasury ${await read<Address>(router, 'treasury')}`);
  console.log(EXECUTE ? '\nStep 1 done. Next: --accept from NEW_OWNER (or the Safe batch).' : ACCEPT ? '\nStep 2 done. Next: --write-manifest, then `status` with the new owner.' : '\nPending transfers cleared.');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
