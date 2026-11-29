import { expect } from 'chai';
import { ethers } from 'hardhat';

// The two attester ids JEBI accepts on GIWA Sepolia (packages/core/src/chain.ts).
const UPBIT = '0xd99b42e778498aa3c9c1f6a012359130252780511687a35982e8e52735453034';
const GIWA_TESTNET = '0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678';
const OTHER = '0x' + '77'.repeat(32);

async function fixture() {
  const [owner, alice, bob, carol] = await ethers.getSigners();
  const scroll = await (await ethers.getContractFactory('MockDojangScroll')).deploy();
  const names = await (await ethers.getContractFactory('JebiNames')).deploy(await scroll.getAddress(), owner.address);
  await (await names.setAttesterId(UPBIT, true)).wait();
  await (await names.setAttesterId(GIWA_TESTNET, true)).wait();
  // alice: Upbit KYC; bob: GIWA testnet faucet verification; carol: nothing.
  await (await scroll.setVerified(alice.address, UPBIT, true)).wait();
  await (await scroll.setVerified(bob.address, GIWA_TESTNET, true)).wait();
  return { scroll, names, owner, alice, bob, carol };
}

describe('JebiNames', () => {
  it('a Dojang-verified wallet claims a name (either accepted attester)', async () => {
    const { names, alice, bob } = await fixture();
    await expect(names.connect(alice).claim('jebi-dev')).to.emit(names, 'NameClaimed').withArgs(alice.address, 'jebi-dev');
    await expect(names.connect(bob).claim('bob')).to.emit(names, 'NameClaimed').withArgs(bob.address, 'bob');
    expect(await names.nameOf(alice.address)).to.equal('jebi-dev');
    expect(await names.ownerOfName(ethers.keccak256(ethers.toUtf8Bytes('jebi-dev')))).to.equal(alice.address);
    expect(await names.resolve('jebi-dev')).to.equal(alice.address);
    expect(await names.resolve('nobody')).to.equal(ethers.ZeroAddress);
  });

  describe('Dojang gate', () => {
    it('rejects an unverified wallet', async () => {
      const { names, carol } = await fixture();
      expect(await names.isVerified(carol.address)).to.equal(false);
      await expect(names.connect(carol).claim('carol')).to.be.revertedWithCustomError(names, 'NotVerified').withArgs(carol.address);
    });

    it('rejects a verification by an attester that is not accepted', async () => {
      const { scroll, names, carol } = await fixture();
      await (await scroll.setVerified(carol.address, OTHER, true)).wait();
      await expect(names.connect(carol).claim('carol')).to.be.revertedWithCustomError(names, 'NotVerified');
    });

    it('follows the scroll: an expired or revoked verification no longer claims', async () => {
      const { scroll, names, alice } = await fixture();
      await (await scroll.setVerified(alice.address, UPBIT, false)).wait();
      await expect(names.connect(alice).claim('alice')).to.be.revertedWithCustomError(names, 'NotVerified');
    });

    it('a reverting lookup for one attester does not block the others', async () => {
      const { scroll, names, bob } = await fixture();
      await (await scroll.setRevertingId(UPBIT)).wait();
      await expect(names.connect(bob).claim('bob')).to.emit(names, 'NameClaimed');
    });

    it('the owner manages the attester set; nobody else can', async () => {
      const { names, owner, alice, bob } = await fixture();
      expect(await names.attesterIds()).to.deep.equal([UPBIT, GIWA_TESTNET]);
      await expect(names.connect(alice).setAttesterId(OTHER, true)).to.be.revertedWithCustomError(names, 'OwnableUnauthorizedAccount');
      await expect(names.setAttesterId(GIWA_TESTNET, false)).to.emit(names, 'AttesterIdSet').withArgs(GIWA_TESTNET, false);
      await (await names.setAttesterId(GIWA_TESTNET, false)).wait(); // idempotent
      await (await names.setAttesterId(UPBIT, true)).wait(); // idempotent
      expect(await names.attesterIds()).to.deep.equal([UPBIT]);
      await expect(names.connect(bob).claim('bob')).to.be.revertedWithCustomError(names, 'NotVerified');
      for (let i = 0; i < 7; i++) await (await names.setAttesterId(ethers.toBeHex(i + 1, 32), true)).wait();
      await expect(names.setAttesterId(ethers.toBeHex(99, 32), true)).to.be.revertedWithCustomError(names, 'TooManyAttesters');
      await expect(names.renounceOwnership()).to.be.revertedWithCustomError(names, 'RenounceDisabled');
      expect(await names.owner()).to.equal(owner.address);
    });

    it('needs a scroll address', async () => {
      const [owner] = await ethers.getSigners();
      const F = await ethers.getContractFactory('JebiNames');
      await expect(F.deploy(ethers.ZeroAddress, owner.address)).to.be.revertedWithCustomError(F, 'ZeroAddress');
      await expect(F.deploy(owner.address, ethers.ZeroAddress)).to.be.revertedWithCustomError(F, 'OwnableInvalidOwner');
    });
  });

  it('allows only one name per wallet, and each name once', async () => {
    const { scroll, names, alice, bob } = await fixture();
    await (await names.connect(alice).claim('alice')).wait();
    await expect(names.connect(alice).claim('alice-two')).to.be.revertedWithCustomError(names, 'AlreadyHasName');
    await (await scroll.setVerified(bob.address, UPBIT, true)).wait();
    await expect(names.connect(bob).claim('alice')).to.be.revertedWithCustomError(names, 'NameTaken').withArgs('alice');
  });

  it('is soulbound: no function moves a name', async () => {
    const { names } = await fixture();
    const fns = names.interface.fragments.filter((x) => x.type === 'function').map((x) => (x as any).name);
    for (const banned of ['transfer', 'transferFrom', 'release', 'burn', 'setName', 'safeTransferFrom']) expect(fns).to.not.include(banned);
  });

  it('rejects malformed names and accepts the length boundaries', async () => {
    const { scroll, names, alice, bob } = await fixture();
    for (const name of ['ab', 'a'.repeat(33), 'UPPER', 'has_underscore', '-lead', 'trail-', 'has space', 'dot.name']) {
      await expect(names.connect(alice).claim(name), name).to.be.revertedWithCustomError(names, 'InvalidName');
    }
    await (await scroll.setVerified(bob.address, UPBIT, true)).wait();
    await (await names.connect(alice).claim('abc')).wait();
    await (await names.connect(bob).claim('a'.repeat(32))).wait();
    expect(await names.resolve('abc')).to.equal(alice.address);
    expect(await names.resolve('a'.repeat(32))).to.equal(bob.address);
  });
});
