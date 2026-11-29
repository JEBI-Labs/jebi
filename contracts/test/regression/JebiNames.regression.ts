import { expect } from 'chai';
import { ethers } from 'hardhat';

// NAMES-01 (contracts audit): claim() trusted any EAS attestation under a resolver-less schema, so
// anyone could self-attest and claim. The registrar now asks GIWA's DojangScroll directly.
const GIWA_TESTNET = '0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678';

describe('REGRESSION JebiNames (contracts audit)', () => {
  it('NAMES-01: a wallet that only self-attested (no Dojang verification from an accepted attester) cannot claim', async () => {
    const [owner, mallory, verified] = await ethers.getSigners();
    const scroll = await (await ethers.getContractFactory('MockDojangScroll')).deploy();
    const names = await (await ethers.getContractFactory('JebiNames')).deploy(await scroll.getAddress(), owner.address);
    await (await names.setAttesterId(GIWA_TESTNET, true)).wait();
    // claim() takes no attestation argument any more: nothing the caller supplies is trusted.
    expect(names.interface.getFunction('claim')!.inputs.length).to.equal(1);
    // Mallory "verifies" herself under an attester id of her own: not accepted.
    await (await scroll.connect(mallory).setVerified(mallory.address, ethers.id('mallory'), true)).wait();
    await expect(names.connect(mallory).claim('upbit')).to.be.revertedWithCustomError(names, 'NotVerified');
    await (await scroll.setVerified(verified.address, GIWA_TESTNET, true)).wait();
    await expect(names.connect(verified).claim('upbit')).to.emit(names, 'NameClaimed').withArgs(verified.address, 'upbit');
  });
});

describe('REGRESSION JebiNFT (web audit)', () => {
  it('S-1: a sponsored mint cannot be made expensive by the recipient (no onERC721Received call)', async () => {
    const nft = await (await ethers.getContractFactory('JebiNFT')).deploy();
    const burner = '0x' + '22'.repeat(20);
    // onERC721Received that spins ~1M gas, then returns the magic value (the web audit's burner).
    await ethers.provider.send('hardhat_setCode', [burner, '0x620f42405b600190038060045750' + '63150b7a0260e01b60005260206000f3']);
    const rc = await (await nft.mint(burner)).wait();
    expect(rc!.gasUsed).to.be.lessThan(100_000n);
    expect(await nft.ownerOf(1n)).to.equal(ethers.getAddress(burner));
  });
});
