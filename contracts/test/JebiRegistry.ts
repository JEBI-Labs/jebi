import { expect } from 'chai';
import { ethers } from 'hardhat';

const S = { None: 0n, Proposed: 1n, Verified: 2n, Revoked: 3n };
const SPEC = ethers.id('spec-v1');
const SEL = ethers.id('act(uint256)').slice(0, 10);
const coder = ethers.AbiCoder.defaultAbiCoder();
const proposalId = (slug: string, registrant: string) => ethers.keccak256(coder.encode(['string', 'address'], [slug, registrant]));

async function fixture() {
  const [owner, partner, other] = await ethers.getSigners();
  const reg = await (await ethers.getContractFactory('JebiRegistry')).deploy(owner.address);
  const owned = await (await ethers.getContractFactory('OwnedTarget')).deploy(partner.address);
  const role = await (await ethers.getContractFactory('RoleTarget')).deploy(partner.address);
  const bare = await (await ethers.getContractFactory('BareTarget')).deploy();
  const weird = await (await ethers.getContractFactory('WeirdTarget')).deploy();
  const { chainId } = await ethers.provider.getNetwork();
  const entry = (slug: string, target: string, over: Record<string, unknown> = {}) => ({
    slug, target, selector: SEL, ethSend: false, chainId, specHash: SPEC, uri: `https://jebi.test/api/registry/${slug}`, ...over,
  });
  return { reg, owned, role, bare, weird, owner, partner, other, chainId, entry };
}

