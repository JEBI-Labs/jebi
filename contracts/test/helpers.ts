import { ethers, network } from 'hardhat';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
export const EP = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108';
export const ENTRY_POINT_FQN = 'test-contracts/vendor/account-abstraction/core/EntryPoint.sol:EntryPoint';

export const sel = (iface: { getFunction(n: string): { selector: string } | null }, name: string) => iface.getFunction(name)!.selector;

/** Mirrors JebiRouter._feeUp: the token fee, rounded up. */
export const feeUp = (amount: bigint, bps: bigint) => (amount === 0n || bps === 0n ? 0n : (amount * bps + 9999n) / 10000n);
/** Mirrors JebiRouter.quote: the ETH fee on top, rounded down. */
export const ethFee = (amount: bigint, bps: bigint) => (amount * bps) / 10000n;
/** Mirrors _ethSplit: the most fee a msg.value of `value` carries. */
export const ethMaxFee = (value: bigint, bps: bigint) => (value * bps) / (10000n + bps);

/** Allows every named function of `contract` on `router`. */
export async function allow(router: any, contract: any, names: string[]) {
  const addr = await contract.getAddress();
  await (await router.setCalls(names.map(() => addr), names.map((n) => sel(contract.interface, n)), true)).wait();
}

/** Installs the real Permit2 runtime bytecode at its canonical address. */
export async function installPermit2() {
  const code = readFileSync(join(__dirname, 'fixtures', 'permit2.runtime.hex'), 'utf8').trim();
  await network.provider.send('hardhat_setCode', [PERMIT2, code]);
}

export async function signPermit2(owner: any, spender: string, token: string, amount: bigint, nonce: bigint, deadline: bigint) {
  const { chainId } = await ethers.provider.getNetwork();
  return owner.signTypedData(
    { name: 'Permit2', chainId, verifyingContract: PERMIT2 },
    {
      PermitTransferFrom: [
        { name: 'permitted', type: 'TokenPermissions' },
        { name: 'spender', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
      TokenPermissions: [
        { name: 'token', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ],
    },
    { permitted: { token, amount }, spender, nonce, deadline },
  );
}

/** The router with a MockTokenTarget allowed for its token-spending functions, and some tokens. */
export async function tokenFixture(feeBps = 100n, shareBps = 7000n) {
  const [owner, treasury, creator, alice, bob, attacker] = await ethers.getSigners();
  const router = await (await ethers.getContractFactory('JebiRouter')).deploy(owner.address, treasury.address, feeBps, shareBps);
  const routerAddr = await router.getAddress();
  const vaultAddr = await router.feeVault();
  const target = await (await ethers.getContractFactory('MockTokenTarget')).deploy();
  const targetAddr = await target.getAddress();
  await allow(router, target, ['buy', 'buyFor', 'buyNoReturn', 'buyWithEthRefund', 'steal', 'fail']);
  const T = await ethers.getContractFactory('MockERC20');
  const usdc = await T.deploy('USD Coin', 'USDC', 6);
  const wbtc = await T.deploy('Wrapped BTC', 'WBTC', 8);
  const weth = await T.deploy('Wrapped Ether', 'WETH', 18);
  const out = await T.deploy('Launch Token', 'OUT', 18);
  return { router, routerAddr, vaultAddr, target, targetAddr, usdc, wbtc, weth, out, T, owner, treasury, creator, alice, bob, attacker, feeBps, shareBps };
}
