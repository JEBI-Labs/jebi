/**
 * Read-only status of every current JEBI contract on GIWA Sepolia: owners, pending owners,
 * parameters, balances and deposits, registry counts, names attester config, and (by default)
 * explorer source verification. Compares each fact with contracts/deployments/giwa-sepolia.json
 * and @jebi/core, and exits 1 on any MISMATCH (WARN lines do not fail the run).
 *
 *   pnpm --filter @jebi/contracts status [--no-explorer] [--json]
 *   (= pnpm --dir .. dlx vite-node@3.2.4 contracts/scripts/status.ts)
 *
 * Env: GIWA_RPC (default the public RPC); EXPECT_OWNER (default manifest roles.admin) — the owner
 * every ownable contract must have, e.g. a Safe after an ownership move, before the manifest is
 * updated; EXPECT_TREASURY (default manifest roles.treasury).
 * Sends nothing. Needs no key.
 */
import {
  createPublicClient, http, parseAbi, formatEther, getAddress, zeroAddress, type Address,
} from '../../packages/core/node_modules/viem';
import { giwaSepolia, DOJANG_ATTESTER_IDS, blockRegistry } from '../../packages/core/src/index';
import { readManifest } from './lib/manifest';

const RPC = process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/';
const EXPLORER = 'https://sepolia-explorer.giwa.io';
const NO_EXPLORER = process.argv.includes('--no-explorer');
const AS_JSON = process.argv.includes('--json');

/** Not deployed by this repository (no source here); verified on the explorer; ownerless. */
const JEBI_POST = '0xdE9DeD654716D749F7EE14A613f3083623971c05' as Address;
/** Tokens the fee vault has ever held fees in (router seed: SAE tETH, WETH, Giwater mock USDC). */
const FEE_TOKENS: Record<string, Address> = {
  tETH: '0xb3BdcB95C640518aDbf19C7EC4C210486E8Bd44a',
  WETH: '0x4200000000000000000000000000000000000006',
  USDC: '0xC7aA29e2FcB71c6396650F8Cc76dDA20714A5814',
};
/** Floors used by the web service (JEBI_RELAYER_MIN_BALANCE_WEI / JEBI_PAYMASTER_MIN_DEPOSIT_WEI defaults). */
const RELAYER_FLOOR = 500_000_000_000_000n;
const DEPOSIT_FLOOR = 500_000_000_000_000n;

const OWNABLE = parseAbi([
  'function owner() view returns (address)',
  'function pendingOwner() view returns (address)',
]);
const ROUTER = parseAbi([
  'function feeBps() view returns (uint16)',
  'function creatorShareBps() view returns (uint16)',
  'function MAX_FEE_BPS() view returns (uint16)',
  'function treasury() view returns (address)',
  'function feeVault() view returns (address)',
  'function paused() view returns (bool)',
  'function totalClaimable() view returns (uint256)',
  'function claimable(address) view returns (uint256)',
  'function claimableToken(address token, address account) view returns (uint256)',
]);
const VAULT = parseAbi([
  'function router() view returns (address)',
  'function accounted(address token) view returns (uint256)',
]);
const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)']);
const REGISTRY = parseAbi(['function blockCount(uint8 status) view returns (uint256)']);
const NAMES = parseAbi([
  'function attesterIds() view returns (bytes32[])',
  'function dojangScroll() view returns (address)',
]);
const NFT = parseAbi(['function totalMinted() view returns (uint256)', 'function name() view returns (string)']);
const POST = parseAbi(['function totalSupply() view returns (uint256)', 'function name() view returns (string)']);
const PAYMASTER = parseAbi([
  'function verifyingSigner() view returns (address)',
  'function entryPoint() view returns (address)',
  'function getDeposit() view returns (uint256)',
]);
const ENTRY_POINT = parseAbi([
  'struct DepositInfo { uint256 deposit; bool staked; uint112 stake; uint32 unstakeDelaySec; uint48 withdrawTime; }',
  'function getDepositInfo(address account) view returns (DepositInfo info)',
]);

type Level = 'ok' | 'WARN' | 'MISMATCH';
interface Row { contract: string; item: string; value: string; level: Level; expected?: string }

const rows: Row[] = [];
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
function row(contract: string, item: string, value: unknown, expected?: unknown, level: Level = 'MISMATCH') {
  const v = String(value);
  const ok = expected === undefined || (typeof expected === 'string' ? eq(v, expected) : v === String(expected));
  rows.push({ contract, item, value: v, level: ok ? 'ok' : level, expected: ok || expected === undefined ? undefined : String(expected) });
}
function warn(contract: string, item: string, value: unknown, problem: boolean, note: string) {
  rows.push({ contract, item, value: String(value), level: problem ? 'WARN' : 'ok', expected: problem ? note : undefined });
}
const eth = (v: bigint) => `${formatEther(v)} ETH`;

