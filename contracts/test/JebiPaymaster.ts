import { expect } from 'chai';
import { ethers, network } from 'hardhat';

// VerifyingPaymaster (eth-infinitism v0.7 sample on the v0.8 core) against a local EntryPoint v0.8
// placed at the canonical address, with an EOA running Simple7702Account code (as after EIP-7702
// delegation). Proves: a JEBI-signed op is paid from the paymaster deposit and the account pays 0;
// a wrong signer or an expired window is refused; owner controls.
const EP = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108';

const u128 = (v: bigint) => ethers.zeroPadValue(ethers.toBeHex(v), 16);

async function fixture() {
  const [deployer, bundler, other] = await ethers.getSigners();
  const local = await (await ethers.getContractFactory('test-contracts/vendor/account-abstraction/core/EntryPoint.sol:EntryPoint')).deploy();
  await network.provider.send('hardhat_setCode', [EP, await ethers.provider.getCode(await local.getAddress())]);
  const ep = await ethers.getContractAt('test-contracts/vendor/account-abstraction/core/EntryPoint.sol:EntryPoint', EP);
  const signer = ethers.Wallet.createRandom();
  const pm = await (await ethers.getContractFactory('VerifyingPaymaster')).deploy(EP, signer.address);
  await (await pm.deposit({ value: ethers.parseEther('1') })).wait();
  // An EOA "delegated" to Simple7702Account: its own key signs, its code is the account.
  const user = ethers.Wallet.createRandom();
  const acct = await (await ethers.getContractFactory('Simple7702Account')).deploy();
  await network.provider.send('hardhat_setCode', [user.address, await ethers.provider.getCode(await acct.getAddress())]);
  const nft = await (await ethers.getContractFactory('JebiNFT')).deploy();
  return { deployer, bundler, other, ep, pm, signer, user, nft };
}

type F = Awaited<ReturnType<typeof fixture>>;

async function buildOp(f: F, opts: { pmSigner?: ethers.Wallet; validUntil?: number; validAfter?: number } = {}) {
  const account = await ethers.getContractAt('Simple7702Account', f.user.address);
  const mint = f.nft.interface.encodeFunctionData('mint', [f.user.address]);
  const callData = account.interface.encodeFunctionData('execute', [await f.nft.getAddress(), 0, mint]);
  const now = (await ethers.provider.getBlock('latest'))!.timestamp;
  const validUntil = opts.validUntil ?? now + 600;
  const validAfter = opts.validAfter ?? 0;
  const pmAddr = await f.pm.getAddress();
  const op = {
    sender: f.user.address,
    nonce: await f.ep.getNonce(f.user.address, 0),
    initCode: '0x',
    callData,
    accountGasLimits: ethers.concat([u128(300_000n), u128(300_000n)]),
    preVerificationGas: 60_000n,
    gasFees: ethers.concat([u128(1_000_000_000n), u128(2_000_000_000n)]),
    paymasterAndData: ethers.concat([pmAddr, u128(100_000n), u128(0n), ethers.AbiCoder.defaultAbiCoder().encode(['uint48', 'uint48'], [validUntil, validAfter])]),
    signature: '0x',
  };
  const hash = await f.pm.getHash(op, validUntil, validAfter);
  const pmSig = await (opts.pmSigner ?? f.signer).signMessage(ethers.getBytes(hash));
  op.paymasterAndData = ethers.concat([op.paymasterAndData, pmSig]);
  const userOpHash = await f.ep.getUserOpHash(op);
  op.signature = f.user.signingKey.sign(userOpHash).serialized;
  return op;
}

describe('JebiPaymaster (VerifyingPaymaster on EntryPoint v0.8)', () => {
  it('pays for a JEBI-signed op: the account has 0 ETH, the NFT is minted, the deposit drops', async () => {
    const f = await fixture();
    expect(await ethers.provider.getBalance(f.user.address)).to.equal(0n);
    const before = await f.pm.getDeposit();
    const op = await buildOp(f);
    await expect(f.ep.connect(f.bundler).handleOps([op], f.bundler.address)).to.emit(f.ep, 'UserOperationEvent');
    expect(await f.nft.ownerOf(1)).to.equal(f.user.address);
    expect(await ethers.provider.getBalance(f.user.address)).to.equal(0n);
    expect(await f.pm.getDeposit()).to.be.lessThan(before);
  });

  it('refuses an op signed by anyone but the verifying signer (AA34)', async () => {
    const f = await fixture();
    const op = await buildOp(f, { pmSigner: ethers.Wallet.createRandom() });
    await expect(f.ep.handleOps([op], f.bundler.address)).to.be.revertedWithCustomError(f.ep, 'FailedOp').withArgs(0, 'AA34 signature error');
  });

  it('refuses an expired sponsorship window (AA32)', async () => {
    const f = await fixture();
    const now = (await ethers.provider.getBlock('latest'))!.timestamp;
    const op = await buildOp(f, { validUntil: now - 1 });
    await expect(f.ep.handleOps([op], f.bundler.address)).to.be.revertedWithCustomError(f.ep, 'FailedOp').withArgs(0, 'AA32 paymaster expired or not due');
  });

  it('is owned by its deployer (JEBI deploys it from the admin key); Ownable2Step; only the owner withdraws the deposit', async () => {
    const f = await fixture();
    expect(await f.pm.owner()).to.equal(f.deployer.address);
    expect(await f.pm.verifyingSigner()).to.equal(f.signer.address);
    await expect(f.pm.connect(f.other).withdrawTo(f.other.address, 1n)).to.be.reverted;
    await (await f.pm.withdrawTo(f.other.address, 1n)).wait();
    await (await f.pm.transferOwnership(f.other.address)).wait();
    expect(await f.pm.owner()).to.equal(f.deployer.address); // two-step: pending until accepted
    await (await f.pm.connect(f.other).acceptOwnership()).wait();
    expect(await f.pm.owner()).to.equal(f.other.address);
    await expect(f.pm.withdrawTo(f.deployer.address, 1n)).to.be.reverted;
  });
});
