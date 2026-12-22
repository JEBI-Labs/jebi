import { expect } from 'chai';
import { ethers, network } from 'hardhat';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSoftwarePasskey, type SoftwarePasskey } from '../scripts/lib/software-passkey';

// JebiPaymasterV09 against the REAL EntryPoint v0.9, SenderCreator, GIWASmartAccountFactory and
// GIWASmartAccount: their runtime bytecode, read from GIWA Sepolia, is installed at the same addresses.
// The accounts are passkey accounts (a software P-256 key made per test).
const live = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'entrypoint-v09.runtime.json'), 'utf8')) as {
  contracts: Record<string, { address: string; codeHash: string; code: string }>;
};
const EP = live.contracts.EntryPointV09.address;
const FACTORY = live.contracts.GIWASmartAccountFactory.address;
const MAGIC = '0x22e325a297439656';
const FQN = 'contracts/JebiPaymasterV09.sol:JebiPaymasterV09';
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n; // secp256k1

const OP = '(address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,bytes signature)';
const EP_ABI = [
  `function handleOps(${OP}[] ops, address beneficiary)`,
  `function getUserOpHash(${OP} op) view returns (bytes32)`,
  'function getNonce(address sender, uint192 key) view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function depositTo(address account) payable',
  'event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)',
  'error FailedOp(uint256 opIndex, string reason)',
  'error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)',
];
const FACTORY_ABI = ['function createAccount(bytes[] owners, uint256 nonce) returns (address)', 'function getAddress(bytes[] owners, uint256 nonce) view returns (address)'];
const ACCOUNT_ABI = ['function execute(address target, uint256 value, bytes data)'];
const coder = ethers.AbiCoder.defaultAbiCoder();
const u128 = (v: bigint) => ethers.zeroPadValue(ethers.toBeHex(v), 16);

async function fixture() {
  for (const c of Object.values(live.contracts)) {
    expect(ethers.keccak256(c.code)).to.equal(c.codeHash);
    await network.provider.send('hardhat_setCode', [c.address, c.code]);
  }
  const [deployer, bundler, admin, other] = await ethers.getSigners();
  const ep = new ethers.Contract(EP, EP_ABI, deployer);
  const factory = new ethers.Contract(FACTORY, FACTORY_ABI, deployer);
  const signer = ethers.Wallet.createRandom();
  const pm = await (await ethers.getContractFactory(FQN)).deploy(EP, signer.address, admin.address) as any;
  await (await pm.deposit({ value: ethers.parseEther('1') })).wait();
  const nft = await (await ethers.getContractFactory('JebiNFT')).deploy() as any;
  const passkey = createSoftwarePasskey();
  const owners = [ethers.concat([passkey.x, passkey.y])];
  const account = await factory.getFunction('getAddress')(owners, 0n) as string;
  return { deployer, bundler, admin, other, ep, factory, signer, pm, nft, passkey, owners, account };
}
type F = Awaited<ReturnType<typeof fixture>>;

const passkeySignature = (key: SoftwarePasskey, hash: string) => {
  const a = key.sign(hash as `0x${string}`);
  const auth = coder.encode(['tuple(bytes,string,uint256,uint256,bytes32,bytes32)'], [[a.authenticatorData, a.clientDataJSON, a.challengeIndex, a.typeIndex, a.r, a.s]]);
  return coder.encode(['tuple(uint256,bytes)'], [[0n, auth]]);
};

interface Opts { pmSigner?: { signMessage(m: Uint8Array): Promise<string> }; validUntil?: number; deployed?: boolean; tail?: (sig: string) => string; window?: string }

