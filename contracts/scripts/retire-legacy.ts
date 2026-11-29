/**
 * Retires the legacy JEBI contracts on GIWA Sepolia. Run with the OLD owner key (the public demo
 * key, 0x0a13…5A75):
 *
 *   OLD_OWNER_KEY=0x… pnpm --filter @jebi/contracts retire-legacy [--dry-run] [--only=fees,targets,paymaster]
 *
 * Safe and idempotent; every step is skipped when there is nothing to do:
 *  1. JebiRouter (V1) and JebiRouterV2: withdraw the treasury's ETH and token fees to the old
 *     owner, then disallow every target that is still allowed, so neither router can route again.
 *  2. VerifyingPaymaster (V1): withdraw its whole EntryPoint deposit to the old owner.
 *  3. JebiRegistry (V1): nothing is sent. It stays on chain, read-only history; its owner is the
 *     public key, so its marks must not be trusted (the app reads only the new registry).
 * Nothing is revoked or transferred. Creators' own fee balances on V2 stay withdrawable by them.
 */
import {
  createPublicClient, createWalletClient, http, parseAbi, formatEther, type Hex, type Address,
} from '../../packages/core/node_modules/viem';
import { privateKeyToAccount } from '../../packages/core/node_modules/viem/accounts';
import { giwaSepolia } from '../../packages/core/src/chain';

const RPC = process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/';
const DRY = process.argv.includes('--dry-run');
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const step = (name: 'fees' | 'targets' | 'paymaster') => !ONLY || ONLY.includes(name);

const V1 = '0x3842B4065D9aE77EC5A79Cd6A0B9437165BeE947' as Address;
const V2 = '0x752Ca93f6F5EfC7B9465322D5d167a4AEb96094b' as Address;
const PAYMASTER = '0xaEA41Ae820ef9d1e93d37EDfD42467D1732199f7' as Address;
const REGISTRY = '0x0Ba200a06F1f4EB55344A6C7983BBdC9a36447ee' as Address;
const ENTRY_POINT = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108' as Address;
// Every target ever allowed on the legacy routers (docs/contracts.md, legacy section).
const TARGETS: Record<string, Address[]> = {
  [V1]: ['0x0B21C2A18b935cD4Bd478852b5d76C76D9b14629'],
  [V2]: [
    '0x0B21C2A18b935cD4Bd478852b5d76C76D9b14629', // JebiNFT (V1)
    '0xA238FeaC00c5C1e9fB62444A10c5eD353Ce49080', // SAE launchpad
    '0xBAC1354aF930D0721eb57c7DF2D5C9E8370f9f1A', // Giwater earnUSD
    '0x28ba204D436bEd962c97a14688137DA04d5451dE', // Ammora DXGT curve
  ],
};
const FEE_TOKENS: Address[] = [
  '0xb3BdcB95C640518aDbf19C7EC4C210486E8Bd44a', // SAE tETH
  '0x4200000000000000000000000000000000000006', // WETH
  '0xC7aA29e2FcB71c6396650F8Cc76dDA20714A5814', // Giwater mock USDC
];

