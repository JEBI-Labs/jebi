import { expect } from 'chai';
import { ethers, network } from 'hardhat';

const id = (s: string) => ethers.keccak256(ethers.toUtf8Bytes(s));
const [KOREAN, AGE, REGION] = ['korean', 'age', 'region'].map(id);
const bytesOf = (word: string) => [...ethers.getBytes(word)].map((b) => ethers.zeroPadValue(ethers.toBeHex(b), 32));
const KRW = 4_321_000n;
const won = (n: number) => ethers.parseEther(String(n));

async function fixture() {
  const [owner, signer, alice, bob, influencer, seller] = await ethers.getSigners();
  const { chainId } = await ethers.provider.getNetwork();
  const verifier = await (await ethers.getContractFactory('MockKProofVerifier')).deploy();
  const pass = await (await ethers.getContractFactory('JebiProofPass')).deploy(owner.address);
  const passAt = await pass.getAddress();
  const q = { scope: id('scope'), question: id('question'), statusKey: id('status') };
  for (const g of [KOREAN, AGE, REGION]) await (await pass.setGate(g, { verifier: await verifier.getAddress(), signer: signer.address, ...q })).wait();
  const krw = await (await ethers.getContractFactory('JebiDemoKRW')).deploy(owner.address, passAt, KOREAN);
  const krwAt = await krw.getAddress();
  const now = async () => (await ethers.provider.getBlock('latest'))!.timestamp;
  const prove = async (account: string, gates = [KOREAN]) => {
    for (const gate of gates) {
      const inputs = [q.scope, id(`${account} person`), q.question, id(`${account} holder`)].flatMap(bytesOf).concat(ethers.ZeroHash, q.statusKey);
      const deadline = (await now()) + 600;
      const signature = await signer.signTypedData(
        { name: 'JebiProofPass', version: '1', chainId, verifyingContract: passAt },
        { Pass: [{ name: 'gate', type: 'bytes32' }, { name: 'account', type: 'address' }, { name: 'inputsHash', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }] },
        { gate, account, inputsHash: ethers.keccak256(ethers.concat(inputs)), deadline },
      );
      await (await pass.pass(gate, account, '0x600d', inputs, deadline, signature)).wait();
    }
  };
  const rate = async ({ krwPerEth = KRW, by = signer, ttl = 300, signed = krwPerEth } = {}) => {
    const deadline = (await now()) + ttl;
    const signature = await by.signTypedData(
      { name: 'JebiDemoKRW', version: '1', chainId, verifyingContract: krwAt },
      { Rate: [{ name: 'krwPerEth', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] }, { krwPerEth: signed, deadline },
    );
    return ethers.AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256', 'bytes'], [krwPerEth, deadline, signature]);
  };
  const event = async (gates: string[], over = {}) => (await ethers.getContractFactory('JebiEventPass')).deploy(
    'GIWA Whisky', 'GWHISKY', passAt, gates, { currency: krwAt, price: won(230_000), commissionBps: 1000, host: seller.address, maxSupply: 1, checkIn: false, line: 'Demo sale', ...over },
  );
  return { owner, alice, bob, influencer, seller, pass, krw, krwAt, prove, rate, event };
}

describe('JebiDemoKRW', () => {
  it('sells at the signed won price to proven wallets and pays the card\'s creator 1%', async () => {
    const { krw, krwAt, alice, bob, influencer, owner, prove, rate } = await fixture();
    const value = ethers.parseEther('0.06');
    await expect(krw.connect(alice).buy(alice.address, influencer.address, await rate(), { value })).to.be.revertedWithCustomError(krw, 'NotProven');
    await prove(alice.address);
    const good = await rate();
    await expect(krw.connect(alice).buy(alice.address, influencer.address, good, { value })).to.changeEtherBalances([influencer, krw], [value / 100n, value - value / 100n]);
    expect(await krw.balanceOf(alice.address)).to.equal(value * KRW);
    // Paying for a proven wallet is fine; the buyer's own card pays no commission.
    await expect(krw.connect(bob).buy(alice.address, alice.address, good, { value })).to.changeEtherBalances([krw], [value]);
    await expect(krw.connect(alice).buy(bob.address, influencer.address, good, { value })).to.be.revertedWithCustomError(krw, 'NotProven');
    await expect(krw.connect(alice).withdraw()).to.be.revertedWithCustomError(krw, 'OwnableUnauthorizedAccount');
    await expect(krw.withdraw()).to.changeEtherBalance(owner, 2n * value - value / 100n);
    expect(await ethers.provider.getBalance(krwAt)).to.equal(0n);
  });

  it('refuses a price that is old, long-lived, altered or signed by someone else', async () => {
    const { krw, alice, bob, prove, rate } = await fixture();
    await prove(alice.address);
    const buy = (r: string, value = 1n) => krw.connect(alice).buy(alice.address, bob.address, r, { value });
    await expect(buy(await rate(), 0n)).to.be.revertedWithCustomError(krw, 'NothingPaid');
    await expect(buy(await rate({ by: bob }))).to.be.revertedWithCustomError(krw, 'BadRate');
    await expect(buy(await rate({ krwPerEth: KRW * 2n, signed: KRW }))).to.be.revertedWithCustomError(krw, 'BadRate');
    await expect(buy(await rate({ krwPerEth: 0n }))).to.be.revertedWithCustomError(krw, 'BadRate');
    await expect(buy(await rate({ ttl: 3600 }))).to.be.revertedWithCustomError(krw, 'RateExpired');
    const old = await rate();
    await network.provider.send('evm_increaseTime', [301]);
    await expect(buy(old)).to.be.revertedWithCustomError(krw, 'RateExpired');
  });

  it('airdrops once per proven wallet, to 1,000 people', async () => {
    const { krw, krwAt, alice, bob, prove } = await fixture();
    await expect(krw.connect(alice).claimAirdrop()).to.be.revertedWithCustomError(krw, 'NotProven');
    await prove(alice.address);
    await expect(krw.connect(alice).claimAirdrop()).to.emit(krw, 'Airdropped').withArgs(alice.address, won(10_000));
    await expect(krw.connect(alice).claimAirdrop()).to.be.revertedWithCustomError(krw, 'AlreadyClaimed');
    await prove(bob.address);
    // Slot of `airdropped`: found by its current value, 1.
    let slot = 0;
    while (BigInt(await ethers.provider.getStorage(krwAt, slot)) !== 1n) slot++;
    await network.provider.send('hardhat_setStorageAt', [krwAt, ethers.toQuantity(slot), ethers.zeroPadValue(ethers.toBeHex(1000), 32)]);
    expect(await krw.airdropped()).to.equal(1000n);
    await expect(krw.connect(bob).claimAirdrop()).to.be.revertedWithCustomError(krw, 'AirdropOver');
  });
});

describe('JebiEventPass', () => {
  it('sells one pass per person for dKRW, 10% to the card\'s creator', async () => {
    const { krw, alice, bob, influencer, seller, prove, rate, event } = await fixture();
    const whisky = await event([AGE]);
    const at = await whisky.getAddress();
    await prove(alice.address, [KOREAN, AGE]);
    await (await krw.connect(alice).buy(alice.address, ethers.ZeroAddress, await rate(), { value: ethers.parseEther('0.1') })).wait();
    await expect(whisky.connect(alice).claim(influencer.address, '')).to.be.revertedWithCustomError(krw, 'ERC20InsufficientAllowance');
    await (await krw.connect(alice).approve(at, won(230_000))).wait();
    await expect(whisky.connect(alice).claim(influencer.address, '')).to.changeTokenBalances(krw, [alice, influencer, seller], [-won(230_000), won(23_000), won(207_000)]);
    await expect(whisky.connect(alice).claim(influencer.address, '')).to.be.revertedWithCustomError(whisky, 'AlreadyHasPass');
    await prove(bob.address, [AGE]);
    await expect(whisky.connect(bob).claim(influencer.address, '')).to.be.revertedWithCustomError(whisky, 'SoldOut');
  });

  it('gives no commission on the buyer\'s own card', async () => {
    const { krw, alice, seller, prove, rate, event } = await fixture();
    const whisky = await event([AGE]);
    await prove(alice.address, [KOREAN, AGE]);
    await (await krw.connect(alice).buy(alice.address, ethers.ZeroAddress, await rate(), { value: ethers.parseEther('0.1') })).wait();
    await (await krw.connect(alice).approve(await whisky.getAddress(), won(230_000))).wait();
    await expect(whisky.connect(alice).claim(alice.address, '')).to.changeTokenBalances(krw, [seller], [won(230_000)]);
  });

  it('a free pass needs every gate, and cannot be moved', async () => {
    const { alice, bob, influencer, prove, event } = await fixture();
    const crew = await event([AGE, REGION], { price: 0, maxSupply: 40 });
    await prove(alice.address, [AGE]);
    await expect(crew.connect(alice).claim(influencer.address, '')).to.be.revertedWithCustomError(crew, 'NotProven').withArgs(REGION);
    await prove(alice.address, [REGION]);
    await expect(crew.connect(alice).claim(influencer.address, '')).to.emit(crew, 'Locked').withArgs(1);
    await expect(crew.connect(alice).transferFrom(alice.address, bob.address, 1)).to.be.revertedWithCustomError(crew, 'NotTransferable');
    expect(await crew.gates()).to.deep.equal([AGE, REGION]);
    expect(await crew.locked(1)).to.equal(true);
    const json = JSON.parse(Buffer.from((await crew.tokenURI(1)).split(',')[1], 'base64').toString());
    expect(json.name).to.equal('GIWA Whisky #1');
    expect(Buffer.from(json.image.split(',')[1], 'base64').toString()).to.match(/^<svg .*Demo sale.*#1<.*of 40<\/text><\/g><\/svg>$/);
  });

  it('a check-in needs the code of the venue while it is open, and takes the fee', async () => {
    const { krw, alice, bob, influencer, seller, prove, rate, event } = await fixture();
    const crew = await event([AGE], { price: won(10_000), maxSupply: 40, checkIn: true });
    const claim = (code: string) => crew.connect(alice).claim(influencer.address, code);
    await prove(alice.address, [KOREAN, AGE]);
    await (await krw.connect(alice).buy(alice.address, ethers.ZeroAddress, await rate(), { value: ethers.parseEther('0.01') })).wait();
    await (await krw.connect(alice).approve(await crew.getAddress(), won(10_000))).wait();
    await expect(claim('')).to.be.revertedWithCustomError(crew, 'CheckInClosed');
    const now = (await ethers.provider.getBlock('latest'))!.timestamp;
    await expect(crew.connect(bob).setCheckIn(id('HANGANG7'), now, now + 3600)).to.be.revertedWithCustomError(crew, 'OnlyHost');
    await expect(crew.connect(seller).setCheckIn(id('HANGANG7'), now + 600, now + 3600)).to.emit(crew, 'CheckInSet');
    await expect(claim('HANGANG7')).to.be.revertedWithCustomError(crew, 'CheckInClosed');
    await network.provider.send('evm_increaseTime', [600]);
    await expect(claim('HANGANG8')).to.be.revertedWithCustomError(crew, 'WrongCode');
    await expect(claim('HANGANG7')).to.changeTokenBalances(krw, [alice, influencer, seller], [-won(10_000), won(1_000), won(9_000)]);
    await prove(bob.address, [AGE]);
    await network.provider.send('evm_increaseTime', [3600]);
    await expect(crew.connect(bob).claim(influencer.address, 'HANGANG7')).to.be.revertedWithCustomError(crew, 'CheckInClosed');
  });

  it('refuses terms that cannot work', async () => {
    const { event } = await fixture();
    const factory = await ethers.getContractFactory('JebiEventPass');
    for (const [gates, over] of [[[], {}], [[AGE], { maxSupply: 0 }], [[AGE], { commissionBps: 10_001 }], [[AGE], { host: ethers.ZeroAddress }], [[AGE], { currency: ethers.ZeroAddress }]] as const) {
      await expect(event([...gates], over)).to.be.revertedWithCustomError(factory, 'BadTerms');
    }
  });
});
