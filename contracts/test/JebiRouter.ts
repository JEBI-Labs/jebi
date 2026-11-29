import { expect } from 'chai';
import { ethers } from 'hardhat';
import { allow, sel, ethMaxFee, feeUp } from './helpers';

const CARD = '0x' + 'c0'.repeat(32);
const FEE_BPS = 100n; // 1%
const SHARE_BPS = 7000n; // 70%
const MAX = 500; // maxFeeBps for tests that change the fee

async function fixture(feeBps = FEE_BPS, shareBps = SHARE_BPS) {
  const [owner, treasury, creator, alice, bob] = await ethers.getSigners();
  const router = await (await ethers.getContractFactory('JebiRouter')).deploy(owner.address, treasury.address, feeBps, shareBps);
  const routerAddr = await router.getAddress();
  const target = await (await ethers.getContractFactory('MockTarget')).deploy();
  const targetAddr = await target.getAddress();
  await allow(router, target, ['buy', 'ping', 'failString', 'failCustom', 'failEmpty']);
  const S = (n: string) => sel(target.interface, n);
  return { router, routerAddr, target, targetAddr, owner, treasury, creator, alice, bob, S };
}

describe('JebiRouter — ETH routing (V1 parity)', () => {
  describe('construction', () => {
    it('stores the parameters and creates its fee vault', async () => {
      const { router, routerAddr, owner, treasury } = await fixture();
      expect(await router.owner()).to.equal(owner.address);
      expect(await router.treasury()).to.equal(treasury.address);
      expect(await router.feeBps()).to.equal(FEE_BPS);
      expect(await router.creatorShareBps()).to.equal(SHARE_BPS);
      const vault = await ethers.getContractAt('JebiFeeVault', await router.feeVault());
      expect(await vault.router()).to.equal(routerAddr);
    });

    it('enforces the caps, a non-zero owner and a non-zero treasury', async () => {
      const [owner, treasury] = await ethers.getSigners();
      const F = await ethers.getContractFactory('JebiRouter');
      await expect(F.deploy(owner.address, treasury.address, 501, 0)).to.be.revertedWithCustomError(F, 'FeeTooHigh');
      await expect(F.deploy(owner.address, treasury.address, 0, 10001)).to.be.revertedWithCustomError(F, 'CreatorShareTooHigh');
      await expect(F.deploy(owner.address, ethers.ZeroAddress, 100, 0)).to.be.revertedWithCustomError(F, 'ZeroAddress');
      await expect(F.deploy(ethers.ZeroAddress, treasury.address, 100, 0)).to.be.revertedWithCustomError(F, 'OwnableInvalidOwner');
      await expect(F.deploy(owner.address, treasury.address, 500, 10000)).to.not.be.reverted; // inclusive
    });
  });

  describe('fee math', () => {
    it('quote(amount).total forwards exactly amount, across fee levels and awkward amounts', async () => {
      const { router, target, targetAddr, alice, S } = await fixture();
      const amounts = [0n, 1n, 99n, 100n, 101n, 12345n, 10n ** 14n, 10n ** 18n + 7n];
      for (const bps of [0n, 1n, 100n, 333n, 500n]) {
        await (await router.setFee(bps, SHARE_BPS)).wait();
        for (const amount of amounts) {
          const [fee, total] = await router.quote(amount);
          expect(fee).to.equal((amount * bps) / 10000n);
          expect(total).to.equal(amount + fee);
          expect(ethMaxFee(total, bps)).to.equal(fee, `bps=${bps} amount=${amount}`);
        }
      }
      await (await router.setFee(333, SHARE_BPS)).wait();
      const amount = 10n ** 15n + 3n;
      const [fee, total] = await router.quote(amount);
      const data = target.interface.encodeFunctionData('buy', [0]);
      await expect(router.connect(alice).route(targetAddr, data, ethers.ZeroAddress, CARD, MAX, { value: total }))
        .to.emit(router, 'CallRouted')
        .withArgs(alice.address, targetAddr, ethers.ZeroAddress, CARD, S('buy'), amount, fee, 0);
      expect(await target.lastValue()).to.equal(amount);
    });

    it('splits the fee between creator and treasury, and the router holds exactly what it owes', async () => {
      const { router, routerAddr, target, targetAddr, alice, creator, treasury } = await fixture(250n, 3000n);
      const amount = ethers.parseEther('1');
      const [fee, total] = await router.quote(amount);
      expect(fee).to.equal(ethers.parseEther('0.025'));
      const cut = (fee * 3000n) / 10000n;
      const data = target.interface.encodeFunctionData('buy', [0]);
      await expect(router.connect(alice).route(targetAddr, data, creator.address, CARD, MAX, { value: total }))
        .to.changeEtherBalances([alice, target, router], [-total, amount, fee]);
      expect(await router.claimable(creator.address)).to.equal(cut);
      expect(await router.claimable(treasury.address)).to.equal(fee - cut);
      expect(await router.totalClaimable()).to.equal(fee);
      expect(await ethers.provider.getBalance(routerAddr)).to.equal(fee);
    });

    it('gives the whole fee to the treasury when creator is the zero address', async () => {
      const { router, alice, bob, treasury } = await fixture();
      const [fee, total] = await router.quote(ethers.parseEther('0.5'));
      await (await router.connect(alice).pay(bob.address, ethers.ZeroAddress, CARD, FEE_BPS, { value: total })).wait();
      expect(await router.claimable(treasury.address)).to.equal(fee);
      expect(await router.claimable(ethers.ZeroAddress)).to.equal(0);
    });

    it('charges nothing with feeBps = 0', async () => {
      const { router, target, targetAddr, alice, creator, treasury, S } = await fixture(0n, SHARE_BPS);
      const data = target.interface.encodeFunctionData('buy', [0]);
      await expect(router.connect(alice).route(targetAddr, data, creator.address, CARD, 0, { value: 1000 }))
        .to.emit(router, 'CallRouted')
        .withArgs(alice.address, targetAddr, creator.address, CARD, S('buy'), 1000, 0, 0);
      expect(await target.lastValue()).to.equal(1000);
      expect(await router.claimable(creator.address)).to.equal(0);
      expect(await router.claimable(treasury.address)).to.equal(0);
    });

    it('ETH dust below 1/feeBps wei rounds the fee down to zero (exact quote parity)', async () => {
      const { router, target, targetAddr, alice, S } = await fixture();
      const data = target.interface.encodeFunctionData('buy', [0]);
      await expect(router.connect(alice).route(targetAddr, data, ethers.ZeroAddress, CARD, FEE_BPS, { value: 100 }))
        .to.emit(router, 'CallRouted')
        .withArgs(alice.address, targetAddr, ethers.ZeroAddress, CARD, S('buy'), 100, 0, 0);
    });
  });

  describe('route', () => {
    it('routes a zero-value call to a non-payable function, with zero fee', async () => {
      const { router, target, targetAddr, alice, creator, routerAddr, S } = await fixture();
      const data = target.interface.encodeFunctionData('ping');
      await expect(router.connect(alice).route(targetAddr, data, creator.address, CARD, FEE_BPS))
        .to.emit(router, 'CallRouted')
        .withArgs(alice.address, targetAddr, creator.address, CARD, S('ping'), 0, 0, 0);
      expect(await target.calls()).to.equal(1);
      expect(await target.lastCaller()).to.equal(routerAddr);
    });

    it('returns the target return data', async () => {
      const { router, target, targetAddr, alice } = await fixture();
      const data = target.interface.encodeFunctionData('ping');
      const ret = await router.connect(alice).route.staticCall(targetAddr, data, ethers.ZeroAddress, CARD, FEE_BPS);
      expect(ethers.AbiCoder.defaultAbiCoder().decode(['uint256'], ret)[0]).to.equal(1);
    });

    it('calls only allowed (target, selector) pairs; never the router, empty calldata, or a de-listed pair', async () => {
      const { router, routerAddr, target, targetAddr, alice, S } = await fixture();
      const other = await (await ethers.getContractFactory('MockTarget')).deploy();
      const otherAddr = await other.getAddress();
      const data = target.interface.encodeFunctionData('ping');
      await expect(router.connect(alice).route(otherAddr, data, ethers.ZeroAddress, CARD, FEE_BPS))
        .to.be.revertedWithCustomError(router, 'CallNotAllowed').withArgs(otherAddr, S('ping'));
      await expect(router.connect(alice).route(routerAddr, router.interface.encodeFunctionData('withdraw'), ethers.ZeroAddress, CARD, FEE_BPS))
        .to.be.revertedWithCustomError(router, 'CallNotAllowed');
      await expect(router.connect(alice).route(targetAddr, '0x', ethers.ZeroAddress, CARD, FEE_BPS, { value: 100 }))
        .to.be.revertedWithCustomError(router, 'MissingSelector');
      await expect(router.connect(alice).route(targetAddr, '0x123456', ethers.ZeroAddress, CARD, FEE_BPS))
        .to.be.revertedWithCustomError(router, 'MissingSelector');
      // A selector of the same target that was never allowed.
      const lv = target.interface.encodeFunctionData('lastValue');
      await expect(router.connect(alice).route(targetAddr, lv, ethers.ZeroAddress, CARD, FEE_BPS)).to.be.revertedWithCustomError(router, 'CallNotAllowed');
      await expect(router.setCall(targetAddr, S('ping'), false)).to.emit(router, 'CallAllowed').withArgs(targetAddr, S('ping'), false);
      await expect(router.connect(alice).route(targetAddr, data, ethers.ZeroAddress, CARD, FEE_BPS)).to.be.revertedWithCustomError(router, 'CallNotAllowed');
    });

    it('bubbles up the target revert reason and keeps no fee', async () => {
      const { router, target, targetAddr, alice, treasury } = await fixture();
      const opts = { value: ethers.parseEther('0.0101') };
      await expect(router.connect(alice).route(targetAddr, target.interface.encodeFunctionData('failString'), ethers.ZeroAddress, CARD, FEE_BPS, opts))
        .to.be.revertedWith('target says no');
      await expect(router.connect(alice).route(targetAddr, target.interface.encodeFunctionData('failCustom'), ethers.ZeroAddress, CARD, FEE_BPS, opts))
        .to.be.revertedWithCustomError(target, 'Nope').withArgs(42);
      await expect(router.connect(alice).route(targetAddr, target.interface.encodeFunctionData('failEmpty'), ethers.ZeroAddress, CARD, FEE_BPS, opts))
        .to.be.revertedWithCustomError(router, 'FailedCall');
      await expect(router.connect(alice).route(targetAddr, target.interface.encodeFunctionData('ping'), ethers.ZeroAddress, CARD, FEE_BPS, opts)).to.be.reverted;
      expect(await router.claimable(treasury.address)).to.equal(0);
    });

    it('charges the fee on what the target kept: a refund comes back with the unearned fee, accrued fees untouched', async () => {
      const { router, routerAddr, target, targetAddr, alice, bob, creator, treasury, S } = await fixture();
      const [prevFee, prevTotal] = await router.quote(ethers.parseEther('1'));
      await (await router.connect(bob).pay(bob.address, creator.address, CARD, FEE_BPS, { value: prevTotal })).wait();
      expect(await ethers.provider.getBalance(routerAddr)).to.equal(prevFee);

      const amount = ethers.parseEther('0.2');
      const refund = ethers.parseEther('0.05');
      const [, total] = await router.quote(amount);
      const spent = amount - refund;
      const fee = feeUp(spent, FEE_BPS);
      const data = target.interface.encodeFunctionData('buy', [refund]);
      const tx = router.connect(alice).route(targetAddr, data, creator.address, CARD, FEE_BPS, { value: total });
      await expect(tx).to.changeEtherBalances([alice, target, router], [-(spent + fee), spent, fee]);
      await expect(tx).to.emit(router, 'CallRouted').withArgs(alice.address, targetAddr, creator.address, CARD, S('buy'), spent, fee, (fee * SHARE_BPS) / 10000n);
      expect(await ethers.provider.getBalance(routerAddr)).to.equal(prevFee + fee);
      expect((await router.claimable(creator.address)) + (await router.claimable(treasury.address))).to.equal(prevFee + fee);
      expect(await router.totalClaimable()).to.equal(prevFee + fee);
    });

    it('rejects stray ETH sent straight to the router', async () => {
      const { router, routerAddr, alice } = await fixture();
      await expect(alice.sendTransaction({ to: routerAddr, value: 1 })).to.be.revertedWithCustomError(router, 'UnexpectedEther');
    });
  });

  describe('pay', () => {
    it('pays a recipient with the commission on top', async () => {
      const { router, alice, bob, creator, treasury } = await fixture();
      const amount = ethers.parseEther('0.0001');
      const [fee, total] = await router.quote(amount);
      const cut = (fee * SHARE_BPS) / 10000n;
      const tx = router.connect(alice).pay(bob.address, creator.address, CARD, FEE_BPS, { value: total });
      await expect(tx).to.emit(router, 'Paid').withArgs(alice.address, bob.address, creator.address, CARD, amount, fee, cut);
      await expect(tx).to.changeEtherBalances([alice, bob, router], [-total, amount, fee]);
      expect(await router.claimable(creator.address)).to.equal(cut);
      expect(await router.claimable(treasury.address)).to.equal(fee - cut);
    });

    it('needs no allowlist, but rejects zero value and the zero address, router or vault as recipient', async () => {
      const { router, routerAddr, targetAddr, alice } = await fixture();
      await expect(router.connect(alice).pay(targetAddr, ethers.ZeroAddress, CARD, FEE_BPS, { value: 1 })).to.be.reverted; // no receive()
      await expect(router.connect(alice).pay(ethers.ZeroAddress, ethers.ZeroAddress, CARD, FEE_BPS, { value: 1 }))
        .to.be.revertedWithCustomError(router, 'InvalidRecipient').withArgs(ethers.ZeroAddress);
      await expect(router.connect(alice).pay(routerAddr, ethers.ZeroAddress, CARD, FEE_BPS, { value: 1 })).to.be.revertedWithCustomError(router, 'InvalidRecipient');
      await expect(router.connect(alice).pay(await router.feeVault(), ethers.ZeroAddress, CARD, FEE_BPS, { value: 1 })).to.be.revertedWithCustomError(router, 'InvalidRecipient');
      await expect(router.connect(alice).pay(alice.address, ethers.ZeroAddress, CARD, FEE_BPS)).to.be.revertedWithCustomError(router, 'ZeroAmount');
    });

    it('rejects the router or its vault as creator (their balance could never be withdrawn)', async () => {
      const { router, routerAddr, alice, bob } = await fixture();
      await expect(router.connect(alice).pay(bob.address, routerAddr, CARD, FEE_BPS, { value: 1010 })).to.be.revertedWithCustomError(router, 'InvalidCreator');
      await expect(router.connect(alice).pay(bob.address, await router.feeVault(), CARD, FEE_BPS, { value: 1010 })).to.be.revertedWithCustomError(router, 'InvalidCreator');
    });
  });

  describe('withdraw', () => {
    it('lets creator and treasury pull their balances once', async () => {
      const { router, alice, bob, creator, treasury } = await fixture();
      const [fee, total] = await router.quote(ethers.parseEther('2'));
      await (await router.connect(alice).pay(bob.address, creator.address, CARD, FEE_BPS, { value: total })).wait();
      const cut = (fee * SHARE_BPS) / 10000n;
      await expect(router.connect(creator).withdraw()).to.emit(router, 'Withdrawn').withArgs(creator.address, cut);
      expect(await router.claimable(creator.address)).to.equal(0);
      await expect(router.connect(treasury).withdraw()).to.changeEtherBalances([treasury, router], [fee - cut, -(fee - cut)]);
      await expect(router.connect(creator).withdraw()).to.be.revertedWithCustomError(router, 'NothingToWithdraw');
      expect(await router.totalClaimable()).to.equal(0);
    });

    it('keeps balances credited to an old treasury claimable after setTreasury', async () => {
      const { router, alice, bob, treasury } = await fixture();
      const [fee, total] = await router.quote(ethers.parseEther('1'));
      await (await router.connect(alice).pay(bob.address, ethers.ZeroAddress, CARD, FEE_BPS, { value: total })).wait();
      await (await router.setTreasury(alice.address)).wait();
      expect(await router.claimable(treasury.address)).to.equal(fee);
      await expect(router.connect(treasury).withdraw()).to.changeEtherBalance(treasury, fee);
    });
  });

  describe('reentrancy', () => {
    async function withAttacker() {
      const f = await fixture();
      const attacker = await (await ethers.getContractFactory('ReentrantTarget')).deploy(f.routerAddr);
      const attackerAddr = await attacker.getAddress();
      await allow(f.router, attacker, ['attack']);
      return { ...f, attacker, attackerAddr };
    }

    it('blocks a malicious target re-entering route, pay or withdraw', async () => {
      const { router, attacker, attackerAddr, alice } = await withAttacker();
      const data = attacker.interface.encodeFunctionData('attack');
      for (const mode of [0, 1, 2]) {
        await (await attacker.setMode(mode)).wait();
        await expect(router.connect(alice).route(attackerAddr, data, ethers.ZeroAddress, CARD, FEE_BPS, { value: 1010 }), `mode ${mode}`)
          .to.be.revertedWithCustomError(router, 'ReentrancyGuardReentrantCall');
      }
    });

    it('blocks a malicious pay recipient re-entering', async () => {
      const { router, attacker, attackerAddr, alice } = await withAttacker();
      for (const mode of [1, 2]) {
        await (await attacker.setMode(mode)).wait();
        await expect(router.connect(alice).pay(attackerAddr, ethers.ZeroAddress, CARD, FEE_BPS, { value: 1010 }))
          .to.be.revertedWithCustomError(router, 'ReentrancyGuardReentrantCall');
      }
    });

    it('blocks a malicious creator re-entering withdraw', async () => {
      const { router, routerAddr, alice, bob } = await fixture();
      const thief = await (await ethers.getContractFactory('ReentrantWithdrawer')).deploy(routerAddr);
      const thiefAddr = await thief.getAddress();
      for (const c of [thiefAddr, bob.address]) {
        const [, total] = await router.quote(ethers.parseEther('1'));
        await (await router.connect(alice).pay(alice.address, c, CARD, FEE_BPS, { value: total })).wait();
      }
      const before = await router.claimable(thiefAddr);
      expect(before).to.be.gt(0);
      await expect(thief.pull()).to.be.revertedWithCustomError(router, 'ReentrancyGuardReentrantCall');
      expect(await router.claimable(thiefAddr)).to.equal(before);
      expect(await thief.received()).to.equal(0);
    });
  });

  describe('owner', () => {
    it('restricts every setter to the owner', async () => {
      const { router, targetAddr, alice, S } = await fixture();
      const r = router.connect(alice);
      for (const call of [
        r.setCall(targetAddr, S('buy'), true),
        r.setCalls([targetAddr], [S('buy')], true),
        r.setWatchToken(targetAddr, ethers.ZeroAddress),
        r.setFee(10, 10),
        r.setTreasury(alice.address),
        r.pause(),
        r.unpause(),
        r.rescueERC20(targetAddr, alice.address, 1n),
        r.rescueERC721(targetAddr, 1n, alice.address),
        r.rescueETH(alice.address),
        r.renounceOwnership(),
        r.transferOwnership(alice.address),
      ]) {
        await expect(call).to.be.revertedWithCustomError(router, 'OwnableUnauthorizedAccount').withArgs(alice.address);
      }
    });

    it('caps setFee and rejects a zero, router or vault treasury', async () => {
      const { router, routerAddr, alice } = await fixture();
      await expect(router.setFee(501, 0)).to.be.revertedWithCustomError(router, 'FeeTooHigh').withArgs(501);
      await expect(router.setFee(0, 10001)).to.be.revertedWithCustomError(router, 'CreatorShareTooHigh').withArgs(10001);
      await expect(router.setFee(500, 10000)).to.emit(router, 'FeeUpdated').withArgs(500, 10000);
      await expect(router.setTreasury(ethers.ZeroAddress)).to.be.revertedWithCustomError(router, 'ZeroAddress');
      await expect(router.setTreasury(routerAddr)).to.be.revertedWithCustomError(router, 'InvalidTreasury');
      await expect(router.setTreasury(await router.feeVault())).to.be.revertedWithCustomError(router, 'InvalidTreasury');
      await expect(router.setTreasury(alice.address)).to.emit(router, 'TreasuryUpdated').withArgs(alice.address);
    });

    it('allows only contract targets, never the router, vault or Permit2, never a zero or token-moving selector; batches', async () => {
      const { router, routerAddr, alice, S } = await fixture();
      const F = await ethers.getContractFactory('MockTarget');
      const a = await (await F.deploy()).getAddress();
      const b = await (await F.deploy()).getAddress();
      await expect(router.setCall(alice.address, S('buy'), true)).to.be.revertedWithCustomError(router, 'NotAContract').withArgs(alice.address);
      await expect(router.setCall(routerAddr, S('buy'), true)).to.be.revertedWithCustomError(router, 'TargetNotAllowed');
      await expect(router.setCall(await router.feeVault(), S('buy'), true)).to.be.revertedWithCustomError(router, 'TargetNotAllowed');
      await expect(router.setCall('0x000000000022D473030F116dDEE9F6B43aC78BA3', S('buy'), true)).to.be.revertedWithCustomError(router, 'TargetNotAllowed');
      await expect(router.setCall(a, '0x00000000', true)).to.be.revertedWithCustomError(router, 'ForbiddenSelector');
      await expect(router.setCalls([a], [S('buy'), S('ping')], true)).to.be.revertedWithCustomError(router, 'LengthMismatch');
      await expect(router.setCalls([a, b], [S('buy'), S('ping')], true))
        .to.emit(router, 'CallAllowed').withArgs(a, S('buy'), true)
        .and.to.emit(router, 'CallAllowed').withArgs(b, S('ping'), true);
      expect(await router.allowedCall(a, S('buy'))).to.equal(true);
      expect(await router.allowedCall(a, S('ping'))).to.equal(false);
      await (await router.setCalls([a, b], [S('buy'), S('ping')], false)).wait();
      expect(await router.allowedCall(a, S('buy'))).to.equal(false);
      // Disallowing needs no code.
      await expect(router.setCall(alice.address, S('buy'), false)).to.emit(router, 'CallAllowed').withArgs(alice.address, S('buy'), false);
    });

    it('refuses to allow the standard token transfer / approval / permit / ERC-4626 withdraw selectors', async () => {
      const { router, targetAddr } = await fixture();
      const sigs = [
        'approve(address,uint256)', 'transfer(address,uint256)', 'transferFrom(address,address,uint256)',
        'increaseAllowance(address,uint256)', 'permit(address,address,uint256,uint256,uint8,bytes32,bytes32)',
        'burnFrom(address,uint256)', 'transferAndCall(address,uint256,bytes)', 'send(address,uint256,bytes)',
        'operatorSend(address,address,uint256,bytes,bytes)', 'authorizeOperator(address)', 'setApprovalForAll(address,bool)',
        'safeTransferFrom(address,address,uint256)', 'safeTransferFrom(address,address,uint256,bytes)',
        'safeTransferFrom(address,address,uint256,uint256,bytes)', 'safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)',
        'withdraw(uint256,address,address)', 'redeem(uint256,address,address)', 'multicall(bytes[])',
      ];
      for (const s of sigs) {
        await expect(router.setCall(targetAddr, ethers.id(s).slice(0, 10), true), s).to.be.revertedWithCustomError(router, 'ForbiddenSelector');
      }
    });

    it('renounceOwnership is disabled; ownership moves in two steps', async () => {
      const { router, owner, alice } = await fixture();
      await expect(router.renounceOwnership()).to.be.revertedWithCustomError(router, 'RenounceDisabled');
      await (await router.transferOwnership(alice.address)).wait();
      expect(await router.owner()).to.equal(owner.address);
      expect(await router.pendingOwner()).to.equal(alice.address);
      await (await router.connect(alice).acceptOwnership()).wait();
      expect(await router.owner()).to.equal(alice.address);
    });

    it('pause stops route and pay, never withdrawals', async () => {
      const { router, target, targetAddr, alice, bob, creator } = await fixture();
      const [, total] = await router.quote(10_000n);
      await (await router.connect(alice).pay(bob.address, creator.address, CARD, FEE_BPS, { value: total })).wait();
      await expect(router.pause()).to.emit(router, 'Paused');
      const data = target.interface.encodeFunctionData('ping');
      await expect(router.connect(alice).route(targetAddr, data, creator.address, CARD, FEE_BPS)).to.be.revertedWithCustomError(router, 'EnforcedPause');
      await expect(router.connect(alice).pay(bob.address, creator.address, CARD, FEE_BPS, { value: total })).to.be.revertedWithCustomError(router, 'EnforcedPause');
      await expect(router.connect(creator).withdraw()).to.emit(router, 'Withdrawn');
      await expect(router.unpause()).to.emit(router, 'Unpaused');
      await expect(router.connect(alice).route(targetAddr, data, creator.address, CARD, FEE_BPS)).to.emit(router, 'CallRouted');
    });

    it('setWatchToken needs a contract token (or zero to clear) and emits', async () => {
      const { router, targetAddr, alice } = await fixture();
      await expect(router.setWatchToken(targetAddr, alice.address)).to.be.revertedWithCustomError(router, 'InvalidToken');
      await expect(router.setWatchToken(ethers.ZeroAddress, targetAddr)).to.be.revertedWithCustomError(router, 'ZeroAddress');
      const tok = await (await ethers.getContractFactory('MockERC20')).deploy('T', 'T', 18);
      await expect(router.setWatchToken(targetAddr, await tok.getAddress())).to.emit(router, 'WatchTokenSet').withArgs(targetAddr, await tok.getAddress());
      await expect(router.setWatchToken(targetAddr, ethers.ZeroAddress)).to.emit(router, 'WatchTokenSet').withArgs(targetAddr, ethers.ZeroAddress);
    });
  });
});
