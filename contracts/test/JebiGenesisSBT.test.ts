import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

const leaf = (account: string, rank: number) =>
  ethers.keccak256(ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [account, rank])));

function pair(a: string, b: string) {
  return ethers.keccak256(ethers.concat(a < b ? [a, b] : [b, a]));
}

describe("JebiGenesisSBT", () => {
  async function fixture() {
    const [first, second, third, outsider] = await ethers.getSigners();
    const leaves = [leaf(first.address, 1), leaf(second.address, 2), leaf(third.address, 1000)];
    const parent = pair(leaves[0], leaves[1]);
    const root = pair(parent, leaves[2]);
    const badge = await ethers.deployContract("JebiGenesisSBT", [root]);
    return { first, second, third, outsider, badge, leaves, parent };
  }

  it("lets eligible wallets claim their locked rank once, including the last place", async () => {
    const { first, second, third, outsider, badge, leaves, parent } = await fixture();
    await expect(badge.connect(first).claim(1, [leaves[1], leaves[2]])).to.emit(badge, "Locked").withArgs(1);
    await badge.connect(second).claim(2, [leaves[0], leaves[2]]);
    await badge.connect(third).claim(1000, [parent]);
    expect(await badge.ownerOf(1)).to.equal(first.address);
    expect(await badge.claimedRank(third.address)).to.equal(1000);
    expect(await badge.locked(1)).to.equal(true);
    expect(await badge.supportsInterface("0xb45a3c0e")).to.equal(true);
    const uri = await badge.tokenURI(1);
    const metadata = JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString("utf8"));
    expect(metadata.name).to.equal("JEBI Genesis #1");
    await expect(badge.connect(first).claim(1, [leaves[1], leaves[2]])).to.be.revertedWithCustomError(badge, "AlreadyClaimed");
    await expect(badge.connect(first).transferFrom(first.address, outsider.address, 1)).to.be.revertedWithCustomError(badge, "Soulbound");
    await expect(badge.connect(first).approve(outsider.address, 1)).to.be.revertedWithCustomError(badge, "Soulbound");
  });

  it("limits claims to the committed wallet, rank and deadline", async () => {
    const { first, outsider, badge, leaves } = await fixture();
    await expect(badge.connect(outsider).claim(1, [leaves[1], leaves[2]])).to.be.revertedWithCustomError(badge, "InvalidProof");
    await expect(badge.connect(first).claim(2, [leaves[1], leaves[2]])).to.be.revertedWithCustomError(badge, "InvalidProof");
    await expect(badge.connect(first).claim(1001, [])).to.be.revertedWithCustomError(badge, "InvalidRank");
    await time.increaseTo(await badge.claimDeadline());
    await expect(badge.connect(first).claim(1, [leaves[1], leaves[2]])).to.be.revertedWithCustomError(badge, "ClaimClosed");
  });
});