async function buildOp(f: F, o: Opts = {}) {
  const now = (await ethers.provider.getBlock('latest'))!.timestamp;
  const validUntil = o.validUntil ?? now + 120;
  const window = o.window ?? coder.encode(['uint48', 'uint48'], [validUntil, 0]);
  const mint = f.nft.interface.encodeFunctionData('mint', [f.account]);
  const op = {
    sender: f.account,
    nonce: await f.ep.getNonce(f.account, 0n) as bigint,
    initCode: o.deployed ? '0x' : ethers.concat([FACTORY, f.factory.interface.encodeFunctionData('createAccount', [f.owners, 0n])]),
    callData: new ethers.Interface(ACCOUNT_ABI).encodeFunctionData('execute', [await f.nft.getAddress(), 0n, mint]),
    accountGasLimits: ethers.concat([u128(400_000n), u128(150_000n)]),
    preVerificationGas: 80_000n,
    gasFees: ethers.concat([u128(1_000_000n), u128(2_000_000_000n)]),
    paymasterAndData: ethers.concat([await f.pm.getAddress(), u128(50_000n), u128(0n), window]),
    signature: '0x',
  };
  const digest = await f.pm.getHash(op, validUntil, 0);
  const sig = await (o.pmSigner ?? f.signer).signMessage(ethers.getBytes(digest));
  op.paymasterAndData = ethers.concat([op.paymasterAndData, (o.tail ?? ((s) => s))(sig)]);
  op.signature = passkeySignature(f.passkey, await f.ep.getUserOpHash(op));
  return op;
}
const send = async (f: F, op: unknown) => (f.ep.connect(f.bundler) as any).handleOps([op], f.bundler.address, { gasLimit: 2_000_000n });

