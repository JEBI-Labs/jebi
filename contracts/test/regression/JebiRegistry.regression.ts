import { expect } from 'chai';
import { ethers } from 'hardhat';

// Regression tests for the registry findings of the contracts audit. Each scenario must now fail.

const SPEC = ethers.id('spec');
const SEL = ethers.id('act(uint256)').slice(0, 10);
const Verified = 2n;
const Proposed = 1n;
const proposalId = (slug: string, who: string) => ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['string', 'address'], [slug, who]));

async function fixture() {
  const [owner, partner, attacker] = await ethers.getSigners();
  const reg = await (await ethers.getContractFactory('JebiRegistry')).deploy(owner.address);
  const real = await (await ethers.getContractFactory('OwnedTarget')).deploy(partner.address);
  const decoy = await (await ethers.getContractFactory('OwnedTarget')).deploy(attacker.address);
  const { chainId } = await ethers.provider.getNetwork();
  const entry = (s: string) => ({ slug: s, target: real.target, selector: SEL, ethSend: false, chainId, specHash: SPEC, uri: '' });
  return { reg, real, decoy, owner, partner, attacker, chainId, entry };
}

describe('REGRESSION JebiRegistry (contracts audit)', () => {
  it('REG-01: a proposal cannot squat a curated slug; curation and batches still go through; the owner can remove the proposal', async () => {
    const f = await fixture();
    const slug = 'sae.launchpad.sell';
    await (await f.reg.connect(f.attacker).propose(slug, await f.decoy.getAddress(), SEL, f.chainId, SPEC, 'https://evil.example')).wait();
    await expect(f.reg.register(f.entry(slug))).to.emit(f.reg, 'BlockRegistered');
    await expect(f.reg.registerMany([f.entry('a.b.c'), f.entry('d.e.f')])).to.not.be.reverted;
    const b = await f.reg.getBlock(ethers.id(slug));
    expect(b.target).to.equal(await f.real.getAddress());
    expect(b.status).to.equal(Verified);
    const squat = proposalId(slug, f.attacker.address);
    await expect(f.reg.remove(squat)).to.emit(f.reg, 'BlockRemoved').withArgs(squat, Proposed);
    expect(await f.reg.proposedCount()).to.equal(0n);
  });

  it('REG-02: one registrant cannot fill the registry (open-proposal cap), and proposals never appear in the verified listing', async () => {
    const f = await fixture();
    for (let i = 0; i < 5; i++) await (await f.reg.connect(f.attacker).propose(`spam.n${i}`, await f.decoy.getAddress(), SEL, f.chainId, SPEC, 'x'.repeat(256))).wait();
    await expect(f.reg.connect(f.attacker).propose('spam.n5', await f.decoy.getAddress(), SEL, f.chainId, SPEC, ''))
      .to.be.revertedWithCustomError(f.reg, 'TooManyOpenProposals');
    expect(await f.reg.proposedCount()).to.equal(5n);
    expect(await f.reg.verifiedCount()).to.equal(0n);
    expect(await f.reg.blockIds(Verified, 0, 100)).to.deep.equal([]);
  });

  it('REG-03: verify re-checks that the registrant still controls the target', async () => {
    const f = await fixture();
    await (await f.reg.connect(f.partner).propose('p.q.r', await f.real.getAddress(), SEL, f.chainId, SPEC, '')).wait();
    await (await f.real.connect(f.partner).transferOwnership(f.attacker.address)).wait();
    await expect(f.reg.verify(proposalId('p.q.r', f.partner.address))).to.be.revertedWithCustomError(f.reg, 'NotTargetOwner');
    expect(await f.reg.isVerifiedCall(await f.real.getAddress(), SEL)).to.equal(false);
  });

  it('REG-04: selector 0x00000000 on a contract target is refused (proposals always; curation unless flagged as an ETH send)', async () => {
    const f = await fixture();
    await expect(f.reg.connect(f.attacker).propose('x.y.z', await f.decoy.getAddress(), '0x00000000', f.chainId, SPEC, ''))
      .to.be.revertedWithCustomError(f.reg, 'InvalidSelector');
    await expect(f.reg.register({ ...f.entry('x.y.z'), selector: '0x00000000' })).to.be.revertedWithCustomError(f.reg, 'InvalidSelector');
    expect(await f.reg.isVerifiedCall(await f.decoy.getAddress(), '0x00000000')).to.equal(false);
  });

  it('REG-05 / canonical slugs: look-alike slugs (case, homoglyphs, separators) are refused on chain', async () => {
    const f = await fixture();
    for (const s of ['SAE.launchpad.buy', 'sae.launchpad.buy ', 'sae..launchpad', 'saе.launchpad.buy' /* Cyrillic е */]) {
      await expect(f.reg.register(f.entry(s)), s).to.be.revertedWithCustomError(f.reg, 'InvalidSlug');
    }
  });

  it('OPS-01: two-step ownership, renounce disabled', async () => {
    const f = await fixture();
    await (await f.reg.transferOwnership(f.attacker.address)).wait();
    expect(await f.reg.owner()).to.equal(f.owner.address);
    await expect(f.reg.renounceOwnership()).to.be.revertedWithCustomError(f.reg, 'RenounceDisabled');
  });
});