async function explorerVerified(address: Address): Promise<string> {
  try {
    const res = await fetch(`${EXPLORER}/api/v2/smart-contracts/${address}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return `unknown (HTTP ${res.status})`;
    const j = (await res.json()) as { is_verified?: boolean; is_partially_verified?: boolean; name?: string };
    if (j.is_verified) return j.is_partially_verified ? `partial (${j.name})` : `yes (${j.name})`;
    return 'no';
  } catch (e) {
    return `unknown (${(e as Error).name})`;
  }
}

async function main() {
  const m = readManifest();
  if (!m) throw new Error('no manifest at contracts/deployments/giwa-sepolia.json');
  const c = (n: string) => getAddress(m.contracts[n].address);
  const pub = createPublicClient({ chain: giwaSepolia, transport: http(RPC, { retryCount: 3, timeout: 20_000 }) });
  const read = <T>(address: Address, abi: readonly unknown[], functionName: string, args: unknown[] = []) =>
    pub.readContract({ address, abi: abi as never, functionName: functionName as never, args: args as never }) as Promise<T>;

  const expectOwner = getAddress(process.env.EXPECT_OWNER ?? m.roles.admin);
  const expectTreasury = getAddress(process.env.EXPECT_TREASURY ?? m.roles.treasury);
  const chainId = await pub.getChainId();
  const block = await pub.getBlockNumber();
  row('chain', 'chainId', chainId, m.chainId);

  const router = c('JebiRouter');
  const vault = c('JebiFeeVault');
  const registry = c('JebiRegistry');
  const names = c('JebiNames');
  const nft = c('JebiNFT');
  const paymaster = c('VerifyingPaymaster');
  const entryPoint = getAddress(m.external.entryPoint);
  const paymasterV09 = m.contracts.JebiPaymasterV09 ? c('JebiPaymasterV09') : undefined; // once deployed and recorded

  // Code at every address (manifest + JebiPost).
  const all: [string, Address][] = [...Object.keys(m.contracts).map((n) => [n, c(n)] as [string, Address]), ['JebiPost', JEBI_POST]];
  for (const [n, a] of all) row(n, 'code', (await pub.getCode({ address: a }))?.length ? 'present' : 'NONE', 'present');

  // Ownable2Step contracts.
  for (const [n, a] of [['JebiRouter', router], ['JebiRegistry', registry], ['JebiNames', names], ['VerifyingPaymaster', paymaster],
    ...(paymasterV09 ? [['JebiPaymasterV09', paymasterV09] as const] : [])] as const) {
    row(n, 'owner()', await read<Address>(a, OWNABLE, 'owner'), expectOwner);
    const pending = await read<Address>(a, OWNABLE, 'pendingOwner');
    warn(n, 'pendingOwner()', pending, pending !== zeroAddress, 'a transfer is pending (acceptOwnership or cancel)');
  }

  // JebiRouter.
  const [feeBps, share, maxFee, treasury, feeVault, paused, totalClaimable, routerBal] = await Promise.all([
    read<number>(router, ROUTER, 'feeBps'), read<number>(router, ROUTER, 'creatorShareBps'), read<number>(router, ROUTER, 'MAX_FEE_BPS'),
    read<Address>(router, ROUTER, 'treasury'), read<Address>(router, ROUTER, 'feeVault'), read<boolean>(router, ROUTER, 'paused'),
    read<bigint>(router, ROUTER, 'totalClaimable'), pub.getBalance({ address: router }),
  ]);
  row('JebiRouter', 'feeBps', feeBps, m.config.feeBps);
  row('JebiRouter', 'creatorShareBps', share, m.config.creatorShareBps);
  row('JebiRouter', 'MAX_FEE_BPS', maxFee, 500);
  row('JebiRouter', 'treasury()', treasury, expectTreasury);
  row('JebiRouter', 'feeVault()', feeVault, vault);
  warn('JebiRouter', 'paused()', paused, paused, 'routing is paused (withdrawals still work)');
  row('JebiRouter', 'totalClaimable (ETH owed)', eth(totalClaimable));
  warn('JebiRouter', 'ETH balance', eth(routerBal), routerBal !== totalClaimable, `balance != totalClaimable (${eth(totalClaimable)}): surplus is rescueETH-able`);
  row('JebiRouter', 'claimable(treasury) ETH', eth(await read<bigint>(router, ROUTER, 'claimable', [treasury])));

  // JebiFeeVault.
  row('JebiFeeVault', 'router()', await read<Address>(vault, VAULT, 'router'), router);
  for (const [sym, t] of Object.entries(FEE_TOKENS)) {
    const [acc, bal, tre] = await Promise.all([
      read<bigint>(vault, VAULT, 'accounted', [t]), read<bigint>(t, ERC20, 'balanceOf', [vault]), read<bigint>(router, ROUTER, 'claimableToken', [t, treasury]),
    ]);
    warn('JebiFeeVault', `${sym} accounted / balance / treasury`, `${acc} / ${bal} / ${tre}`, bal < acc, 'balance below accounted (shrinking token?)');
  }

  // JebiRegistry.
  const [proposed, verified, revoked] = await Promise.all([1, 2, 3].map((s) => read<bigint>(registry, REGISTRY, 'blockCount', [s])));
  row('JebiRegistry', 'verified blocks', verified, blockRegistry.blocks.length);
  warn('JebiRegistry', 'proposed (awaiting review)', proposed, proposed > 0n, 'review with verify/reject/remove');
  row('JebiRegistry', 'revoked', revoked);

  // JebiNames.
  const ids = await read<string[]>(names, NAMES, 'attesterIds');
  const want = [...DOJANG_ATTESTER_IDS].map((x) => x.toLowerCase()).sort().join(',');
  row('JebiNames', 'attesterIds', ids.map((x) => x.slice(0, 10) + '…').join(', ') || '(none)',
    ids.map((x) => x.toLowerCase()).sort().join(',') === want ? undefined : DOJANG_ATTESTER_IDS.map((x) => x.slice(0, 10) + '…').join(', '));
  row('JebiNames', 'dojangScroll', await read<Address>(names, NAMES, 'dojangScroll'), m.external.dojangScroll);

  // Ownerless samples.
  row('JebiNFT', 'name / totalMinted', `${await read<string>(nft, NFT, 'name')} / ${await read<bigint>(nft, NFT, 'totalMinted')}`);
  row('JebiPost', 'name / totalSupply', `${await read<string>(JEBI_POST, POST, 'name')} / ${await read<bigint>(JEBI_POST, POST, 'totalSupply')}`);

  // Paymasters + their EntryPoints.
  const paymasters: [string, Address, Address, string][] = [['VerifyingPaymaster', paymaster, entryPoint, m.roles.paymasterSigner]];
  if (paymasterV09) paymasters.push(['JebiPaymasterV09', paymasterV09, getAddress(m.external.entryPointV09), String(m.contracts.JebiPaymasterV09.constructorArgs[1])]);
  for (const [n, pm, ep, signer] of paymasters) {
    row(n, 'verifyingSigner', await read<Address>(pm, PAYMASTER, 'verifyingSigner'), signer);
    row(n, 'entryPoint', await read<Address>(pm, PAYMASTER, 'entryPoint'), ep);
    const info = await read<{ deposit: bigint; staked: boolean; stake: bigint; unstakeDelaySec: number; withdrawTime: number }>(ep, ENTRY_POINT, 'getDepositInfo', [pm]);
    warn(n, 'EntryPoint deposit', eth(info.deposit), info.deposit < DEPOSIT_FLOOR, `below ${eth(DEPOSIT_FLOOR)}: the server stops signing`);
    row(n, 'stake / staked / unstakeDelay / withdrawTime', `${eth(info.stake)} / ${info.staked} / ${info.unstakeDelaySec}s / ${info.withdrawTime}`);
  }

  // Roles.
  row('roles', 'admin balance', `${eth(await pub.getBalance({ address: getAddress(m.roles.admin) }))} (${m.roles.admin})`);
  if (m.roles.relayer) {
    const rb = await pub.getBalance({ address: getAddress(m.roles.relayer) });
    warn('roles', 'relayer balance', `${eth(rb)} (${m.roles.relayer})`, rb < RELAYER_FLOOR, `below ${eth(RELAYER_FLOOR)}: sponsorship pauses`);
  }
  row('roles', 'paymaster signer', `${m.roles.paymasterSigner} (signs off chain, holds no funds)`);

  // Explorer source verification.
  if (!NO_EXPLORER) {
    for (const [n, a] of all) {
      const v = await explorerVerified(a);
      const recorded = n === 'JebiPost' ? true : !!m.contracts[n]?.verifiedSource;
      const yes = v.startsWith('yes');
      const [level, note]: [Level, string | undefined] =
        v.startsWith('unknown') ? ['WARN', 'explorer did not answer']
        : yes !== recorded ? ['MISMATCH', `manifest verifiedSource says ${recorded ? 'verified' : 'not verified'}`]
        : yes ? ['ok', undefined] : ['WARN', 'source not verified yet (docs/handover/02-contracts.md)'];
      rows.push({ contract: n, item: 'explorer source verified', value: v, level, expected: note });
    }
  }

  const bad = rows.filter((r) => r.level === 'MISMATCH').length;
  const warns = rows.filter((r) => r.level === 'WARN').length;
  if (AS_JSON) {
    console.log(JSON.stringify({ block: Number(block), rpc: RPC, expectOwner, expectTreasury, mismatches: bad, warnings: warns, rows }, null, 2));
  } else {
    console.log(`GIWA Sepolia (chain ${chainId}) at block ${block} via ${RPC}`);
    console.log(`expected owner ${expectOwner}${process.env.EXPECT_OWNER ? ' (EXPECT_OWNER)' : ' (manifest roles.admin)'}; expected treasury ${expectTreasury}\n`);
    let last = '';
    for (const r of rows) {
      const head = r.contract === last ? '' : r.contract;
      last = r.contract;
      const tag = r.level === 'ok' ? 'ok      ' : r.level.padEnd(8);
      console.log(`${tag} ${head.padEnd(19)} ${r.item.padEnd(44)} ${r.value}${r.expected ? `   <- ${r.expected}` : ''}`);
    }
    console.log(`\n${bad} mismatch(es), ${warns} warning(s)`);
  }
  process.exit(bad ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