describe('JebiPaymasterV09 (EntryPoint v0.9, GIWASmartAccount passkey accounts)', () => {
  it('pays for a new passkey account: created, NFT minted, 0 ETH in the account, the deposit drops; then pays again once deployed', async () => {
    const f = await fixture();
    expect(await ethers.provider.getCode(f.account)).to.equal('0x');
    const before = await f.pm.getDeposit() as bigint;
    const first = await (await send(f, await buildOp(f))).wait();
    expect(await ethers.provider.getCode(f.account)).to.not.equal('0x');
    expect(await f.nft.ownerOf(1)).to.equal(f.account);
    expect(await ethers.provider.getBalance(f.account)).to.equal(0n);
    const ev = first.logs.map((l: any) => { try { return f.ep.interface.parseLog(l); } catch { return null; } }).find((l: any) => l?.name === 'UserOperationEvent');
    expect(ev.args.success).to.equal(true);
    expect(before - (await f.pm.getDeposit() as bigint)).to.equal(ev.args.actualGasCost);
    await (await send(f, await buildOp(f, { deployed: true }))).wait();
    expect(await f.nft.ownerOf(2)).to.equal(f.account);
    expect(await ethers.provider.getBalance(f.account)).to.equal(0n);
  });

  it('refuses another signer, an expired window and any field changed after JEBI signed', async () => {
    const f = await fixture();
    await expect(send(f, await buildOp(f, { pmSigner: ethers.Wallet.createRandom() }))).to.be.revertedWithCustomError(f.ep, 'FailedOp').withArgs(0, 'AA34 signature error');
    const now = (await ethers.provider.getBlock('latest'))!.timestamp;
    await expect(send(f, await buildOp(f, { validUntil: now - 1 }))).to.be.revertedWithCustomError(f.ep, 'FailedOp').withArgs(0, 'AA32 paymaster expired or not due');
    for (const change of [{ preVerificationGas: 81_000n }, { gasFees: ethers.concat([u128(1_000_001n), u128(2_000_000_000n)]) }, { accountGasLimits: ethers.concat([u128(400_000n), u128(150_001n)]) }]) {
      const op = { ...(await buildOp(f)), ...change };
      op.signature = passkeySignature(f.passkey, await f.ep.getUserOpHash(op));
      await expect(send(f, op)).to.be.revertedWithCustomError(f.ep, 'FailedOp').withArgs(0, 'AA34 signature error');
    }
  });

  it('the JEBI signature is inside userOpHash: a swapped or malleated signature changes the hash, and is refused', async () => {
    const f = await fixture();
    const op = await buildOp(f);
    const hash = await f.ep.getUserOpHash(op);
    const body = ethers.dataSlice(op.paymasterAndData, 0, 116);
    const sig = ethers.dataSlice(op.paymasterAndData, 116);
    // The same ECDSA signature in its other form (n - s, flipped v): valid for plain ecrecover.
    const s = ethers.toBigInt(ethers.dataSlice(sig, 32, 64));
    const v = Number(ethers.dataSlice(sig, 64));
    const twin = ethers.concat([ethers.dataSlice(sig, 0, 32), ethers.zeroPadValue(ethers.toBeHex(N - s), 32), ethers.toBeHex(v === 27 ? 28 : 27, 1)]);
    const twinOp = { ...op, paymasterAndData: ethers.concat([body, twin]) };
    expect(await f.ep.getUserOpHash(twinOp)).to.not.equal(hash);
    twinOp.signature = passkeySignature(f.passkey, await f.ep.getUserOpHash(twinOp));
    await expect(send(f, twinOp)).to.be.revertedWithCustomError(f.ep, 'FailedOp').withArgs(0, 'AA34 signature error');
  });

  it('refuses the EntryPoint v0.9 trailing paymaster signature, which userOpHash leaves out', async () => {
    const f = await fixture();
    const trailing = (sig: string) => ethers.concat([sig, ethers.toBeHex(65, 2), MAGIC]);
    // Why it matters: with that form two different signatures share one userOpHash.
    const a = await buildOp(f, { tail: trailing });
    const b = { ...a, paymasterAndData: ethers.concat([ethers.dataSlice(a.paymasterAndData, 0, 116), trailing(`0x${'11'.repeat(65)}`)]) };
    expect(await f.ep.getUserOpHash(a)).to.equal(await f.ep.getUserOpHash(b));
    await expect(send(f, a)).to.be.revertedWithCustomError(f.ep, 'FailedOpWithRevert').withArgs(0, 'AA33 reverted', f.pm.interface.encodeErrorResult('InvalidPaymasterDataLength', [191]));
    // The suffix cannot hide in the 65 signature bytes either.
    const hidden = `0x${'11'.repeat(55)}0000${MAGIC.slice(2)}`;
    await expect(send(f, await buildOp(f, { tail: () => hidden }))).to.be.revertedWithCustomError(f.ep, 'FailedOpWithRevert').withArgs(0, 'AA33 reverted', f.pm.interface.encodeErrorResult('TrailingSignatureNotAllowed'));
    // One byte more or less, a 64-byte compact signature, or a dirty validity word: refused.
    for (const tail of [(x: string) => ethers.concat([x, '0x00']), (x: string) => ethers.dataSlice(x, 0, 64)]) {
      await expect(send(f, await buildOp(f, { tail }))).to.be.revertedWithCustomError(f.ep, 'FailedOpWithRevert');
    }
    const now = (await ethers.provider.getBlock('latest'))!.timestamp;
    const dirty = ethers.concat([ethers.zeroPadValue(ethers.toBeHex((1n << 48n) + BigInt(now + 120)), 32), ethers.ZeroHash]);
    await expect(send(f, await buildOp(f, { window: dirty, validUntil: now + 120 }))).to.be.revertedWithCustomError(f.ep, 'FailedOpWithRevert');
  });

  it('is owned by the admin from the first block, whoever deploys; two-step transfer; no renounce; signer fixed', async () => {
    const f = await fixture();
    expect(await f.pm.owner()).to.equal(f.admin.address);
    expect(await f.pm.owner()).to.not.equal(f.deployer.address);
    expect(await f.pm.entryPoint()).to.equal(EP);
    expect(await f.pm.verifyingSigner()).to.equal(f.signer.address);
    await expect(f.pm.connect(f.other).withdrawTo(f.other.address, 1n)).to.be.revertedWithCustomError(f.pm, 'OwnableUnauthorizedAccount');
    await expect(f.pm.connect(f.admin).renounceOwnership()).to.be.revertedWithCustomError(f.pm, 'RenounceDisabled');
    await (await f.pm.connect(f.admin).withdrawTo(f.other.address, 1n)).wait();
    await (await f.pm.connect(f.admin).transferOwnership(f.other.address)).wait();
    expect(await f.pm.owner()).to.equal(f.admin.address);
    await (await f.pm.connect(f.other).acceptOwnership()).wait();
    expect(await f.pm.owner()).to.equal(f.other.address);
    const cf = await ethers.getContractFactory(FQN);
    await expect(cf.deploy(EP, ethers.ZeroAddress, f.admin.address)).to.be.revertedWithCustomError(cf, 'InvalidSigner');
    await expect(cf.deploy(EP, f.signer.address, ethers.ZeroAddress)).to.be.revertedWithCustomError(cf, 'OwnableInvalidOwner');
    await expect(cf.deploy(f.deployer.address, f.signer.address, f.admin.address)).to.be.reverted; // not an EntryPoint
    await expect(f.pm.connect(f.other).validatePaymasterUserOp(await buildOp(f), ethers.ZeroHash, 0n)).to.be.revertedWithCustomError(f.pm, 'NotFromEntryPoint');
  });
});
