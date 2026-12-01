import { ethers } from "hardhat";

async function main() {
  const root = process.env.JEBI_GENESIS_MERKLE_ROOT?.trim();
  if (!root || !ethers.isHexString(root, 32) || root === ethers.ZeroHash) {
    throw new Error("Set JEBI_GENESIS_MERKLE_ROOT to the root from the finalized Genesis season");
  }
  if ((await ethers.provider.getNetwork()).chainId !== 91342n) {
    throw new Error("Deploy the Genesis SBT to GIWA Sepolia");
  }

  const contract = await ethers.deployContract("JebiGenesisSBT", [root]);
  await contract.waitForDeployment();
  console.log(JSON.stringify({
    contract: await contract.getAddress(),
    merkleRoot: await contract.merkleRoot(),
    claimDeadline: new Date(Number(await contract.claimDeadline()) * 1000).toISOString(),
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
