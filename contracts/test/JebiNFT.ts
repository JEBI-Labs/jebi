import { expect } from 'chai';
import { ethers, network } from 'hardhat';

describe('JebiNFT (sample collection)', () => {
  it('mints sequential token ids to the given address', async () => {
    const [a, b] = await ethers.getSigners();
    const nft = await (await ethers.getContractFactory('JebiNFT')).deploy();
    await (await nft.mint(a.address)).wait();
    await (await nft.mint(b.address)).wait();
    expect(await nft.ownerOf(1n)).to.equal(a.address);
    expect(await nft.ownerOf(2n)).to.equal(b.address);
    expect(await nft.totalMinted()).to.equal(2n);
  });

  it('anyone can mint, for anyone (open, ownerless)', async () => {
    const [a, rando] = await ethers.getSigners();
    const nft = await (await ethers.getContractFactory('JebiNFT')).deploy();
    await expect(nft.connect(rando).mint(a.address)).to.emit(nft, 'Minted').withArgs(a.address, 1n);
  });

  it('never calls the recipient: a contract with no ERC-721 receiver, or a gas burner, still gets a fixed-cost mint', async () => {
    const nft = await (await ethers.getContractFactory('JebiNFT')).deploy();
    const noReceiver = await (await ethers.getContractFactory('BareTarget')).deploy();
    await (await nft.mint(await noReceiver.getAddress())).wait();
    expect(await nft.ownerOf(1n)).to.equal(await noReceiver.getAddress());
    // An account whose code would burn ~1M gas in onERC721Received (web audit S-1).
    const burner = '0x' + '11'.repeat(20);
    await network.provider.send('hardhat_setCode', [burner, '0x620f42405b600190038060045750' + '63150b7a0260e01b60005260206000f3']);
    const [a] = await ethers.getSigners();
    const eoaGas = (await (await nft.mint(a.address)).wait())!.gasUsed;
    const burnerGas = (await (await nft.mint(burner)).wait())!.gasUsed;
    expect(burnerGas).to.be.lessThan(eoaGas + 5_000n);
  });
});
