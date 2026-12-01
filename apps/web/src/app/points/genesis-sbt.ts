import { parseAbi } from "viem";

export const GENESIS_SBT_INTERFACE = "0xb45a3c0e";

export const GENESIS_SBT_ABI = parseAbi([
  "function merkleRoot() view returns (bytes32)",
  "function claimDeadline() view returns (uint64)",
  "function claimedRank(address) view returns (uint256)",
  "function supportsInterface(bytes4 interfaceId) view returns (bool)",
  "function claim(uint256 rank, bytes32[] proof)",
]);
