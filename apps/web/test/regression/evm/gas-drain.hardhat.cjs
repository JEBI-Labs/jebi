/**
 * REGRESSION (EVM level) for the web audit PoC gas-drain.hardhat.cjs. Not a vitest file. Run from
 * the contracts package (Hardhat, the vendored EntryPoint v0.8, VerifyingPaymaster, Simple7702Account
 * and JebiNFT are compiled there):
 *
 *   cd contracts && npx hardhat test --no-compile ../apps/web/test/regression/evm/gas-drain.hardhat.cjs
 *
 * P-1/P-2  The PoC's sender (a 26-byte contract that validates everything and spins in execute) is
 *          refused by the policy BEFORE signing — that half is asserted in vitest
 *          (test/regression/paymaster.regression.test.ts "P-1/P-2 (EVM PoC at policy level)"),
 *          because the policy is TypeScript. Here: the most the NEW caps let one signed operation
 *          cost, from the only kind of sender the policy now signs for (an EOA delegated to
 *          Simple7702Account), self-bundled by an attacker at the market price: ten such ops move
 *          < 0.5% of the 0.002 ETH deposit in total, each one actually mints, and the attacker's
 *          "profit" is a rounding error, not the deposit.
 * S-1      With a fixed 150k gas limit (JEBI_SPONSOR_GAS_LIMIT) a relayed JebiNFT.mint to a contract
 *          that burns gas in onERC721Received costs the relayer no more than to an EOA: `_mint` never
 *          calls the receiver (contract half, fixed), and the limit caps anything else.
 */
const { expect } = require('chai');
const { ethers, network } = require('hardhat');

const EP = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108';
const EP_FQN = 'test-contracts/vendor/account-abstraction/core/EntryPoint.sol:EntryPoint';
const u128 = (v) => ethers.zeroPadValue(ethers.toBeHex(v), 16);
// Mirrors apps/web/src/lib/userop.ts USEROP_CAPS and lib/config.ts DEFAULT_PAYMASTER_LIMITS.
const CAPS = { call: 200_000n, verification: 150_000n, pvg: 100_000n, pmVerification: 100_000n };
const BASEFEE = 323n;
const TIP_CAP = 2_000_000n;
const MAX_FEE = BASEFEE * 2n + TIP_CAP; // the highest maxFeePerGas the policy signs today
const burner = (n) => '0x62' + n.toString(16).padStart(6, '0') + '5b600190038060045750' + '63150b7a0260e01b60005260206000f3';

describe('REGRESSION (EVM): paymaster deposit and relayer gas under the new policy', () => {
  it('P-1/P-2: ten attacker-bundled ops at the new caps (delegated Simple7702 sender) move < 0.5% of the deposit and each mints', async () => {
    const [, attacker] = await ethers.getSigners();
    const local = await (await ethers.getContractFactory(EP_FQN)).deploy();
    await network.provider.send('hardhat_setCode', [EP, await ethers.provider.getCode(await local.getAddress())]);
    const ep = await ethers.getContractAt(EP_FQN, EP);
    const jebiSigner = ethers.Wallet.createRandom();
    const pm = await (await ethers.getContractFactory('VerifyingPaymaster')).deploy(EP, jebiSigner.address);
    await (await pm.deposit({ value: ethers.parseEther('0.002') })).wait();
    const nft = await (await ethers.getContractFactory('JebiNFT')).deploy();
    const user = ethers.Wallet.createRandom();
    const impl = await (await ethers.getContractFactory('Simple7702Account')).deploy();
    // What eth_getCode shows for an EIP-7702 delegation is 0xef0100‖impl; Hardhat cannot set a
    // designator, so the account's runtime code stands in for it (same validate/execute logic).
    await network.provider.send('hardhat_setCode', [user.address, await ethers.provider.getCode(await impl.getAddress())]);
    const account = await ethers.getContractAt('Simple7702Account', user.address);
    const callData = account.interface.encodeFunctionData('execute', [await nft.getAddress(), 0, nft.interface.encodeFunctionData('mint', [user.address])]);
    const pmAddr = await pm.getAddress();
    const before = { deposit: await ep.balanceOf(pmAddr), attacker: await ethers.provider.getBalance(attacker.address) };
    for (let key = 1n; key <= 10n; key++) {
      const validUntil = (await ethers.provider.getBlock('latest')).timestamp + 120;
      const op = {
        sender: user.address, nonce: key << 64n, initCode: '0x', callData,
        accountGasLimits: ethers.concat([u128(CAPS.verification), u128(CAPS.call)]),
        preVerificationGas: CAPS.pvg,
        gasFees: ethers.concat([u128(TIP_CAP), u128(MAX_FEE)]),
        paymasterAndData: ethers.concat([pmAddr, u128(CAPS.pmVerification), u128(0n), ethers.AbiCoder.defaultAbiCoder().encode(['uint48', 'uint48'], [validUntil, 0])]),
        signature: '0x',
      };
      op.paymasterAndData = ethers.concat([op.paymasterAndData, await jebiSigner.signMessage(ethers.getBytes(await pm.getHash(op, validUntil, 0)))]);
      op.signature = user.signingKey.sign(await ep.getUserOpHash(op)).serialized;
      await network.provider.send('hardhat_setNextBlockBaseFeePerGas', [ethers.toBeHex(BASEFEE)]);
      await (await ep.connect(attacker).handleOps([op], attacker.address, { gasLimit: 1_000_000n, maxFeePerGas: MAX_FEE, maxPriorityFeePerGas: TIP_CAP })).wait();
    }
    const after = { deposit: await ep.balanceOf(pmAddr), attacker: await ethers.provider.getBalance(attacker.address) };
    const lost = before.deposit - after.deposit;
    console.log(`      10 ops: deposit ${ethers.formatEther(before.deposit)} → ${ethers.formatEther(after.deposit)} ETH (${ethers.formatEther(lost)} total)`);
    expect(await nft.totalMinted()).to.equal(10n);                      // every sponsored op did the sponsored thing
    expect(lost * 200n).to.be.lessThan(ethers.parseEther('0.002'));     // < 0.5% of the deposit for ten
    const worst = (CAPS.call + CAPS.verification + CAPS.pvg + CAPS.pmVerification) * MAX_FEE;
    expect(lost / 10n).to.be.lessThanOrEqual(worst);                    // per op ≤ the policy's computed worst case
    expect(after.attacker - before.attacker).to.be.lessThan(lost);      // the bundler cannot net the deposit
  });

  it('S-1: with the fixed 150k gas limit, minting to a gas-burning receiver costs the same as to an EOA', async () => {
    const [relayer, eoa] = await ethers.getSigners();
    const nft = await (await ethers.getContractFactory('JebiNFT')).deploy();
    const sink = '0x00000000000000000000000000000000000b00b5';
    await network.provider.send('hardhat_setCode', [sink, burner(400_000)]);
    const toEoa = await (await nft.connect(relayer).mint(eoa.address, { gasLimit: 150_000n })).wait();
    const toSink = await (await nft.connect(relayer).mint(sink, { gasLimit: 150_000n })).wait();
    console.log(`      mint to an EOA: ${toEoa.gasUsed} gas; to the burner: ${toSink.gasUsed} gas (limit 150000)`);
    expect(toSink.status).to.equal(1);
    expect(toSink.gasUsed).to.be.lessThan(150_000n);
    expect(toSink.gasUsed - toEoa.gasUsed).to.be.lessThan(25_000n); // only the colder storage slot differs
  });
});