describe('JebiRegistry', () => {
  it('register → Verified under keccak256(slug), with every field stored and events emitted', async () => {
    const f = await fixture();
    const t = await f.owned.getAddress();
    const id = ethers.id('jebi.nft.mint');
    await expect(f.reg.register(f.entry('jebi.nft.mint', t)))
      .to.emit(f.reg, 'BlockRegistered').withArgs(id, 'jebi.nft.mint', t, SEL, false, f.chainId, SPEC, 'https://jebi.test/api/registry/jebi.nft.mint')
      .and.to.emit(f.reg, 'BlockStatusChanged').withArgs(id, S.None, S.Verified);
    const b = await f.reg.getBlock(id);
    expect([b.slug, b.target, b.selector, b.ethSend, b.chainId, b.status, b.registrant, b.specHash])
      .to.deep.equal(['jebi.nft.mint', t, SEL, false, f.chainId, S.Verified, f.owner.address, SPEC]);
    expect(await f.reg.idOf('jebi.nft.mint')).to.equal(id);
    expect(await f.reg.isVerified(id)).to.equal(true);
    expect(await f.reg.isVerifiedCall(t, SEL)).to.equal(true);
    expect(await f.reg.isVerifiedCall(t, '0x12345678')).to.equal(false);
  });

  it('registerMany batches, counts and pages per status, and records other-chain blocks without counting their calls', async () => {
    const f = await fixture();
    const t = await f.owned.getAddress();
    await (await f.reg.registerMany([
      f.entry('a.one', t),
      f.entry('b.two', ethers.ZeroAddress, { selector: '0x00000000' }),
      f.entry('giwa.bridge.deposit-eth', t, { chainId: 11155111n }),
    ])).wait();
    expect(await f.reg.verifiedCount()).to.equal(3n);
    expect(await f.reg.proposedCount()).to.equal(0n);
    expect(await f.reg.blockIds(S.Verified, 0, 10)).to.deep.equal([ethers.id('a.one'), ethers.id('b.two'), ethers.id('giwa.bridge.deposit-eth')]);
    expect(await f.reg.blockIds(S.Verified, 1, 1)).to.deep.equal([ethers.id('b.two')]);
    expect(await f.reg.blockIds(S.Verified, 5, 10)).to.deep.equal([]);
    const [ids, blocks] = await f.reg.blocksPage(S.Verified, 0, 2);
    expect(ids.length).to.equal(2);
    expect(blocks[1].slug).to.equal('b.two');
    await (await f.reg.revoke(ethers.id('a.one'))).wait();
    expect(await f.reg.isVerifiedCall(t, SEL)).to.equal(false); // the other-chain block never counted
    expect(await f.reg.blockCount(S.Revoked)).to.equal(1n);
    expect(await f.reg.verifiedCount()).to.equal(2n);
  });

  it('caps a page at MAX_PAGE', async () => {
    const f = await fixture();
    const t = await f.owned.getAddress();
    for (let k = 0; k < 3; k++) await (await f.reg.registerMany(Array.from({ length: 35 }, (_, i) => f.entry(`s.${k * 35 + i}`, t)))).wait();
    expect((await f.reg.blockIds(S.Verified, 0, 1000)).length).to.equal(100);
    expect((await f.reg.blockIds(S.Verified, 100, 1000)).length).to.equal(5);
  });

  it('rejects duplicate Verified slugs, non-canonical slugs, long uris, zero spec hashes, and non-owners', async () => {
    const f = await fixture();
    const t = await f.owned.getAddress();
    await (await f.reg.register(f.entry('dup.slug', t))).wait();
    await expect(f.reg.register(f.entry('dup.slug', t))).to.be.revertedWithCustomError(f.reg, 'AlreadyExists');
    for (const bad of ['', 'ab', 'x'.repeat(65), 'Upper.case', 'has_under', '.lead', 'trail-', 'a..b', 'a.-b', 'sp ace', 'ünï']) {
      await expect(f.reg.register(f.entry(bad, t)), bad).to.be.revertedWithCustomError(f.reg, 'InvalidSlug');
    }
    await (await f.reg.register(f.entry('x'.repeat(64), t))).wait();
    await (await f.reg.register(f.entry('a-b.c-d.e0', t))).wait();
    await expect(f.reg.register(f.entry('long.uri', t, { uri: 'u'.repeat(257) }))).to.be.revertedWithCustomError(f.reg, 'UriTooLong');
    await expect(f.reg.register(f.entry('zero.spec', t, { specHash: ethers.ZeroHash }))).to.be.revertedWithCustomError(f.reg, 'ZeroSpecHash');
    for (const call of [
      f.reg.connect(f.other).register(f.entry('x.y.z', t)),
      f.reg.connect(f.other).registerMany([]),
      f.reg.connect(f.other).revoke(ethers.id('dup.slug')),
      f.reg.connect(f.other).remove(ethers.id('dup.slug')),
      f.reg.connect(f.other).setSpec(ethers.id('dup.slug'), SPEC, ''),
      f.reg.connect(f.other).verify(ethers.id('dup.slug')),
      f.reg.connect(f.other).reject(ethers.id('dup.slug')),
      f.reg.connect(f.other).renounceOwnership(),
    ]) await expect(call).to.be.revertedWithCustomError(f.reg, 'OwnableUnauthorizedAccount');
  });

  it('selector rules: zero only for an ETH send or a creator-chosen target; an ETH send has no selector', async () => {
    const f = await fixture();
    const t = await f.owned.getAddress();
    await expect(f.reg.register(f.entry('zero.sel', t, { selector: '0x00000000' }))).to.be.revertedWithCustomError(f.reg, 'InvalidSelector');
    await expect(f.reg.register(f.entry('send.sel', t, { ethSend: true }))).to.be.revertedWithCustomError(f.reg, 'InvalidSelector');
    await (await f.reg.register(f.entry('eth.send', t, { selector: '0x00000000', ethSend: true }))).wait();
    await (await f.reg.register(f.entry('creator.target', ethers.ZeroAddress, { selector: '0x00000000' }))).wait();
    expect((await f.reg.getBlock(ethers.id('eth.send'))).ethSend).to.equal(true);
  });

  it('Ownable2Step; renounceOwnership disabled', async () => {
    const f = await fixture();
    await expect(f.reg.renounceOwnership()).to.be.revertedWithCustomError(f.reg, 'RenounceDisabled');
    await (await f.reg.transferOwnership(f.other.address)).wait();
    expect(await f.reg.owner()).to.equal(f.owner.address);
    await (await f.reg.connect(f.other).acceptOwnership()).wait();
    expect(await f.reg.owner()).to.equal(f.other.address);
  });

  describe('self-registration', () => {
    it('accepts the Ownable owner of the target under a registrant-namespaced id: Proposed, not a verified call yet', async () => {
      const f = await fixture();
      const t = await f.owned.getAddress();
      const id = proposalId('partner.act', f.partner.address);
      expect(await f.reg.proposalIdOf('partner.act', f.partner.address)).to.equal(id);
      await expect(f.reg.connect(f.partner).propose('partner.act', t, SEL, f.chainId, SPEC, 'ipfs://x'))
        .to.emit(f.reg, 'BlockProposed').withArgs(id, 'partner.act', t, SEL, f.partner.address, SPEC, 'ipfs://x')
        .and.to.emit(f.reg, 'BlockStatusChanged').withArgs(id, S.None, S.Proposed);
      const b = await f.reg.getBlock(id);
      expect(b.status).to.equal(S.Proposed);
      expect(b.registrant).to.equal(f.partner.address);
      expect((await f.reg.getBlock(ethers.id('partner.act'))).status).to.equal(S.None); // curated id untouched
      expect(await f.reg.isVerifiedCall(t, SEL)).to.equal(false);
      expect(await f.reg.openProposals(f.partner.address)).to.equal(1n);
      expect(await f.reg.proposedCount()).to.equal(1n);
      await expect(f.reg.connect(f.partner).propose('partner.act', t, SEL, f.chainId, SPEC, '')).to.be.revertedWithCustomError(f.reg, 'AlreadyExists');
    });

    it('accepts an AccessControl default admin', async () => {
      const f = await fixture();
      await expect(f.reg.connect(f.partner).propose('role.thing', await f.role.getAddress(), SEL, f.chainId, SPEC, '')).to.emit(f.reg, 'BlockProposed');
    });

    it('refuses non-owners, EOAs, contracts without owner()/hasRole, reverting owner(), other chains, zero selectors and bad slugs', async () => {
      const f = await fixture();
      const p = (signer: any, target: string, chainId = f.chainId, selector = SEL, slug = 's.x.y') => f.reg.connect(signer).propose(slug, target, selector, chainId, SPEC, '');
      const owned = await f.owned.getAddress();
      await expect(p(f.other, owned)).to.be.revertedWithCustomError(f.reg, 'NotTargetOwner');
      await expect(p(f.other, await f.role.getAddress())).to.be.revertedWithCustomError(f.reg, 'NotTargetOwner');
      await expect(p(f.partner, f.other.address)).to.be.revertedWithCustomError(f.reg, 'NotAContract');
      await expect(p(f.partner, await f.bare.getAddress())).to.be.revertedWithCustomError(f.reg, 'NotTargetOwner');
      await expect(p(f.partner, await f.weird.getAddress())).to.be.revertedWithCustomError(f.reg, 'NotTargetOwner');
      await expect(p(f.partner, owned, 1n)).to.be.revertedWithCustomError(f.reg, 'WrongChain');
      await expect(p(f.partner, owned, f.chainId, '0x00000000')).to.be.revertedWithCustomError(f.reg, 'InvalidSelector');
      await expect(p(f.partner, owned, f.chainId, SEL, 'BAD')).to.be.revertedWithCustomError(f.reg, 'InvalidSlug');
      expect(await f.reg.controls(owned, f.partner.address)).to.equal(true);
      expect(await f.reg.controls(await f.bare.getAddress(), f.partner.address)).to.equal(false);
      expect(await f.reg.controls(f.other.address, f.partner.address)).to.equal(false);
    });

    it('caps open proposals per registrant; review or cancel frees a slot', async () => {
      const f = await fixture();
      const t = await f.owned.getAddress();
      for (let i = 0; i < 5; i++) await (await f.reg.connect(f.partner).propose(`p.n${i}`, t, SEL, f.chainId, SPEC, '')).wait();
      await expect(f.reg.connect(f.partner).propose('p.n5', t, SEL, f.chainId, SPEC, '')).to.be.revertedWithCustomError(f.reg, 'TooManyOpenProposals');
      await (await f.reg.reject(proposalId('p.n0', f.partner.address))).wait();
      await (await f.reg.connect(f.partner).propose('p.n5', t, SEL, f.chainId, SPEC, '')).wait();
      await expect(f.reg.connect(f.other).cancel(proposalId('p.n1', f.partner.address))).to.be.revertedWithCustomError(f.reg, 'NotRegistrant');
      await expect(f.reg.connect(f.partner).cancel(proposalId('p.n1', f.partner.address))).to.emit(f.reg, 'BlockRemoved');
      await (await f.reg.connect(f.partner).propose('p.n6', t, SEL, f.chainId, SPEC, '')).wait();
      expect(await f.reg.openProposals(f.partner.address)).to.equal(5n);
      await expect(f.reg.connect(f.partner).cancel(proposalId('p.n0', f.partner.address))).to.be.revertedWithCustomError(f.reg, 'InvalidTransition'); // rejected, not open
    });
  });

  describe('transitions', () => {
    async function proposed() {
      const f = await fixture();
      const t = await f.owned.getAddress();
      await (await f.reg.connect(f.partner).propose('p.act', t, SEL, f.chainId, SPEC, '')).wait();
      return { ...f, t, id: proposalId('p.act', f.partner.address) };
    }

    it('Proposed → Verified → Revoked → Verified, keeping isVerifiedCall, counts and open proposals in step', async () => {
      const f = await proposed();
      await expect(f.reg.verify(f.id)).to.emit(f.reg, 'BlockStatusChanged').withArgs(f.id, S.Proposed, S.Verified);
      expect(await f.reg.isVerifiedCall(f.t, SEL)).to.equal(true);
      expect(await f.reg.openProposals(f.partner.address)).to.equal(0n);
      await expect(f.reg.verify(f.id)).to.be.revertedWithCustomError(f.reg, 'InvalidTransition');
      await expect(f.reg.revoke(f.id)).to.emit(f.reg, 'BlockStatusChanged').withArgs(f.id, S.Verified, S.Revoked);
      expect(await f.reg.isVerifiedCall(f.t, SEL)).to.equal(false);
      await expect(f.reg.revoke(f.id)).to.be.revertedWithCustomError(f.reg, 'InvalidTransition');
      await expect(f.reg.verify(f.id)).to.emit(f.reg, 'BlockStatusChanged').withArgs(f.id, S.Revoked, S.Verified);
      expect((await f.reg.getBlock(f.id)).registrant).to.equal(f.partner.address);
      expect(await f.reg.verifiedCount()).to.equal(1n);
      expect(await f.reg.blockCount(S.Revoked)).to.equal(0n);
    });

    it('reject: Proposed → Revoked only; unknown blocks revert', async () => {
      const f = await proposed();
      await expect(f.reg.reject(f.id)).to.emit(f.reg, 'BlockStatusChanged').withArgs(f.id, S.Proposed, S.Revoked);
      await expect(f.reg.reject(f.id)).to.be.revertedWithCustomError(f.reg, 'InvalidTransition');
      await expect(f.reg.verify(ethers.id('nope'))).to.be.revertedWithCustomError(f.reg, 'UnknownBlock');
    });

    it('remove deletes Proposed or Revoked entries, never Verified ones', async () => {
      const f = await proposed();
      await (await f.reg.verify(f.id)).wait();
      await expect(f.reg.remove(f.id)).to.be.revertedWithCustomError(f.reg, 'InvalidTransition');
      await (await f.reg.revoke(f.id)).wait();
      await expect(f.reg.remove(f.id)).to.emit(f.reg, 'BlockRemoved').withArgs(f.id, S.Revoked);
      expect((await f.reg.getBlock(f.id)).status).to.equal(S.None);
      expect(await f.reg.blockCount(S.Revoked)).to.equal(0n);
      await expect(f.reg.remove(f.id)).to.be.revertedWithCustomError(f.reg, 'UnknownBlock');
    });

    it('register replaces a Revoked curated entry', async () => {
      const f = await fixture();
      const t = await f.owned.getAddress();
      await (await f.reg.register(f.entry('c.slug', t))).wait();
      await (await f.reg.revoke(ethers.id('c.slug'))).wait();
      const v2 = ethers.id('spec-v2');
      await expect(f.reg.register(f.entry('c.slug', t, { specHash: v2 }))).to.emit(f.reg, 'BlockRemoved').and.to.emit(f.reg, 'BlockRegistered');
      expect((await f.reg.getBlock(ethers.id('c.slug'))).specHash).to.equal(v2);
      expect(await f.reg.verifiedCount()).to.equal(1n);
      expect(await f.reg.isVerifiedCall(t, SEL)).to.equal(true);
    });

    it('setSpec replaces the spec hash and uri', async () => {
      const f = await proposed();
      const v2 = ethers.id('spec-v2');
      await expect(f.reg.setSpec(f.id, v2, 'https://x')).to.emit(f.reg, 'BlockSpecUpdated').withArgs(f.id, v2, 'https://x');
      expect((await f.reg.getBlock(f.id)).specHash).to.equal(v2);
      await expect(f.reg.setSpec(f.id, ethers.ZeroHash, '')).to.be.revertedWithCustomError(f.reg, 'ZeroSpecHash');
    });
  });
});
