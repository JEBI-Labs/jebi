import { concatHex, encodeAbiParameters, keccak256, type Address, type Hex } from "viem";

type Recipient = { account: string; rank: number };

function hashPair(left: Hex, right: Hex): Hex {
  return keccak256(concatHex(left < right ? [left, right] : [right, left]));
}

/** Matches JebiGenesisSBT.leaf, including the rank committed by the snapshot. */
function leaf({ account, rank }: Recipient): Hex {
  return keccak256(keccak256(encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }],
    [account as Address, BigInt(rank)],
  )));
}

export function genesisMerkleTree(recipients: Recipient[]) {
  if (!recipients.length) return { root: null, proofs: [] };

  const layers = [recipients.map(leaf)];
  while (layers.at(-1)!.length > 1) {
    const current = layers.at(-1)!;
    const next: Hex[] = [];
    for (let i = 0; i < current.length; i += 2) {
      const sibling = current[i + 1];
      next.push(sibling ? hashPair(current[i]!, sibling) : current[i]!);
    }
    layers.push(next);
  }

  return {
    root: layers.at(-1)![0]!,
    proofs: recipients.map((_, index) => {
      const proof: Hex[] = [];
      for (const layer of layers.slice(0, -1)) {
        const sibling = layer[index ^ 1];
        if (sibling) proof.push(sibling);
        index = Math.floor(index / 2);
      }
      return proof;
    }),
  };
}
