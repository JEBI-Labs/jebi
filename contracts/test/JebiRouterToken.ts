import { expect } from 'chai';
import { ethers } from 'hardhat';
import { allow, sel, feeUp, installPermit2, signPermit2, tokenFixture, PERMIT2 } from './helpers';

const CARD = '0x' + 'c1'.repeat(32);
const FEE = 100n;
const SHARE = 7000n;
const M = 100; // maxFeeBps = the configured fee

type F = Awaited<ReturnType<typeof tokenFixture>>;

/** Mint and approve `quoteToken(amount).total` of `token` to the router for `who`. */
async function fund(f: F, token: any, who: any, amount: bigint) {
  const total = amount + feeUp(amount, FEE);
  await (await token.mint(who.address, total)).wait();
  await (await token.connect(who).approve(f.routerAddr, total)).wait();
  return total;
}

const buyData = (f: F, tokenIn: string, amountIn: bigint, tokenOut: string, amountOut: bigint) =>
  f.target.interface.encodeFunctionData('buy', [tokenIn, amountIn, tokenOut, amountOut]);

describe('JebiRouter — token routing', () => {
  describe('fee math across decimals', () => {
    for (const [name, dec, amount] of [
      ['USDC (6 dp)', 6, 12_345_678n],
      ['WBTC (8 dp)', 8, 3_000_001n],
      ['WETH (18 dp)', 18, 10n ** 18n + 7n],
    ] as const) {
      it(`charges 1% (rounded up) on top in ${name}, splits 70/30, and the target gets exactly amountIn`, async () => {
        const f = await tokenFixture();
        const token = dec === 6 ? f.usdc : dec === 8 ? f.wbtc : f.weth;
        const tokenAddr = await token.getAddress();
        const fee = feeUp(amount, FEE);
        const cut = (fee * SHARE) / 10000n;
        const [qFee, qTotal] = await f.router.quoteToken(amount);
        expect(qFee).to.equal(fee);
        expect(qTotal).to.equal(amount + fee);
        await fund(f, token, f.alice, amount);
        const data = buyData(f, tokenAddr, amount, await f.out.getAddress(), 5n);
        await expect(f.router.connect(f.alice).routeToken(f.targetAddr, data, tokenAddr, amount, [], f.creator.address, CARD, M))
          .to.emit(f.router, 'TokenCallRouted')
          .withArgs(f.alice.address, f.targetAddr, f.creator.address, CARD, sel(f.target.interface, 'buy'), tokenAddr, amount, fee, cut, 0, 0);
        expect(await token.balanceOf(f.targetAddr)).to.equal(amount);
        expect(await token.balanceOf(f.alice.address)).to.equal(0n);
        expect(await token.balanceOf(f.routerAddr)).to.equal(0n);
        expect(await token.balanceOf(f.vaultAddr)).to.equal(fee);
        expect(await f.router.claimableToken(tokenAddr, f.creator.address)).to.equal(cut);
        expect(await f.router.claimableToken(tokenAddr, f.treasury.address)).to.equal(fee - cut);
      });
    }

    it('rounds the token fee up (dust pays 1 unit) and gives it all to the treasury without a creator', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.alice, 99n); // fee ceil(0.99) = 1
      await (await f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 99n, await f.out.getAddress(), 1n), usdc, 99n, [], ethers.ZeroAddress, CARD, M)).wait();
      expect(await f.router.claimableToken(usdc, f.treasury.address)).to.equal(1n);
      expect(await f.usdc.balanceOf(f.routerAddr)).to.equal(0n);
    });
  });

  describe('approvals, sweeps and refunds', () => {
    it('approves the target for exactly amountIn and resets it to zero', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.alice, 1_000_000n);
      await (await f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 1_000_000n, await f.out.getAddress(), 1n), usdc, 1_000_000n, [], f.creator.address, CARD, M)).wait();
      expect(await f.target.lastAllowance()).to.equal(1_000_000n);
      expect(await f.usdc.allowance(f.routerAddr, f.targetAddr)).to.equal(0n);
    });

    it('a target cannot pull more than amountIn (exact allowance), so the call reverts', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.alice, 1_000_000n);
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 1_000_001n, await f.out.getAddress(), 1n), usdc, 1_000_000n, [], f.creator.address, CARD, M))
        .to.be.revertedWithCustomError(f.usdc, 'ERC20InsufficientAllowance');
    });

    it('sweeps outputs the target sent to the router back to the user', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      const outAddr = await f.out.getAddress();
      await fund(f, f.usdc, f.alice, 500n * 10n ** 6n);
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 500n * 10n ** 6n, outAddr, 42n * 10n ** 18n), usdc, 500n * 10n ** 6n, [outAddr], f.creator.address, CARD, M))
        .to.emit(f.router, 'Swept').withArgs(f.alice.address, outAddr, 42n * 10n ** 18n);
      expect(await f.out.balanceOf(f.alice.address)).to.equal(42n * 10n ** 18n);
      expect(await f.out.balanceOf(f.routerAddr)).to.equal(0n);
    });

    it('explicit-recipient calls need no sweep', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.alice, 100n);
      const data = f.target.interface.encodeFunctionData('buyFor', [usdc, 100n, await f.out.getAddress(), 7n, f.alice.address]);
      await (await f.router.connect(f.alice).routeToken(f.targetAddr, data, usdc, 100n, [], f.creator.address, CARD, M)).wait();
      expect(await f.out.balanceOf(f.alice.address)).to.equal(7n);
    });

    it('a partial fill pays the fee on what was spent; leftover and the unearned fee come back', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      const total = await fund(f, f.usdc, f.alice, 1000n); // 1010
      const fee = feeUp(400n, FEE); // 4
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 400n, await f.out.getAddress(), 1n), usdc, 1000n, [], f.creator.address, CARD, M))
        .to.emit(f.router, 'Swept').withArgs(f.alice.address, usdc, total - 400n - fee);
      expect(await f.usdc.balanceOf(f.alice.address)).to.equal(total - 400n - fee);
      expect(await f.usdc.balanceOf(f.routerAddr)).to.equal(0n);
      expect(await f.usdc.balanceOf(f.vaultAddr)).to.equal(fee);
    });

    it('a call that spends nothing pays no fee and gets everything back', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      const total = await fund(f, f.usdc, f.alice, 1000n);
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 0n, await f.out.getAddress(), 1n), usdc, 1000n, [], f.creator.address, CARD, M))
        .to.emit(f.router, 'TokenCallRouted').withArgs(f.alice.address, f.targetAddr, f.creator.address, CARD, sel(f.target.interface, 'buy'), usdc, 0, 0, 0, 0, 0);
      expect(await f.usdc.balanceOf(f.alice.address)).to.equal(total);
    });

    it('never sweeps accrued fees: neither of tokenIn nor of a swept token', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      const wethAddr = await f.weth.getAddress();
      const outAddr = await f.out.getAddress();
      await fund(f, f.weth, f.bob, 10n ** 18n);
      await (await f.router.connect(f.bob).routeToken(f.targetAddr, buyData(f, wethAddr, 10n ** 18n, outAddr, 1n), wethAddr, 10n ** 18n, [], f.creator.address, CARD, M)).wait();
      await fund(f, f.usdc, f.bob, 10n ** 6n);
      await (await f.router.connect(f.bob).routeToken(f.targetAddr, buyData(f, usdc, 10n ** 6n, outAddr, 1n), usdc, 10n ** 6n, [], f.creator.address, CARD, M)).wait();
      const wethFees = await f.weth.balanceOf(f.vaultAddr);
      const usdcFees = await f.usdc.balanceOf(f.vaultAddr);
      expect(wethFees).to.equal(10n ** 16n);
      await fund(f, f.usdc, f.alice, 1000n);
      await (await f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 1000n, outAddr, 3n), usdc, 1000n, [wethAddr, usdc, outAddr, outAddr, wethAddr], f.creator.address, CARD, M)).wait();
      expect(await f.weth.balanceOf(f.vaultAddr)).to.equal(wethFees);
      expect(await f.usdc.balanceOf(f.vaultAddr)).to.equal(usdcFees + 10n);
      expect(await f.weth.balanceOf(f.alice.address)).to.equal(0n);
      expect(await f.out.balanceOf(f.alice.address)).to.equal(3n);
      for (const t of [usdc, wethAddr]) {
        await (await f.router.connect(f.creator).withdrawToken(t)).wait();
        await (await f.router.connect(f.treasury).withdrawToken(t)).wait();
      }
      expect(await f.usdc.balanceOf(f.vaultAddr)).to.equal(0n);
      expect(await f.weth.balanceOf(f.vaultAddr)).to.equal(0n);
    });

    it('a target that pulls without an allowance (tETH-style) cannot reach accrued fees', async () => {
      const f = await tokenFixture();
      const free = await (await ethers.getContractFactory('FreePullToken')).deploy();
      const freeAddr = await free.getAddress();
      const pad = await (await ethers.getContractFactory('FreePullTarget')).deploy();
      const padAddr = await pad.getAddress();
      await (await free.setTrusted(padAddr)).wait();
      await allow(f.router, pad, ['buy']);
      await (await f.router.setWatchToken(padAddr, freeAddr)).wait();
      const outAddr = await f.out.getAddress();
      await fund(f, free, f.bob, 10n ** 18n);
      const buy = (amount: bigint) => pad.interface.encodeFunctionData('buy', [freeAddr, amount, outAddr, 1n]);
      await (await f.router.connect(f.bob).routeToken(padAddr, buy(10n ** 18n), freeAddr, 10n ** 18n, [outAddr], f.creator.address, CARD, M)).wait();
      expect(await free.balanceOf(f.vaultAddr)).to.equal(10n ** 16n);
      await expect(f.router.connect(f.alice).route(padAddr, buy(10n ** 16n), f.alice.address, CARD, M)).to.be.reverted;
      await fund(f, f.usdc, f.alice, 100n);
      await expect(f.router.connect(f.alice).routeToken(padAddr, buy(10n ** 16n), await f.usdc.getAddress(), 100n, [outAddr], f.alice.address, CARD, M)).to.be.reverted;
      expect(await free.balanceOf(f.vaultAddr)).to.equal(10n ** 16n);
    });

    it('a free-pull target that takes more than approved reverts (SpentTooMuch)', async () => {
      const f = await tokenFixture();
      const free = await (await ethers.getContractFactory('FreePullToken')).deploy();
      const freeAddr = await free.getAddress();
      const pad = await (await ethers.getContractFactory('FreePullTarget')).deploy();
      await (await free.setTrusted(await pad.getAddress())).wait();
      await allow(f.router, pad, ['buy']);
      await fund(f, free, f.bob, 1000n); // 1010 pulled, 1000 approved
      const data = pad.interface.encodeFunctionData('buy', [freeAddr, 1005n, await f.out.getAddress(), 1n]);
      await expect(f.router.connect(f.bob).routeToken(await pad.getAddress(), data, freeAddr, 1000n, [], f.creator.address, CARD, M))
        .to.be.revertedWithCustomError(f.router, 'SpentTooMuch').withArgs(1005n, 1000n);
    });

    it('a target cannot take accrued fees beyond its exact allowance', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.bob, 10n ** 6n);
      await (await f.router.connect(f.bob).routeToken(f.targetAddr, buyData(f, usdc, 10n ** 6n, await f.out.getAddress(), 1n), usdc, 10n ** 6n, [], f.creator.address, CARD, M)).wait();
      await fund(f, f.usdc, f.alice, 100n);
      const steal = f.target.interface.encodeFunctionData('steal', [usdc, f.routerAddr, 100n + 10n ** 4n]);
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, steal, usdc, 100n, [], f.creator.address, CARD, M))
        .to.be.revertedWithCustomError(f.usdc, 'ERC20InsufficientAllowance');
    });

    it('mixed ETH + token: the ETH fee is charged on the ETH the target kept and the refund comes back', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.alice, 1000n);
      const ethAmount = 10n ** 15n;
      const [, total] = await f.router.quote(ethAmount);
      const refund = 4n * 10n ** 14n;
      const ethSpent = ethAmount - refund;
      const ethFee = feeUp(ethSpent, FEE);
      const data = f.target.interface.encodeFunctionData('buyWithEthRefund', [usdc, 1000n, refund]);
      const before = await ethers.provider.getBalance(f.alice.address);
      const tx = await f.router.connect(f.alice).routeToken(f.targetAddr, data, usdc, 1000n, [], f.creator.address, CARD, M, { value: total });
      const rc = await tx.wait();
      await expect(tx).to.emit(f.router, 'TokenCallRouted')
        .withArgs(f.alice.address, f.targetAddr, f.creator.address, CARD, sel(f.target.interface, 'buyWithEthRefund'), usdc, 1000n, 10n, 7n, ethSpent, ethFee);
      expect(await f.target.lastValue()).to.equal(ethAmount);
      expect(before - (await ethers.provider.getBalance(f.alice.address)) - rc!.gasUsed * rc!.gasPrice).to.equal(ethSpent + ethFee);
      expect(await ethers.provider.getBalance(f.routerAddr)).to.equal(ethFee);
      expect(await f.router.claimable(f.creator.address)).to.equal((ethFee * SHARE) / 10000n);
    });

    it('withdrawToken pays once and rejects an empty balance', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.alice, 10n ** 6n);
      await (await f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 10n ** 6n, await f.out.getAddress(), 1n), usdc, 10n ** 6n, [], f.creator.address, CARD, M)).wait();
      await expect(f.router.connect(f.creator).withdrawToken(usdc)).to.emit(f.router, 'TokenWithdrawn').withArgs(usdc, f.creator.address, 7000n);
      expect(await f.usdc.balanceOf(f.creator.address)).to.equal(7000n);
      await expect(f.router.connect(f.creator).withdrawToken(usdc)).to.be.revertedWithCustomError(f.router, 'NothingToWithdraw');
    });
  });

  describe('non-standard tokens', () => {
    it('works with a no-return, USDT-style token (force-approve and reset)', async () => {
      const f = await tokenFixture();
      const nrt = await (await ethers.getContractFactory('NoReturnToken')).deploy();
      const nrtAddr = await nrt.getAddress();
      const outAddr = await f.out.getAddress();
      for (let i = 0; i < 2; i++) {
        await fund(f, nrt, f.alice, 2000n);
        const data = f.target.interface.encodeFunctionData('buyNoReturn', [nrtAddr, 1500n, outAddr, 9n]);
        await (await f.router.connect(f.alice).routeToken(f.targetAddr, data, nrtAddr, 2000n, [outAddr], f.creator.address, CARD, M)).wait();
        expect(await nrt.allowance(f.routerAddr, f.targetAddr)).to.equal(0n);
      }
      expect(await f.out.balanceOf(f.alice.address)).to.equal(18n);
      // 2 x (2020 pulled - 1500 spent - 15 fee) back.
      expect(await nrt.balanceOf(f.alice.address)).to.equal(2n * (2020n - 1500n - 15n));
      expect(await f.router.claimableToken(nrtAddr, f.creator.address)).to.equal(2n * ((15n * SHARE) / 10000n));
    });

    it('measures a fee-on-transfer token: approves what arrived minus the fee, charges on what was spent', async () => {
      const f = await tokenFixture();
      const fot = await (await ethers.getContractFactory('FeeOnTransferToken')).deploy();
      const fotAddr = await fot.getAddress();
      const amount = 10_000n;
      const total = await fund(f, fot, f.alice, amount); // 10100 pulled, 101 burnt → 9999 arrive
      const arrived = total - total / 100n;
      const approved = arrived - feeUp(amount, FEE);
      const fee = feeUp(approved, FEE);
      const inVault = fee - fee / 100n;
      const data = buyData(f, fotAddr, approved, await f.out.getAddress(), 1n);
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, data, fotAddr, amount, [], f.creator.address, CARD, M))
        .to.emit(f.router, 'TokenCallRouted')
        .withArgs(f.alice.address, f.targetAddr, f.creator.address, CARD, sel(f.target.interface, 'buy'), fotAddr, approved, fee, (inVault * SHARE) / 10000n, 0, 0);
      expect(await f.target.lastAllowance()).to.equal(approved);
      expect(await fot.balanceOf(f.vaultAddr)).to.equal(inVault);
      expect(await fot.balanceOf(f.routerAddr)).to.equal(0n);
    });
  });

  describe('reentrancy', () => {
    it('blocks a malicious token re-entering routeToken or withdrawToken from transferFrom', async () => {
      for (const mode of [0, 1]) {
        const f = await tokenFixture();
        const re = await (await ethers.getContractFactory('ReentrantToken')).deploy();
        const reAddr = await re.getAddress();
        await fund(f, re, f.alice, 1000n);
        await (await re.arm(f.routerAddr, f.targetAddr, mode)).wait();
        await expect(f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, reAddr, 1000n, await f.out.getAddress(), 1n), reAddr, 1000n, [], f.creator.address, CARD, M))
          .to.be.revertedWithCustomError(f.router, 'ReentrancyGuardReentrantCall');
      }
    });

    it('blocks a malicious target re-entering routeToken, withdrawToken or withdraw', async () => {
      for (const mode of [0, 1, 2]) {
        const f = await tokenFixture();
        const attacker = await (await ethers.getContractFactory('ReentrantTokenTarget')).deploy(f.routerAddr);
        await allow(f.router, attacker, ['attack']);
        await (await attacker.setMode(mode)).wait();
        const usdc = await f.usdc.getAddress();
        await fund(f, f.usdc, f.alice, 1000n);
        await expect(f.router.connect(f.alice).routeToken(await attacker.getAddress(), attacker.interface.encodeFunctionData('attack', [usdc]), usdc, 1000n, [], f.creator.address, CARD, M))
          .to.be.revertedWithCustomError(f.router, 'ReentrancyGuardReentrantCall');
      }
    });
  });

  describe('guards', () => {
    it('requires an allowed (target, selector), never the router, vault or Permit2', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.alice, 1000n);
      const other = await (await ethers.getContractFactory('MockTokenTarget')).deploy();
      const data = f.target.interface.encodeFunctionData('fail');
      const call = (target: string) => f.router.connect(f.alice).routeToken(target, data, usdc, 1000n, [], f.creator.address, CARD, M);
      await expect(call(await other.getAddress())).to.be.revertedWithCustomError(f.router, 'CallNotAllowed');
      await expect(call(f.routerAddr)).to.be.revertedWithCustomError(f.router, 'CallNotAllowed');
      await expect(call(PERMIT2)).to.be.revertedWithCustomError(f.router, 'CallNotAllowed');
      await expect(call(f.vaultAddr)).to.be.revertedWithCustomError(f.router, 'CallNotAllowed');
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, '0x', usdc, 1000n, [], f.creator.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'MissingSelector');
    });

    it('the fee vault only obeys its router', async () => {
      const f = await tokenFixture();
      const vault = await ethers.getContractAt('JebiFeeVault', f.vaultAddr);
      const usdc = await f.usdc.getAddress();
      await expect(vault.connect(f.alice).release(usdc, f.alice.address)).to.be.revertedWithCustomError(vault, 'OnlyRouter');
      await expect(vault.connect(f.alice).credit(usdc, 0, f.alice.address, 10000, f.alice.address)).to.be.revertedWithCustomError(vault, 'OnlyRouter');
    });

    it('refuses the target as tokenIn or as a sweep token, bad tokens, zero amounts, long sweeps and bad creators', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      // An owner mistake: a non-standard selector of a token allowed as a target.
      const ping = (await ethers.getContractFactory('MockTarget')).interface;
      const pingData = ping.encodeFunctionData('ping');
      await (await f.router.setCall(usdc, sel(ping, 'ping'), true)).wait();
      await fund(f, f.usdc, f.alice, 1000n);
      const d = f.target.interface.encodeFunctionData('fail');
      const r = f.router.connect(f.alice);
      await expect(r.routeToken(usdc, pingData, usdc, 1000n, [], f.creator.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'TargetNotAllowed');
      await expect(r.routeToken(f.targetAddr, d, usdc, 1000n, [f.targetAddr], f.creator.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'TargetNotAllowed');
      await expect(r.routeToken(f.targetAddr, d, usdc, 0n, [], f.creator.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'ZeroAmount');
      await expect(r.routeToken(f.targetAddr, d, f.bob.address, 1n, [], f.creator.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'InvalidToken');
      await expect(r.routeToken(f.targetAddr, d, f.vaultAddr, 1n, [], f.creator.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'InvalidToken');
      await expect(r.routeToken(f.targetAddr, d, usdc, 1n, [ethers.ZeroAddress], f.creator.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'InvalidToken');
      await expect(r.routeToken(f.targetAddr, d, usdc, 1n, [f.routerAddr], f.creator.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'InvalidToken');
      await expect(r.routeToken(f.targetAddr, d, usdc, 1n, Array(9).fill(usdc), f.creator.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'TooManySweepTokens');
      await expect(r.routeToken(f.targetAddr, d, usdc, 1n, [], f.vaultAddr, CARD, M)).to.be.revertedWithCustomError(f.router, 'InvalidCreator');
    });

    it('bubbles up the target revert and keeps nothing', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.alice, 1000n);
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, f.target.interface.encodeFunctionData('fail'), usdc, 1000n, [], f.creator.address, CARD, M)).to.be.revertedWith('target says no');
      expect(await f.usdc.balanceOf(f.alice.address)).to.equal(1010n);
    });

    it('needs the router allowance for amountIn + fee, not just amountIn', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await (await f.usdc.mint(f.alice.address, 2000n)).wait();
      await (await f.usdc.connect(f.alice).approve(f.routerAddr, 1000n)).wait();
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 1000n, await f.out.getAddress(), 1n), usdc, 1000n, [], f.creator.address, CARD, M))
        .to.be.revertedWithCustomError(f.usdc, 'ERC20InsufficientAllowance');
    });

    it('pause blocks token routes; withdrawToken still works', async () => {
      const f = await tokenFixture();
      const usdc = await f.usdc.getAddress();
      await fund(f, f.usdc, f.alice, 10n ** 6n);
      await (await f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 10n ** 6n, await f.out.getAddress(), 1n), usdc, 10n ** 6n, [], f.creator.address, CARD, M)).wait();
      await (await f.router.pause()).wait();
      await fund(f, f.usdc, f.alice, 1000n);
      await expect(f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 1000n, await f.out.getAddress(), 1n), usdc, 1000n, [], f.creator.address, CARD, M))
        .to.be.revertedWithCustomError(f.router, 'EnforcedPause');
      await expect(f.router.connect(f.creator).withdrawToken(usdc)).to.emit(f.router, 'TokenWithdrawn');
    });
  });

  describe('owner fee changes', () => {
    it('token fees follow setFee / setTreasury for transactions built with the new fee', async () => {
      const f = await tokenFixture();
      await (await f.router.setFee(500, 5000)).wait();
      await (await f.router.setTreasury(f.bob.address)).wait();
      const usdc = await f.usdc.getAddress();
      const total = 10_000n + 500n;
      await (await f.usdc.mint(f.alice.address, total)).wait();
      await (await f.usdc.connect(f.alice).approve(f.routerAddr, total)).wait();
      await (await f.router.connect(f.alice).routeToken(f.targetAddr, buyData(f, usdc, 10_000n, await f.out.getAddress(), 1n), usdc, 10_000n, [], f.creator.address, CARD, 500)).wait();
      expect(await f.router.claimableToken(usdc, f.creator.address)).to.equal(250n);
      expect(await f.router.claimableToken(usdc, f.bob.address)).to.equal(250n);
    });
  });

  describe('routeTokenPermit2 (real Permit2 bytecode)', () => {
    it('routes with a signature instead of a router allowance, once per nonce, only for the signer', async () => {
      const f = await tokenFixture();
      await installPermit2();
      const usdc = await f.usdc.getAddress();
      const outAddr = await f.out.getAddress();
      const amount = 1_000_000n;
      const fee = feeUp(amount, FEE);
      const total = amount + fee;
      await (await f.usdc.mint(f.alice.address, total * 2n)).wait();
      await (await f.usdc.connect(f.alice).approve(PERMIT2, ethers.MaxUint256)).wait();
      const deadline = BigInt((await ethers.provider.getBlock('latest'))!.timestamp + 3600);
      const sig = await signPermit2(f.alice, f.routerAddr, usdc, total, 1n, deadline);
      const permit = { permitted: { token: usdc, amount: total }, nonce: 1n, deadline };
      const data = buyData(f, usdc, amount, outAddr, 5n);
      await expect(f.router.connect(f.bob).routeTokenPermit2(f.targetAddr, data, amount, permit, sig, [outAddr], f.creator.address, CARD, M)).to.be.reverted;
      await expect(f.router.connect(f.alice).routeTokenPermit2(f.targetAddr, data, amount, permit, sig, [outAddr], f.creator.address, CARD, M))
        .to.emit(f.router, 'TokenCallRouted')
        .withArgs(f.alice.address, f.targetAddr, f.creator.address, CARD, sel(f.target.interface, 'buy'), usdc, amount, fee, (fee * SHARE) / 10000n, 0, 0);
      expect(await f.out.balanceOf(f.alice.address)).to.equal(5n);
      expect(await f.usdc.allowance(f.alice.address, f.routerAddr)).to.equal(0n);
      expect(await f.usdc.balanceOf(f.vaultAddr)).to.equal(fee);
      await expect(f.router.connect(f.alice).routeTokenPermit2(f.targetAddr, data, amount, permit, sig, [outAddr], f.creator.address, CARD, M)).to.be.reverted;
    });

    it('rejects a permit for less than amountIn + fee, and a fee above maxFeeBps', async () => {
      const f = await tokenFixture();
      await installPermit2();
      const usdc = await f.usdc.getAddress();
      const deadline = BigInt((await ethers.provider.getBlock('latest'))!.timestamp + 3600);
      const sig = await signPermit2(f.alice, f.routerAddr, usdc, 1000n, 2n, deadline);
      const permit = { permitted: { token: usdc, amount: 1000n }, nonce: 2n, deadline };
      const d = f.target.interface.encodeFunctionData('fail');
      await expect(f.router.connect(f.alice).routeTokenPermit2(f.targetAddr, d, 1000n, permit, sig, [], f.creator.address, CARD, M))
        .to.be.revertedWithCustomError(f.router, 'PermitAmountTooLow').withArgs(1000n, 1010n);
      await expect(f.router.connect(f.alice).routeTokenPermit2(f.targetAddr, d, 1000n, permit, sig, [], f.creator.address, CARD, 99))
        .to.be.revertedWithCustomError(f.router, 'FeeAboveMax').withArgs(100, 99);
    });
  });

  describe('rescue', () => {
    it('moves stray ERC-20s off the router (it never holds fees)', async () => {
      const f = await tokenFixture();
      await (await f.out.mint(f.routerAddr, 5n)).wait();
      await expect(f.router.rescueERC20(await f.out.getAddress(), f.bob.address, 5n)).to.emit(f.router, 'Rescued').withArgs(await f.out.getAddress(), f.bob.address, 5n);
      expect(await f.out.balanceOf(f.bob.address)).to.equal(5n);
      await expect(f.router.rescueERC20(await f.out.getAddress(), ethers.ZeroAddress, 0n)).to.be.revertedWithCustomError(f.router, 'ZeroAddress');
    });
  });
});
