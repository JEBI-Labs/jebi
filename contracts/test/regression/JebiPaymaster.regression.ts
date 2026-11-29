import { expect } from 'chai';
import { ethers, network } from 'hardhat';
import { EP, ENTRY_POINT_FQN } from '../helpers';

// PM-01 (contracts audit) is a signing-policy issue, not a contract bug: the paymaster pays whatever
// gas fields JEBI's signer approved. The fix belongs to apps/web/src/lib/userop.ts (server
// hardening, next engineer). This test pins the on-chain half: the charge per op is bounded by the
// signed fields, so with the caps the audit recommends (preVerificationGas ~100k, maxFeePerGas a
// small multiple of the ~0.001 gwei basefee) one free mint costs the deposit well under 0.1%.
const u128 = (v: bigint) => ethers.zeroPadValue(ethers.toBeHex(v), 16);
const RECOMMENDED = { callGasLimit: 200_000n, verificationGasLimit: 150_000n, preVerificationGas: 100_000n, maxFeePerGas: 5_000_000n };

describe('REGRESSION VerifyingPaymaster (contracts audit)', () => {
  it('PM-01: with the recommended signing caps, a self-bundled sponsored mint moves < 0.1% of a 0.002 ETH deposit', async () => {
    const [, attackerBundler] = await ethers.getSigners();
    const local = await (await ethers.getContractFactory(ENTRY_POINT_FQN)).deploy();
    await network.provider.send('hardhat_setCode', [EP, await ethers.provider.getCode(await local.getAddress())]);
    const ep = await ethers.getContractAt(ENTRY_POINT_FQN, EP);
    const signer = ethers.Wallet.createRandom();
    const pm = await (await ethers.getContractFactory('VerifyingPaymaster')).deploy(EP, signer.address);
    await (await pm.deposit({ value: ethers.parseEther('0.002') })).wait();
    const user = ethers.Wallet.createRandom();
    const acct = await (await ethers.getContractFactory('Simple7702Account')).deploy();
    await network.provider.send('hardhat_setCode', [user.address, await ethers.provider.getCode(await acct.getAddress())]);
    const nft = await (await ethers.getContractFactory('JebiNFT')).deploy();
    const account = await ethers.getContractAt('Simple7702Account', user.address);
    const callData = account.interface.encodeFunctionData('execute', [await nft.getAddress(), 0, nft.interface.encodeFunctionData('mint', [user.address])]);
    const validUntil = (await ethers.provider.getBlock('latest'))!.timestamp + 600;
    const op = {
      sender: user.address, nonce: await ep.getNonce(user.address, 0), initCode: '0x', callData,
      accountGasLimits: ethers.concat([u128(RECOMMENDED.verificationGasLimit), u128(RECOMMENDED.callGasLimit)]),
      preVerificationGas: RECOMMENDED.preVerificationGas,
      gasFees: ethers.concat([u128(RECOMMENDED.maxFeePerGas), u128(RECOMMENDED.maxFeePerGas)]),
      paymasterAndData: ethers.concat([await pm.getAddress(), u128(100_000n), u128(0n), ethers.AbiCoder.defaultAbiCoder().encode(['uint48', 'uint48'], [validUntil, 0])]),
      signature: '0x',
    };
    op.paymasterAndData = ethers.concat([op.paymasterAndData, await signer.signMessage(ethers.getBytes(await pm.getHash(op, validUntil, 0)))]);
    op.signature = user.signingKey.sign(await ep.getUserOpHash(op)).serialized;
    const before = await pm.getDeposit();
    await (await ep.connect(attackerBundler).handleOps([op], attackerBundler.address)).wait();
    const charged = before - (await pm.getDeposit());
    expect(await nft.ownerOf(1)).to.equal(user.address);
    expect(charged * 1000n).to.be.lessThan(ethers.parseEther('0.002'));
  });
});
