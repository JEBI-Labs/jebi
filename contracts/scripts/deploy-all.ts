/**
 * Deploys (or resumes deploying) the JEBI contract set on GIWA Sepolia and records it in
 * contracts/deployments/giwa-sepolia.json (+ packages/core/src/deployments.ts). Idempotent: a
 * contract already in the manifest with code on chain is skipped; its owner is checked.
 *
 *   ADMIN=0x… TREASURY=0x… PAYMASTER_SIGNER=0x… [JEBI_ADMIN_KEY=0x…] \
 *   [PAYMASTER_DEPOSIT=0.002] [FUND_ADMIN=0.0015] [RELAYER=0x… FUND_RELAYER=0.003] \
 *     DEPLOYER_KEY=0x… pnpm --filter @jebi/contracts deploy:all
 *
 * - ADMIN, TREASURY and PAYMASTER_SIGNER are REQUIRED; nothing ever defaults to the deployer.
 * - The deployer (DEPLOYER_KEY) only pays gas. Owners and the treasury are constructor arguments.
 * - VerifyingPaymaster (vendored, unmodified) makes msg.sender its owner, so it is deployed FROM the
 *   admin key (JEBI_ADMIN_KEY, whose address must equal ADMIN) — the admin owns it from block one.
 * - PAYMASTER_DEPOSIT / FUND_ADMIN / FUND_RELAYER top the balance up to that many ETH, from the
 *   deployer. Aborts if the deployer would drop under MIN_LEFT (0.002 ETH).
 * Owner-only configuration (allowed calls, registry entries, attester ids) is `configure`, sent
 * from the admin key.
 */
import { ethers, config } from 'hardhat';
import { readManifest, writeManifest, explorerCodeUrl, type Manifest } from './lib/manifest';

const ENTRY_POINT_V08 = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108';
const DOJANG_SCROLL = '0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9';
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const SIMPLE_7702_ACCOUNT = '0xe6Cae83BdE06E4c305530e199D7217f42808555B';
const FEE_BPS = 100; // 1% of what the target spends
const CREATOR_SHARE_BPS = 7000; // creator keeps 70% of the fee
const MIN_LEFT = ethers.parseEther('0.002');
type Signer = Awaited<ReturnType<typeof ethers.getSigners>>[number] | InstanceType<typeof ethers.Wallet>;

const LEGACY = {
  'JebiRouter (V1)': { address: '0x3842B4065D9aE77EC5A79Cd6A0B9437165BeE947', note: 'ETH router, retired 2026-11-29; owner = public demo key' },
  JebiRouterV2: { address: '0x752Ca93f6F5EfC7B9465322D5d167a4AEb96094b', note: 'token router, retired 2026-11-29; owner = public demo key' },
  'JebiFeeVault (V2)': { address: '0xC6D8Ba1BA48d58e4ba9b46Fd801e1887b6453ddC', note: 'fee vault of JebiRouterV2; creators can still withdrawToken through V2' },
  'JebiRegistry (V1)': { address: '0x0Ba200a06F1f4EB55344A6C7983BBdC9a36447ee', note: 'left read-only; owner = public demo key, do not trust its marks' },
  'JebiNames (demo)': { address: '0x5Cd191D81F460D08247CD96722148C0D29D1BC91', note: 'EAS-attestation registrar, gate bypassable (NAMES-01)' },
  'JebiNFT (V1)': { address: '0x0B21C2A18b935cD4Bd478852b5d76C76D9b14629', note: '_safeMint sample NFT (web audit S-1)' },
  'VerifyingPaymaster (V1)': { address: '0xaEA41Ae820ef9d1e93d37EDfD42467D1732199f7', note: 'owner = public demo key; signer key exposed; deposit withdrawn' },
};

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v || !ethers.isAddress(v)) throw new Error(`${name} (an address) is required — refusing to default it`);
  return ethers.getAddress(v);
}

async function waitForCode(address: string) {
  // GIWA's RPC is load-balanced: "latest" may lag the node that mined the deploy.
  for (let i = 0; i < 60 && (await ethers.provider.getCode(address)) === '0x'; i++) await new Promise((r) => setTimeout(r, 1000));
}

