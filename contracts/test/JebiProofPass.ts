import { expect } from 'chai';
import { ethers, network } from 'hardhat';

const id = (s: string) => ethers.keccak256(ethers.toUtf8Bytes(s));
const GATE = id('test.gate');
const GOOD = '0x600d';
const bytesOf = (word: string) => [...ethers.getBytes(word)].map((b) => ethers.zeroPadValue(ethers.toBeHex(b), 32));
const q = { scope: id('jebi.app/test'), question: id('conditions'), statusKey: id('status') };

/** 130 public inputs of KProof's birth-date circuit. */
const inputsOf = (over: Partial<typeof q & { person: string; holder: string }> = {}) => {
  const v = { ...q, person: id('person-a'), holder: id('holder-a'), ...over };
  return [...bytesOf(v.scope), ...bytesOf(v.person), ...bytesOf(v.question), ...bytesOf(v.holder), ethers.zeroPadValue(ethers.toBeHex(20261231), 32), v.statusKey];
};

async function fixture() {
  const [owner, signer, alice, bob, stranger] = await ethers.getSigners();
  const verifier = await (await ethers.getContractFactory('MockKProofVerifier')).deploy();
  const pass = await (await ethers.getContractFactory('JebiProofPass')).deploy(owner.address);
  const ticket = await (await ethers.getContractFactory('JebiTicket')).deploy(await pass.getAddress(), GATE);
  const gate = { verifier: await verifier.getAddress(), signer: signer.address, ...q };
  await (await pass.setGate(GATE, gate)).wait();
  const { chainId } = await ethers.provider.getNetwork();
  const deadline = BigInt((await ethers.provider.getBlock('latest'))!.timestamp + 3600);
  const sign = async (account: string, inputs: string[], by = signer, d = deadline, g = GATE) => by.signTypedData(
    { name: 'JebiProofPass', version: '1', chainId, verifyingContract: await pass.getAddress() },
    { Pass: [{ name: 'gate', type: 'bytes32' }, { name: 'account', type: 'address' }, { name: 'inputsHash', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }] },
    { gate: g, account, inputsHash: ethers.keccak256(ethers.concat(inputs)), deadline: d },
  );
  return { owner, signer, alice, bob, stranger, verifier, pass, ticket, gate, deadline, sign };
}

