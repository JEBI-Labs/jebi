import { expect } from 'chai';
import { ethers, network } from 'hardhat';
import { allow, sel, feeUp, tokenFixture } from '../helpers';

// Regression tests for the contract audit (docs/audit/contracts-audit.md). Each scenario is the
// audit's proof of concept, which passed while the issue existed; here it must FAIL to exploit.

const CARD = ethers.id('victim-card');
const FEE = 100n;
const M = 100;

describe('REGRESSION JebiRouter (contracts audit)', () => {
  it('V2-01: a share allowance to the router cannot be spent through an ERC-4626 target (redeem/withdraw are never allowable; only allowed selectors run)', async () => {
    const f = await tokenFixture();
    const vault = await (await ethers.getContractFactory('AuditVault4626')).deploy(await f.usdc.getAddress());
    const vaultAddr = await vault.getAddress();
    // What a deposit card needs, and nothing more.
    await (await f.router.setCall(vaultAddr, sel(vault.interface, 'deposit'), true)).wait();
    await expect(f.router.setCall(vaultAddr, sel(vault.interface, 'redeem'), true)).to.be.revertedWithCustomError(f.router, 'ForbiddenSelector');
    await expect(f.router.setCall(vaultAddr, sel(vault.interface, 'withdraw'), true)).to.be.revertedWithCustomError(f.router, 'ForbiddenSelector');

    const amount = 1_000_000_000n;
    await (await f.usdc.mint(f.alice.address, amount)).wait();
    await (await f.usdc.connect(f.alice).approve(vaultAddr, amount)).wait();
    await (await vault.connect(f.alice).deposit(amount, f.alice.address)).wait();
    const shares = await vault.balanceOf(f.alice.address);
    await (await vault.connect(f.alice).approve(f.routerAddr, shares)).wait(); // the dangerous standing allowance

    const redeem = vault.interface.encodeFunctionData('redeem', [shares, f.attacker.address, f.alice.address]);
    await expect(f.router.connect(f.attacker).route(vaultAddr, redeem, ethers.ZeroAddress, ethers.ZeroHash, M))
      .to.be.revertedWithCustomError(f.router, 'CallNotAllowed').withArgs(vaultAddr, sel(vault.interface, 'redeem'));
    const transferFrom = vault.interface.encodeFunctionData('transferFrom', [f.alice.address, f.attacker.address, shares]);
    await expect(f.router.connect(f.attacker).route(vaultAddr, transferFrom, ethers.ZeroAddress, ethers.ZeroHash, M)).to.be.revertedWithCustomError(f.router, 'CallNotAllowed');
    expect(await vault.balanceOf(f.alice.address)).to.equal(shares);
    expect(await f.usdc.balanceOf(f.attacker.address)).to.equal(0n);
  });

  it('V2-02: tokens stranded on the router cannot be pulled by a free-pull target (its payment token is watched), and stay rescuable', async () => {
    const f = await tokenFixture();
    const free = await (await ethers.getContractFactory('FreePullToken')).deploy();
    const freeAddr = await free.getAddress();
    const pull = await (await ethers.getContractFactory('FreePullTarget')).deploy();
    const pullAddr = await pull.getAddress();
    await (await free.setTrusted(pullAddr)).wait();
    await allow(f.router, pull, ['buy']);
    await (await f.router.setWatchToken(pullAddr, freeAddr)).wait();
    const stray = ethers.parseEther('5');
    await (await free.mint(f.routerAddr, stray)).wait();

    const junk = await f.T.deploy('Junk', 'JUNK', 18);
    await (await junk.mint(f.attacker.address, 2n)).wait();
    await (await junk.connect(f.attacker).approve(f.routerAddr, 2n)).wait();
    const data = pull.interface.encodeFunctionData('buy', [freeAddr, stray, await f.out.getAddress(), ethers.parseEther('5000')]);
    await expect(f.router.connect(f.attacker).routeToken(pullAddr, data, await junk.getAddress(), 1n, [await f.out.getAddress()], ethers.ZeroAddress, ethers.ZeroHash, M))
      .to.be.revertedWithCustomError(f.router, 'BalanceDecreased').withArgs(freeAddr);
    await expect(f.router.connect(f.attacker).route(pullAddr, data, ethers.ZeroAddress, ethers.ZeroHash, M))
      .to.be.revertedWithCustomError(f.router, 'BalanceDecreased').withArgs(freeAddr);
    expect(await free.balanceOf(f.routerAddr)).to.equal(stray);
    await (await f.router.rescueERC20(freeAddr, f.alice.address, stray)).wait();
    expect(await free.balanceOf(f.alice.address)).to.equal(stray);
  });

  it('V2-03: a fee raised in front of a signed transaction makes it revert (maxFeeBps), tokens', async () => {
    const f = await tokenFixture();
    const amountIn = 1_000_000_000n;
    await (await f.usdc.mint(f.alice.address, amountIn * 2n)).wait();
    await (await f.usdc.connect(f.alice).approve(f.routerAddr, ethers.MaxUint256)).wait();
    await (await f.router.setFee(500, 0)).wait(); // the front-run
    const data = f.target.interface.encodeFunctionData('buyFor', [await f.usdc.getAddress(), amountIn, await f.out.getAddress(), 1n, f.alice.address]);
    await expect(f.router.connect(f.alice).routeToken(f.targetAddr, data, await f.usdc.getAddress(), amountIn, [], f.creator.address, CARD, 100))
      .to.be.revertedWithCustomError(f.router, 'FeeAboveMax').withArgs(500, 100);
    expect(await f.usdc.balanceOf(f.alice.address)).to.equal(amountIn * 2n);
  });

  it('V2-03b: same for ETH: pay and route revert instead of silently shrinking what the recipient gets', async () => {
    const f = await tokenFixture();
    const { total } = await f.router.quote(ethers.parseEther('1'));
    await (await f.router.setFee(500, 0)).wait();
    await expect(f.router.connect(f.alice).pay(f.attacker.address, f.creator.address, CARD, 100, { value: total }))
      .to.be.revertedWithCustomError(f.router, 'FeeAboveMax');
    const ping = await (await ethers.getContractFactory('MockTarget')).deploy();
    await allow(f.router, ping, ['buy']);
    await expect(f.router.connect(f.alice).route(await ping.getAddress(), ping.interface.encodeFunctionData('buy', [0]), f.creator.address, CARD, 100, { value: total }))
      .to.be.revertedWithCustomError(f.router, 'FeeAboveMax');
  });

  it('V2-04: events name the selector, the token, the amount actually spent and the matching fee; no-op routes and zero pays cannot be minted for a card', async () => {
    const f = await tokenFixture();
    const ping = await (await ethers.getContractFactory('MockTarget')).deploy();
    const pingAddr = await ping.getAddress();
    // A target the owner never allowed `ping` on: the free no-op event is gone.
    await expect(f.router.connect(f.attacker).route(pingAddr, ping.interface.encodeFunctionData('ping'), f.attacker.address, CARD, M))
      .to.be.revertedWithCustomError(f.router, 'CallNotAllowed');
    await expect(f.router.connect(f.attacker).pay(f.attacker.address, f.attacker.address, CARD, M)).to.be.revertedWithCustomError(f.router, 'ZeroAmount');

    // A junk token through an allowed buy: the event names the junk token, and weights only by
    // what the target spent, with the fee for exactly that amount.
    const junk = await f.T.deploy('Junk', 'JUNK', 18);
    const huge = 10n ** 30n;
    const total = huge + feeUp(huge, FEE);
    await (await junk.mint(f.attacker.address, total)).wait();
    await (await junk.connect(f.attacker).approve(f.routerAddr, total)).wait();
    const junkAddr = await junk.getAddress();
    const noSpend = f.target.interface.encodeFunctionData('buyFor', [junkAddr, 0n, await f.out.getAddress(), 1n, f.attacker.address]);
    await expect(f.router.connect(f.attacker).routeToken(f.targetAddr, noSpend, junkAddr, huge, [], f.attacker.address, CARD, M))
      .to.emit(f.router, 'TokenCallRouted')
      .withArgs(f.attacker.address, f.targetAddr, f.attacker.address, CARD, sel(f.target.interface, 'buyFor'), junkAddr, 0n, 0n, 0n, 0n, 0n);
    expect(await junk.balanceOf(f.attacker.address)).to.equal(total); // nothing spent, nothing "forwarded" claimed
  });

  it('V2-05: the fee is charged on what the target spent: a 10% fill pays 1% of the 10%', async () => {
    const f = await tokenFixture();
    const amountIn = 1_000_000_000n;
    const maxFee = feeUp(amountIn, FEE);
    await (await f.usdc.mint(f.alice.address, amountIn + maxFee)).wait();
    await (await f.usdc.connect(f.alice).approve(f.routerAddr, amountIn + maxFee)).wait();
    const spent = amountIn / 10n;
    const data = f.target.interface.encodeFunctionData('buyFor', [await f.usdc.getAddress(), spent, await f.out.getAddress(), 1n, f.alice.address]);
    await (await f.router.connect(f.alice).routeToken(f.targetAddr, data, await f.usdc.getAddress(), amountIn, [], f.creator.address, CARD, M)).wait();
    expect(await f.usdc.balanceOf(f.vaultAddr)).to.equal(feeUp(spent, FEE));
    expect(await f.usdc.balanceOf(f.alice.address)).to.equal(amountIn + maxFee - spent - feeUp(spent, FEE));
  });

  it('V2-05b: ETH route refunds carry the unearned fee back', async () => {
    const f = await tokenFixture();
    const t = await (await ethers.getContractFactory('MockTarget')).deploy();
    await allow(f.router, t, ['buy']);
    const amount = 10n ** 18n;
    const { total } = await f.router.quote(amount);
    const refund = (amount * 9n) / 10n;
    const tx = f.router.connect(f.alice).route(await t.getAddress(), t.interface.encodeFunctionData('buy', [refund]), f.creator.address, CARD, M, { value: total });
    await expect(tx).to.changeEtherBalance(f.router, feeUp(amount - refund, FEE));
  });

  it('V2-06: a shrinking vault balance neither blocks routing in that token nor is charged to later creators', async () => {
    const f = await tokenFixture();
    const tok = await (await ethers.getContractFactory('AuditSlashableToken')).deploy();
    const tokAddr = await tok.getAddress();
    const amountIn = ethers.parseEther('100');
    const fee = feeUp(amountIn, FEE);
    await (await tok.mint(f.alice.address, (amountIn + fee) * 10n)).wait();
    await (await tok.connect(f.alice).approve(f.routerAddr, (amountIn + fee) * 10n)).wait();
    const data = f.target.interface.encodeFunctionData('buyFor', [tokAddr, amountIn, await f.out.getAddress(), 1n, f.alice.address]);
    const go = (creator: string) => f.router.connect(f.alice).routeToken(f.targetAddr, data, tokAddr, amountIn, [], creator, CARD, M);
    for (let i = 0; i < 3; i++) await (await go(f.creator.address)).wait();
    await (await tok.slash(f.vaultAddr, fee + fee / 2n)).wait();
    const [, , , , , , other] = await ethers.getSigners();
    const before = await f.router.claimableToken(tokAddr, f.treasury.address);
    await (await go(other.address)).wait(); // no underflow panic
    const credited = (await f.router.claimableToken(tokAddr, other.address)) + (await f.router.claimableToken(tokAddr, f.treasury.address)) - before;
    expect(credited).to.equal(fee); // the full fee, not fee minus the hole
    // Unsupported-token caveat (documented): the shortfall stays with whoever withdraws last.
    await (await f.router.connect(other).withdrawToken(tokAddr)).wait();
  });

  it('V2-07: dust amounts of a low-decimal token pay a fee (rounded up)', async () => {
    const f = await tokenFixture();
    const eurs = await f.T.deploy('Euro Stable', 'EURS', 2);
    await (await eurs.mint(f.alice.address, 100n)).wait();
    await (await eurs.connect(f.alice).approve(f.routerAddr, 100n)).wait();
    expect((await f.router.quoteToken(99n)).fee).to.equal(1n);
    const data = f.target.interface.encodeFunctionData('buyFor', [await eurs.getAddress(), 99n, await f.out.getAddress(), 1n, f.alice.address]);
    await (await f.router.connect(f.alice).routeToken(f.targetAddr, data, await eurs.getAddress(), 99n, [], f.creator.address, CARD, M)).wait();
    expect(await eurs.balanceOf(f.vaultAddr)).to.equal(1n);
  });

  it('V2-08: an ERC-721 sent to the router with plain transferFrom, and ETH above what is owed, are rescuable; owed ETH is not', async () => {
    const f = await tokenFixture();
    const nft = await (await ethers.getContractFactory('JebiNFT')).deploy();
    await (await nft.mint(f.alice.address)).wait();
    await (await nft.connect(f.alice).transferFrom(f.alice.address, f.routerAddr, 1n)).wait();
    await expect(f.router.rescueERC721(await nft.getAddress(), 1n, f.alice.address)).to.emit(f.router, 'RescuedERC721');
    expect(await nft.ownerOf(1n)).to.equal(f.alice.address);

    const { total } = await f.router.quote(10n ** 18n);
    await (await f.router.connect(f.alice).pay(f.bob.address, f.creator.address, CARD, M, { value: total })).wait();
    await expect(f.router.rescueETH(f.bob.address)).to.be.revertedWithCustomError(f.router, 'NothingToRescue');
    const owed = await f.router.totalClaimable();
    await network.provider.send('hardhat_setBalance', [f.routerAddr, ethers.toQuantity(owed + 12345n)]); // forced ETH
    await expect(f.router.rescueETH(f.bob.address)).to.emit(f.router, 'RescuedETH').withArgs(f.bob.address, 12345n);
    expect(await ethers.provider.getBalance(f.routerAddr)).to.equal(owed);
    await (await f.router.connect(f.creator).withdraw()).wait();
    await (await f.router.connect(f.treasury).withdraw()).wait();
    expect(await ethers.provider.getBalance(f.routerAddr)).to.equal(0n);
  });

  it('V2-09 / OPS-01: ownership moves only in two steps, cannot be renounced, and non-owners hold no power', async () => {
    const f = await tokenFixture();
    await (await f.router.transferOwnership(f.attacker.address)).wait();
    expect(await f.router.owner()).to.equal(f.owner.address);
    await expect(f.router.connect(f.attacker).setTreasury(f.attacker.address)).to.be.revertedWithCustomError(f.router, 'OwnableUnauthorizedAccount');
    await (await f.router.transferOwnership(f.owner.address)).wait(); // the owner can still cancel by re-pointing
    await expect(f.router.connect(f.attacker).acceptOwnership()).to.be.revertedWithCustomError(f.router, 'OwnableUnauthorizedAccount');
    await expect(f.router.renounceOwnership()).to.be.revertedWithCustomError(f.router, 'RenounceDisabled');
  });
});