const ROUTER_ABI = parseAbi([
  'function owner() view returns (address)',
  'function treasury() view returns (address)',
  'function claimable(address) view returns (uint256)',
  'function claimableToken(address,address) view returns (uint256)',
  'function allowedTarget(address) view returns (bool)',
  'function withdraw()',
  'function withdrawToken(address)',
  'function setTargets(address[] targets, bool allowed)',
]);
const PM_ABI = parseAbi(['function owner() view returns (address)', 'function withdrawTo(address withdrawAddress, uint256 amount)']);
const EP_ABI = parseAbi(['function balanceOf(address) view returns (uint256)']);
const REG_ABI = parseAbi(['function owner() view returns (address)', 'function blockCount() view returns (uint256)']);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const key = process.env.OLD_OWNER_KEY as Hex | undefined;
  if (!key) throw new Error('OLD_OWNER_KEY is required');
  const account = privateKeyToAccount(key);
  const pub = createPublicClient({ chain: giwaSepolia, transport: http(RPC) });
  const wallet = createWalletClient({ account, chain: giwaSepolia, transport: http(RPC) });
  const send = async (label: string, args: Parameters<typeof wallet.writeContract>[0]) => {
    if (DRY) return console.log(`[dry-run] ${label}`);
    const hash = await wallet.writeContract(args);
    const rc = await pub.waitForTransactionReceipt({ hash });
    console.log(`${label}: ${hash} (${rc.status})`);
    if (rc.status !== 'success') throw new Error(`${label} reverted`);
    // Load-balanced RPC: wait until reads see this block.
    while ((await pub.getBlockNumber()) < rc.blockNumber) await sleep(1000);
  };
  console.log(`old owner ${account.address}, balance ${formatEther(await pub.getBalance({ address: account.address }))} ETH${DRY ? ' (dry run)' : ''}`);

  for (const router of [V1, V2]) {
    const name = router === V1 ? 'JebiRouter V1' : 'JebiRouterV2';
    const owner = await pub.readContract({ address: router, abi: ROUTER_ABI, functionName: 'owner' });
    const treasury = await pub.readContract({ address: router, abi: ROUTER_ABI, functionName: 'treasury' });
    if (owner.toLowerCase() !== account.address.toLowerCase()) { console.log(`${name}: owner is ${owner}, not this key — skipped`); continue; }
    if (step('fees') && treasury.toLowerCase() === account.address.toLowerCase()) {
      const eth = await pub.readContract({ address: router, abi: ROUTER_ABI, functionName: 'claimable', args: [account.address] });
      if (eth > 0n) await send(`${name}: withdraw ${formatEther(eth)} ETH`, { address: router, abi: ROUTER_ABI, functionName: 'withdraw' } as never);
      if (router === V2) {
        for (const t of FEE_TOKENS) {
          const amt = await pub.readContract({ address: router, abi: ROUTER_ABI, functionName: 'claimableToken', args: [t, account.address] });
          if (amt > 0n) await send(`${name}: withdrawToken ${t} (${amt})`, { address: router, abi: ROUTER_ABI, functionName: 'withdrawToken', args: [t] } as never);
        }
      }
    }
    if (!step('targets')) continue;
    const still: Address[] = [];
    for (const t of TARGETS[router]) if (await pub.readContract({ address: router, abi: ROUTER_ABI, functionName: 'allowedTarget', args: [t] })) still.push(t);
    if (still.length) await send(`${name}: disallow ${still.length} target(s)`, { address: router, abi: ROUTER_ABI, functionName: 'setTargets', args: [still, false] } as never);
    else console.log(`${name}: no target allowed — cannot route`);
  }

  const pmOwner = await pub.readContract({ address: PAYMASTER, abi: PM_ABI, functionName: 'owner' });
  const deposit = await pub.readContract({ address: ENTRY_POINT, abi: EP_ABI, functionName: 'balanceOf', args: [PAYMASTER] });
  if (!step('paymaster')) console.log('VerifyingPaymaster V1: skipped (--only)');
  else if (pmOwner.toLowerCase() !== account.address.toLowerCase()) console.log(`VerifyingPaymaster V1: owner is ${pmOwner} — skipped`);
  else if (deposit > 0n) await send(`VerifyingPaymaster V1: withdrawTo(owner, ${formatEther(deposit)} ETH)`, { address: PAYMASTER, abi: PM_ABI, functionName: 'withdrawTo', args: [account.address, deposit] } as never);
  else console.log('VerifyingPaymaster V1: deposit is 0');

  const regOwner = await pub.readContract({ address: REGISTRY, abi: REG_ABI, functionName: 'owner' });
  console.log(`JebiRegistry V1 ${REGISTRY}: left read-only (owner ${regOwner}; ${await pub.readContract({ address: REGISTRY, abi: REG_ABI, functionName: 'blockCount' })} entries). No transaction.`);
  console.log(`old owner balance now ${formatEther(await pub.getBalance({ address: account.address }))} ETH`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
