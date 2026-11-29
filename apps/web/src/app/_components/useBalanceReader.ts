"use client";

import { useCallback } from "react";
import { erc20Abi } from "viem";
import { useAccount, useConfig } from "wagmi";
import { getBalance, readContract } from "wagmi/actions";

/** What @jebi/ui's BakCard asks: native ETH on a chain, or an ERC-20 there. */
type Asset = { chainId: number; token?: `0x${string}` };

/**
 * The connected wallet's balance reader for the card's amount figure ("Balance 240", Max). Undefined
 * while no wallet is connected, so the card hides the balance. Any RPC failure reads as unknown.
 */
export function useBalanceReader(): ((asset: Asset) => Promise<bigint | null>) | undefined {
  const { address, isConnected } = useAccount();
  const config = useConfig();
  const read = useCallback(
    async (asset: Asset): Promise<bigint | null> => {
      if (!address) return null;
      if (!config.chains.some((c) => c.id === asset.chainId)) return null;
      const chainId = asset.chainId as (typeof config.chains)[number]["id"];
      try {
        if (!asset.token) return (await getBalance(config, { address, chainId })).value;
        return await readContract(config, { address: asset.token, abi: erc20Abi, functionName: "balanceOf", args: [address], chainId });
      } catch {
        return null;
      }
    },
    [address, config],
  );
  return isConnected && address ? read : undefined;
}