describe('REGRESSION JebiRouter — checked and sound (assert the SAFE behaviour)', () => {
  it('a standing ERC-20 allowance to the router cannot be spent by another caller', async () => {
    const f = await tokenFixture();
    await (await f.usdc.mint(f.alice.address, 1_000_000n)).wait();
    await (await f.usdc.connect(f.alice).approve(f.routerAddr, ethers.MaxUint256)).wait();
    const data = f.target.interface.encodeFunctionData('steal', [await f.usdc.getAddress(), f.alice.address, 1_000_000n]);
    await expect(f.router.connect(f.attacker).route(f.targetAddr, data, ethers.ZeroAddress, ethers.ZeroHash, M)).to.be.reverted;
    expect(await f.usdc.balanceOf(f.alice.address)).to.equal(1_000_000n);
  });

  it('naming a token the vault holds, the input token, or duplicates in `sweep` returns nothing extra', async () => {
    const f = await tokenFixture();
    const amountIn = 1_000_000n;
    const total = amountIn + feeUp(amountIn, FEE);
    await (await f.usdc.mint(f.alice.address, total)).wait();
    await (await f.usdc.connect(f.alice).approve(f.routerAddr, total)).wait();
    const usdcAddr = await f.usdc.getAddress();
    const outAddr = await f.out.getAddress();
    await (await f.router.connect(f.alice).routeToken(f.targetAddr, f.target.interface.encodeFunctionData('buy', [usdcAddr, amountIn, outAddr, 7n]), usdcAddr, amountIn, [], f.creator.address, CARD, M)).wait();
    await (await f.usdc.mint(f.attacker.address, 101n)).wait();
    await (await f.usdc.connect(f.attacker).approve(f.routerAddr, 101n)).wait();
    const d2 = f.target.interface.encodeFunctionData('buy', [usdcAddr, 100n, outAddr, 5n]);
    await (await f.router.connect(f.attacker).routeToken(f.targetAddr, d2, usdcAddr, 100n, [outAddr, usdcAddr, outAddr, outAddr], ethers.ZeroAddress, ethers.ZeroHash, M)).wait();
    expect(await f.out.balanceOf(f.attacker.address)).to.equal(5n);
    expect(await f.out.balanceOf(f.routerAddr)).to.equal(7n);
    expect(await f.usdc.balanceOf(f.attacker.address)).to.equal(0n);
    expect(await f.usdc.balanceOf(f.vaultAddr)).to.equal(feeUp(amountIn, FEE) + 1n);
  });

  it('ETH fee math is exact: quote(amount).total forwards exactly `amount` and the router stays solvent', async () => {
    const f = await tokenFixture();
    const ping = await (await ethers.getContractFactory('MockTarget')).deploy();
    await allow(f.router, ping, ['buy']);
    for (const bps of [1, 33, 100, 499, 500]) {
      await (await f.router.setFee(bps, 7000)).wait();
      for (const amount of [1n, 99n, 100n, 101n, 9_999n, 10_001n, 123_456_789_123_456_789n]) {
        const { total } = await f.router.quote(amount);
        await (await f.router.connect(f.alice).route(await ping.getAddress(), ping.interface.encodeFunctionData('buy', [0]), f.creator.address, CARD, 500, { value: total })).wait();
        expect(await ping.lastValue()).to.equal(amount);
      }
    }
    const owed = (await f.router.claimable(f.creator.address)) + (await f.router.claimable(f.treasury.address));
    expect(await f.router.totalClaimable()).to.equal(owed);
    expect(await ethers.provider.getBalance(f.routerAddr)).to.equal(owed);
  });
});