async function main() {
  const admin = need('ADMIN');
  const treasury = need('TREASURY');
  const paymasterSigner = need('PAYMASTER_SIGNER');
  const [deployer] = await ethers.getSigners();
  const { chainId } = await ethers.provider.getNetwork();
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`deployer ${deployer.address} balance ${ethers.formatEther(balance)} ETH; admin ${admin}; treasury ${treasury}; signer ${paymasterSigner}`);
  if (balance < MIN_LEFT) throw new Error('deployer is under the 0.002 ETH floor — aborting');

  const s = config.solidity as { compilers: { version: string; settings: { evmVersion: string; optimizer: { enabled: boolean; runs: number }; viaIR?: boolean } }[] };
  const c0 = s.compilers[0];
  const m: Manifest = readManifest() ?? {
    network: 'giwaSepolia',
    chainId: Number(chainId),
    compiler: { solc: c0.version, evmVersion: c0.settings.evmVersion, optimizer: c0.settings.optimizer, viaIR: !!c0.settings.viaIR, openzeppelin: require('@openzeppelin/contracts/package.json').version },
    roles: { admin, treasury, paymasterSigner },
    external: { entryPoint: ENTRY_POINT_V08, dojangScroll: DOJANG_SCROLL, permit2: PERMIT2, simple7702Account: SIMPLE_7702_ACCOUNT },
    config: { feeBps: FEE_BPS, creatorShareBps: CREATOR_SHARE_BPS },
    contracts: {},
    legacy: LEGACY,
  };
  if (m.roles.admin !== admin || m.roles.treasury !== treasury || m.roles.paymasterSigner !== paymasterSigner) {
    throw new Error('ADMIN / TREASURY / PAYMASTER_SIGNER differ from the manifest — refusing to mix two deployments');
  }
  if (process.env.RELAYER) m.roles.relayer = need('RELAYER');
  m.legacy = { ...LEGACY, ...m.legacy };

  async function deploy(name: string, artifact: string, args: unknown[], from: Signer = deployer) {
    const prev = m.contracts[name];
    if (prev && (await ethers.provider.getCode(prev.address)) !== '0x') {
      console.log(`${name.padEnd(18)} ${prev.address} (already deployed)`);
      return prev.address;
    }
    const factory = await ethers.getContractFactory(artifact, from);
    const contract = await factory.deploy(...args);
    const tx = contract.deploymentTransaction()!;
    const rc = await tx.wait();
    const address = await contract.getAddress();
    await waitForCode(address);
    m.contracts[name] = {
      address, constructorArgs: args, deployTx: tx.hash, block: rc?.blockNumber ?? null, deployer: await from.getAddress(),
      verifiedSource: null, artifact,
    };
    writeManifest(m);
    console.log(`${name.padEnd(18)} ${address} tx ${tx.hash}`);
    return address;
  }

  await deploy('JebiNFT', 'contracts/JebiNFT.sol:JebiNFT', []);
  const router = await deploy('JebiRouter', 'contracts/JebiRouter.sol:JebiRouter', [admin, treasury, FEE_BPS, CREATOR_SHARE_BPS]);
  if (!m.contracts.JebiFeeVault) {
    const r = await ethers.getContractAt('JebiRouter', router);
    const vault = await r.feeVault({ blockTag: m.contracts.JebiRouter.block ?? 'latest' });
    m.contracts.JebiFeeVault = {
      address: vault, constructorArgs: [], deployTx: m.contracts.JebiRouter.deployTx, block: m.contracts.JebiRouter.block,
      deployer: router, verifiedSource: null, createdBy: 'JebiRouter', artifact: 'contracts/JebiRouter.sol:JebiFeeVault',
    };
    writeManifest(m);
    console.log(`${'JebiFeeVault'.padEnd(18)} ${vault} (created by the router)`);
  }
  await deploy('JebiRegistry', 'contracts/JebiRegistry.sol:JebiRegistry', [admin]);
  await deploy('JebiNames', 'contracts/JebiNames.sol:JebiNames', [DOJANG_SCROLL, admin]);

  if (!m.contracts.VerifyingPaymaster || (await ethers.provider.getCode(m.contracts.VerifyingPaymaster.address)) === '0x') {
    const key = process.env.JEBI_ADMIN_KEY;
    if (!key) throw new Error('JEBI_ADMIN_KEY is required to deploy the paymaster (it is owned by its deployer)');
    const adminSigner = new ethers.Wallet(key, ethers.provider);
    if (adminSigner.address !== admin) throw new Error('JEBI_ADMIN_KEY does not belong to ADMIN');
    const adminBal = await ethers.provider.getBalance(admin);
    if (adminBal < ethers.parseEther('0.00005')) {
      const rc = await (await deployer.sendTransaction({ to: admin, value: ethers.parseEther('0.0002') })).wait();
      console.log('funded admin with 0.0002 ETH for the paymaster deploy, tx', rc?.hash);
    }
    await deploy('VerifyingPaymaster', 'contracts/vendor/account-abstraction/samples/VerifyingPaymaster.sol:VerifyingPaymaster', [ENTRY_POINT_V08, paymasterSigner], adminSigner);
  } else {
    console.log(`${'VerifyingPaymaster'.padEnd(18)} ${m.contracts.VerifyingPaymaster.address} (already deployed)`);
  }

  // Owner checks: every owned contract must be owned by ADMIN.
  const ownable = new ethers.Interface(['function owner() view returns (address)', 'function treasury() view returns (address)']);
  for (const name of ['JebiRouter', 'JebiRegistry', 'JebiNames', 'VerifyingPaymaster']) {
    const o = new ethers.Contract(m.contracts[name].address, ownable, ethers.provider);
    const owner = await o.owner({ blockTag: 'latest' });
    if (owner !== admin) throw new Error(`${name} owner is ${owner}, expected ${admin}`);
  }

  // Top-ups, each to a target balance, never below the deployer floor.
  const topUp = async (label: string, to: string, targetEth: string | undefined, current: bigint, send: (v: bigint) => Promise<string | undefined>) => {
    if (!targetEth) return;
    const want = ethers.parseEther(targetEth);
    if (current >= want) return console.log(`${label}: ${ethers.formatEther(current)} ETH (>= ${targetEth}, nothing to do)`);
    const v = want - current;
    const left = (await ethers.provider.getBalance(deployer.address)) - v;
    if (left < MIN_LEFT) throw new Error(`${label}: sending ${ethers.formatEther(v)} would leave the deployer under 0.002 ETH — aborting`);
    console.log(`${label}: +${ethers.formatEther(v)} ETH to ${to}, tx`, await send(v));
  };
  const ep = new ethers.Contract(ENTRY_POINT_V08, ['function balanceOf(address) view returns (uint256)', 'function depositTo(address) payable'], deployer);
  const pm = m.contracts.VerifyingPaymaster.address;
  await topUp('paymaster deposit', pm, process.env.PAYMASTER_DEPOSIT, await ep.balanceOf(pm), async (v) => (await (await ep.depositTo(pm, { value: v })).wait())?.hash);
  await topUp('admin', admin, process.env.FUND_ADMIN, await ethers.provider.getBalance(admin), async (v) => (await (await deployer.sendTransaction({ to: admin, value: v })).wait())?.hash);
  if (m.roles.relayer) {
    const rl = m.roles.relayer;
    await topUp('relayer', rl, process.env.FUND_RELAYER, await ethers.provider.getBalance(rl), async (v) => (await (await deployer.sendTransaction({ to: rl, value: v })).wait())?.hash);
  }
  writeManifest(m);
  console.log('manifest written; deployer balance', ethers.formatEther(await ethers.provider.getBalance(deployer.address)), 'ETH');
  for (const [k, v] of Object.entries(m.contracts)) if (!v.verifiedSource) console.log(`  not yet verified: ${k} ${explorerCodeUrl(v.address)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
