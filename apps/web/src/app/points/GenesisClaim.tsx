"use client";

import { useState } from "react";
import { useAccount, useConfig, useReadContract, useSwitchChain, useWriteContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { CHAIN_ID } from "@jebi/core";
import { explorerTxUrlFor } from "../_lib/site";
import { isUserRejection, shortMessage } from "../_lib/errors";
import { useWalletUI } from "../_components/wallet";
import { GENESIS_SBT_ABI } from "./genesis-sbt";
import type { GenesisRewards } from "./reward-types";

type Claim = NonNullable<NonNullable<GenesisRewards["me"]>["claim"]>;

export function GenesisClaim({ claim, rank, deadline }: { claim: Claim; rank: number; deadline: string }) {
  const { address, chainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  const { openNetworkHelp } = useWalletUI();
  const config = useConfig();
  const claimed = useReadContract({
    address: claim.contract,
    abi: GENESIS_SBT_ABI,
    functionName: "claimedRank",
    args: address ? [address] : undefined,
    chainId: CHAIN_ID,
    query: { enabled: !!address },
  });
  const [phase, setPhase] = useState<"idle" | "switching" | "confirm" | "pending" | "done">("idle");
  const [error, setError] = useState("");
  const [hash, setHash] = useState<`0x${string}`>();

  async function claimBadge() {
    if (!address || phase !== "idle" || claimed.data !== 0n || Date.now() >= Date.parse(deadline)) return;
    setError("");
    try {
      if (chainId !== CHAIN_ID) {
        setPhase("switching");
        try {
          await switchChainAsync({ chainId: CHAIN_ID });
        } catch (error) {
          setPhase("idle");
          if (!isUserRejection(error)) openNetworkHelp();
          return;
        }
      }
      setPhase("confirm");
      const txHash = await writeContractAsync({
        account: address, address: claim.contract, chainId: CHAIN_ID, abi: GENESIS_SBT_ABI,
        functionName: "claim", args: [BigInt(rank), claim.proof],
      });
      setHash(txHash);
      setPhase("pending");
      const receipt = await waitForTransactionReceipt(config, { hash: txHash, chainId: CHAIN_ID });
      if (receipt.status !== "success") throw new Error("The claim reverted on GIWA Sepolia.");
      setPhase("done");
      void claimed.refetch();
    } catch (error) {
      setPhase("idle");
      if (!isUserRejection(error)) setError(shortMessage(error));
    }
  }

  if (phase === "done" || (claimed.data ?? 0n) > 0n) {
    return <p className="text-[14px] text-success">Genesis SBT claimed. {hash && <a className="link" href={explorerTxUrlFor(hash)} target="_blank" rel="noopener noreferrer">View transaction</a>}</p>;
  }
  if (claim.windowClosed) return <p className="meta">The Genesis claim window has closed.</p>;

  const text = phase === "switching" ? "Switching network…" : phase === "confirm" ? "Confirm in wallet…"
    : phase === "pending" ? "Claim pending…" : "Claim Genesis SBT";
  return (
    <div>
      <button className="btn btn-light btn-sm" type="button" disabled={claimed.data !== 0n || phase !== "idle"} onClick={claimBadge}>{text}</button>
      {claimed.isError && <button className="btn btn-quiet btn-sm ml-2" type="button" onClick={() => claimed.refetch()}>Retry status</button>}
      {error && <p role="alert" className="meta mt-2 text-danger">{error}</p>}
    </div>
  );
}