describe('JebiProofPass and JebiTicket', () => {
  it('a proven person gets one pass and one ticket', async () => {
    const { pass, ticket, alice, stranger, sign, deadline } = await fixture();
    await expect(ticket.connect(alice).claim()).to.be.revertedWithCustomError(ticket, 'AgeNotProven');
    const inputs = inputsOf();
    // Anyone may deliver it: the pass goes to the signed wallet.
    await expect(pass.connect(stranger).pass(GATE, alice.address, GOOD, inputs, deadline, await sign(alice.address, inputs)))
      .to.emit(pass, 'Passed').withArgs(GATE, alice.address);
    expect(await pass.passed(GATE, alice.address)).to.equal(true);
    expect(await pass.passed(GATE, stranger.address)).to.equal(false);
    await expect(ticket.connect(alice).claim()).to.emit(ticket, 'Locked').withArgs(1);
    await expect(ticket.connect(alice).claim()).to.be.revertedWithCustomError(ticket, 'AlreadyHasTicket');
    await expect(ticket.connect(stranger).claim()).to.be.revertedWithCustomError(ticket, 'AgeNotProven');
  });

  it('one person cannot pass with a second wallet, by either number', async () => {
    const { pass, alice, bob, sign, deadline } = await fixture();
    const first = inputsOf();
    await (await pass.pass(GATE, alice.address, GOOD, first, deadline, await sign(alice.address, first))).wait();
    for (const again of [first, inputsOf({ person: id('person-b') }), inputsOf({ holder: id('holder-b') })]) {
      await expect(pass.pass(GATE, bob.address, GOOD, again, deadline, await sign(bob.address, again))).to.be.revertedWithCustomError(pass, 'PersonAlreadyPassed');
    }
    const other = inputsOf({ person: id('person-b'), holder: id('holder-b') });
    await expect(pass.pass(GATE, alice.address, GOOD, other, deadline, await sign(alice.address, other))).to.be.revertedWithCustomError(pass, 'AlreadyPassed');
    await (await pass.pass(GATE, bob.address, GOOD, other, deadline, await sign(bob.address, other))).wait();
  });

  it('a copied proof is useless for another wallet, and the signer alone passes nobody', async () => {
    const { pass, alice, bob, stranger, sign, deadline } = await fixture();
    const inputs = inputsOf();
    const forAlice = await sign(alice.address, inputs);
    await expect(pass.pass(GATE, bob.address, GOOD, inputs, deadline, forAlice)).to.be.revertedWithCustomError(pass, 'BadSignature');
    await expect(pass.pass(GATE, bob.address, GOOD, inputs, deadline, await sign(bob.address, inputs, stranger))).to.be.revertedWithCustomError(pass, 'BadSignature');
    await expect(pass.pass(GATE, alice.address, GOOD, inputs, deadline + 1n, forAlice)).to.be.revertedWithCustomError(pass, 'BadSignature');
    await expect(pass.pass(GATE, alice.address, GOOD, inputsOf({ person: id('x') }), deadline, forAlice)).to.be.revertedWithCustomError(pass, 'BadSignature');
    await expect(pass.pass(GATE, alice.address, '0x0bad', inputs, deadline, forAlice)).to.be.revertedWithCustomError(pass, 'WrongProof');
    await expect(pass.pass(GATE, alice.address, '0xdead', inputs, deadline, forAlice)).to.be.revertedWith('SumcheckFailed');
    expect(await pass.passed(GATE, alice.address)).to.equal(false);
  });

  it('refuses proofs of another question, scope or status key, and malformed inputs', async () => {
    const { pass, alice, sign, deadline } = await fixture();
    const wide = inputsOf();
    wide[3] = ethers.zeroPadValue('0x0100', 32);
    for (const inputs of [inputsOf({ scope: id('x') }), inputsOf({ question: id('x') }), inputsOf({ statusKey: id('x') }), inputsOf().slice(1), [...inputsOf(), ethers.ZeroHash], [], wide]) {
      await expect(pass.pass(GATE, alice.address, GOOD, inputs, deadline, await sign(alice.address, inputs))).to.be.revertedWithCustomError(pass, 'WrongProof');
    }
    const ok = inputsOf();
    await expect(pass.pass(id('no gate'), alice.address, GOOD, ok, deadline, await sign(alice.address, ok))).to.be.revertedWithCustomError(pass, 'UnknownGate');
    const sig = await sign(alice.address, ok);
    await network.provider.send('evm_increaseTime', [3700]);
    await network.provider.send('evm_mine');
    await expect(pass.pass(GATE, alice.address, GOOD, ok, deadline, sig)).to.be.revertedWithCustomError(pass, 'Expired');
  });

  it('only the owner sets gates; a gate keeps its question', async () => {
    const { pass, alice, bob, gate } = await fixture();
    await expect(pass.connect(alice).setGate(GATE, gate)).to.be.revertedWithCustomError(pass, 'OwnableUnauthorizedAccount');
    await expect(pass.setGate(GATE, { ...gate, question: id('x') })).to.be.revertedWithCustomError(pass, 'QuestionIsFixed');
    await expect(pass.setGate(GATE, { ...gate, scope: id('x') })).to.be.revertedWithCustomError(pass, 'QuestionIsFixed');
    for (const k of ['verifier', 'signer'] as const) await expect(pass.setGate(GATE, { ...gate, [k]: ethers.ZeroAddress })).to.be.revertedWithCustomError(pass, 'ZeroValue');
    for (const k of ['scope', 'question', 'statusKey'] as const) await expect(pass.setGate(id('new'), { ...gate, [k]: ethers.ZeroHash })).to.be.revertedWithCustomError(pass, 'ZeroValue');
    await expect(pass.setGate(GATE, { ...gate, signer: bob.address, statusKey: id('rotated') })).to.emit(pass, 'GateSet');
    expect((await pass.gates(GATE)).signer).to.equal(bob.address);
    await expect(pass.renounceOwnership()).to.be.revertedWithCustomError(pass, 'RenounceDisabled');
  });

  it('a ticket cannot be moved and describes itself', async () => {
    const { pass, ticket, alice, bob, sign, deadline } = await fixture();
    const inputs = inputsOf();
    await (await pass.pass(GATE, alice.address, GOOD, inputs, deadline, await sign(alice.address, inputs))).wait();
    await (await ticket.connect(alice).claim()).wait();
    await expect(ticket.connect(alice).transferFrom(alice.address, bob.address, 1)).to.be.revertedWithCustomError(ticket, 'NotTransferable');
    await (await ticket.connect(alice).approve(bob.address, 1)).wait();
    await expect(ticket.connect(bob).transferFrom(alice.address, bob.address, 1)).to.be.revertedWithCustomError(ticket, 'NotTransferable');
    expect(await ticket.locked(1)).to.equal(true);
    expect(await ticket.supportsInterface('0xb45a3c0e')).to.equal(true);
    const json = JSON.parse(Buffer.from((await ticket.tokenURI(1)).split(',')[1], 'base64').toString());
    expect(json.name).to.equal('JEBI Adult Show Ticket #1');
    expect(Buffer.from(json.image.split(',')[1], 'base64').toString()).to.match(/^<svg .*#1<\/text><\/g><\/svg>$/);
    await expect(ticket.tokenURI(2)).to.be.revertedWithCustomError(ticket, 'ERC721NonexistentToken');
  });
});
