"use client";

import { useState } from "react";
import { GIWA_ADD_CHAIN } from "../_lib/site";
import { isUserRejection } from "../_lib/errors";
import { useConfig } from "wagmi";
import { getAccount } from "wagmi/actions";
import { useWalletProvider, useWalletUI, type Eip1193 } from "./wallet";
import { Icon } from "./ui/Icon";
import { useToast } from "./ui/Toast";

/** Adds GIWA Sepolia to the injected wallet with wallet_addEthereumChain (and switches to it). */
export function AddNetworkButton({ size = "md" }: { size?: "sm" | "md" }) {
  const { connectWallet } = useWalletUI();
  const getProvider = useWalletProvider();
  const config = useConfig();
  const toast = useToast();
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function add() {
    if (status === "busy") return;
    setStatus("busy");
    setError(null);
    // The request goes to the chosen wallet's own provider. Not connected yet: choose a wallet first.
    let eth = await getProvider();
    if (!eth) {
      if ((await connectWallet()) !== "connected") {
        setStatus("idle");
        return;
      }
      eth = ((await getAccount(config).connector?.getProvider?.()) as Eip1193 | undefined) ?? null;
      if (!eth) {
        setStatus("error");
        setError("The wallet did not answer. Open it and try again.");
        return;
      }
    }
    try {
      await eth.request({ method: "wallet_addEthereumChain", params: [GIWA_ADD_CHAIN] });
      setStatus("done");
      toast({ title: "GIWA Sepolia added", body: "Your wallet is on the right network.", tone: "success" });
    } catch (err) {
      if (isUserRejection(err)) {
        setStatus("idle");
        toast({ title: "Network not added", body: "The request was declined in your wallet." });
        return;
      }
      setStatus("error");
      setError(err instanceof Error ? err.message.split("\n")[0] : "The wallet refused the request.");
    }
  }

  return (
    <span className="inline-flex flex-col gap-2">
      <button
        type="button"
        onClick={add}
        disabled={status === "busy"}
        aria-busy={status === "busy"}
        className={`btn ${size === "sm" ? "btn-sm" : ""} ${status === "done" ? "btn-quiet" : "btn-light"}`}
        data-testid="add-network"
      >
        {status === "busy" && <span className="spinner" aria-hidden="true" />}
        {status === "done" && <Icon name="check" />}
        {status === "busy" ? "Check your wallet…" : status === "done" ? "GIWA Sepolia added" : "Add GIWA Sepolia to wallet"}
      </button>
      {error && <span role="alert" className="flex items-start gap-1.5 text-[13px] leading-[18px] text-danger"><Icon name="alert" size={14} className="mt-0.5 flex-none" />{error}</span>}
    </span>
  );
}
