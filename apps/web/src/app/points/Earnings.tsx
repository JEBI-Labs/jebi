"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { encodeFunctionData } from "viem";
import { useAccount, useConfig, useReadContracts, useSendTransaction, useSwitchChain } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { CHAIN_ID, JEBI_ROUTER_ABI } from "@jebi/core";
import { Icon } from "../_components/ui/Icon";
import { RowsSkeleton } from "../_components/ui/bits";
import { useToast } from "../_components/ui/Toast";
import { useWalletUI } from "../_components/wallet";
import { isUserRejection, shortMessage } from "../_lib/errors";
import { explorerTxUrlFor, shortAddress } from "../_lib/site";
import { formatAmount, getJson, type CreatorStats } from "../_lib/stats-client";

interface Claimable { asset: string; symbol: string; decimals: number; amount: bigint }

type Phase =
  | { phase: "idle" }
  | { phase: "switching" }
  | { phase: "confirm" }
  | { phase: "pending"; hash: `0x${string}` }
  | { phase: "done"; hash: `0x${string}` }
  | { phase: "error"; message: string; hash?: `0x${string}` };

/**
 * The commission a creator's cards have earned through JebiRouter: what can be withdrawn now (read
 * on chain: router.claimable for ETH, router.claimableToken for each routed token, which the fee
 * vault holds), a Withdraw button per asset, and the lifetime share per card (from router events).
 */
export function Earnings({ account, canWithdraw, onConnect }: { account?: string; canWithdraw: boolean; onConnect: () => void }) {
  const stats = useQuery({
    queryKey: ["stats", "creator", account?.toLowerCase()],
    queryFn: () => getJson<CreatorStats>(`/api/stats/creators/${account}`),
    enabled: !!account,
  });
  const router = stats.data?.source.router as `0x${string}` | null | undefined;
  const tokens = stats.data?.tokens ?? [];
  // One multicall: router.claimable(account), then router.claimableToken(token, account) per token.
  const contracts = account && router ? [
    { address: router, abi: JEBI_ROUTER_ABI, functionName: "claimable", args: [account], chainId: CHAIN_ID },
    ...tokens.map((t) => ({ address: router, abi: JEBI_ROUTER_ABI, functionName: "claimableToken", args: [t.address, account], chainId: CHAIN_ID })),
  ] : [];
  const reads = useReadContracts({
    allowFailure: true,
    contracts: contracts as unknown as readonly { address: `0x${string}`; abi: typeof JEBI_ROUTER_ABI; functionName: "claimable"; args: readonly [`0x${string}`]; chainId: typeof CHAIN_ID }[],
    query: { enabled: !!account && !!router, refetchInterval: 30_000, refetchIntervalInBackground: false },
  });

  if (!account) {
    return (
      <div className="panel panel-pad mt-6 flex flex-col items-start gap-4">
        <p className="text-[15px] text-text-muted">Connect your wallet to see the commission your cards have earned and withdraw it.</p>
        <button type="button" className="btn btn-light" onClick={onConnect}>Connect wallet</button>
      </div>
    );
  }
  if (stats.isLoading) return <div className="mt-6"><RowsSkeleton rows={3} label="Loading earnings" /></div>;
  if (stats.isError || !stats.data) {
    return (
      <div className="callout callout-danger mt-6 items-center" role="alert">
        <Icon name="alert" /><span className="flex-1">Earnings could not be loaded.</span>
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => stats.refetch()}>Retry</button>
      </div>
    );
  }
  if (!router) {
    return <p className="mt-6 text-[15px] text-text-muted">This server routes no calls through JebiRouter, so there is no commission to show.</p>;
  }

  const d = stats.data;
  const readFailed = reads.isError || (reads.data?.some((r) => r.status === "failure") ?? false);
  const claimable: Claimable[] | undefined = reads.data && !reads.isError ? [
    { asset: "eth", symbol: "ETH", decimals: 18, amount: reads.data[0]?.status === "success" ? (reads.data[0].result as bigint) : 0n },
    ...tokens.map((t, i) => ({ asset: t.address, symbol: t.symbol, decimals: t.decimals, amount: reads.data![i + 1]?.status === "success" ? (reads.data![i + 1].result as bigint) : 0n })),
  ] : undefined;
  // ETH always; a token only when something is claimable or was ever earned in it.
  const earnedIn = new Set(d.earned.map((e) => e.asset));
  const shown = claimable?.filter((c) => c.asset === "eth" || c.amount > 0n || earnedIn.has(c.asset));

  return (
    <div className="mt-6 grid gap-10 lg:grid-cols-2 lg:gap-16">
      <section aria-labelledby="claimable">
        <h3 id="claimable" className="h-item">Ready to withdraw</h3>
        <p className="mt-1 text-[14px] text-text-muted">Read from JebiRouter on GIWA Sepolia. Each asset is withdrawn in one transaction, to this wallet.</p>
        {!shown ? <div className="mt-4"><RowsSkeleton rows={2} label="Reading balances" /></div> : (
          <ul className="row-list mt-4" data-testid="claimable">
            {shown.map((c) => <ClaimRow key={c.asset} c={c} router={router} canWithdraw={canWithdraw} onDone={() => { void reads.refetch(); void stats.refetch(); }} />)}
          </ul>
        )}
        {readFailed && (
          <div className="callout callout-warn mt-4 items-center" role="status">
            <Icon name="warn" /><span className="flex-1">Some balances could not be read from GIWA Sepolia.</span>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => reads.refetch()}>Retry</button>
          </div>
        )}
        {!canWithdraw && <p className="mt-4 text-[13px] text-text-subtle">Read only. Connect {shortAddress(account)} to withdraw.</p>}
      </section>

      <section aria-labelledby="lifetime">
        <h3 id="lifetime" className="h-item">Earned so far</h3>
        <p className="mt-1 text-[14px] text-text-muted">The creator&apos;s 70% of the 1% commission, from JebiRouter events{d.runs ? ` over ${d.runs} ${d.runs === 1 ? "run" : "runs"}` : ""}.</p>
        {d.earned.length === 0 ? (
          <div className="panel panel-pad mt-4 flex flex-col items-start gap-3">
            <p className="text-[15px] text-text-muted">No commission yet. Cards that send ETH or spend tokens through JebiRouter earn it when someone runs them.</p>
            <Link className="btn btn-quiet btn-sm" href="/compose">Compose a card</Link>
          </div>
        ) : (
          <>
            <p className="mt-4 flex flex-wrap gap-x-6 gap-y-1" data-testid="lifetime">
              {d.earned.map((e) => <span key={e.asset} className="num text-[20px]">{formatAmount(e.amount, e.decimals)} <span className="text-[14px] text-text-subtle">{e.symbol}</span></span>)}
            </p>
            <table className="amt-table mt-5" data-testid="per-card">
              <thead><tr><th scope="col">Card</th><th scope="col">Runs</th><th scope="col">Earned</th></tr></thead>
              <tbody>
                {d.cards.map((c) => (
                  <tr key={c.shortId ?? "none"}>
                    <th scope="row" className="max-w-[16rem] truncate">{c.shortId ? <Link className="link" href={`/b/${c.shortId}`}>{c.title}</Link> : <span className="text-text-muted">Runs without a JEBI card</span>}</th>
                    <td className="num">{c.runs}</td>
                    <td className="num">{c.earned.map((e) => <span key={e.asset} className="block">{formatAmount(e.amount, e.decimals)} {e.symbol}</span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
}

function ClaimRow({ c, router, canWithdraw, onDone }: { c: Claimable; router: `0x${string}`; canWithdraw: boolean; onDone: () => void }) {
  const [s, setS] = useState<Phase>({ phase: "idle" });
  const { chainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const wagmiConfig = useConfig();
  const toast = useToast();
  const { openNetworkHelp } = useWalletUI();
  const busy = s.phase === "switching" || s.phase === "confirm" || s.phase === "pending";

  async function withdraw() {
    if (busy) return;
    try {
      if (chainId !== CHAIN_ID) {
        setS({ phase: "switching" });
        try {
          await switchChainAsync({ chainId: CHAIN_ID });
        } catch (err) {
          setS({ phase: "idle" });
          if (!isUserRejection(err)) openNetworkHelp();
          return;
        }
      }
      setS({ phase: "confirm" });
      const data = c.asset === "eth"
        ? encodeFunctionData({ abi: JEBI_ROUTER_ABI, functionName: "withdraw" })
        : encodeFunctionData({ abi: JEBI_ROUTER_ABI, functionName: "withdrawToken", args: [c.asset as `0x${string}`] });
      const hash = await sendTransactionAsync({ to: router, data, value: 0n, chainId: CHAIN_ID });
      setS({ phase: "pending", hash });
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash, chainId: CHAIN_ID });
      if (receipt.status !== "success") {
        setS({ phase: "error", message: "The withdrawal reverted on chain. Nothing was moved.", hash });
        return;
      }
      setS({ phase: "done", hash });
      toast({ title: `${c.symbol} withdrawn`, body: `${formatAmount(c.amount, c.decimals)} ${c.symbol} is in your wallet.`, tone: "success" });
      onDone();
    } catch (err) {
      if (isUserRejection(err)) { setS({ phase: "idle" }); return; }
      setS({ phase: "error", message: /NothingToWithdraw/.test(String((err as Error)?.message)) ? "There is nothing to withdraw any more." : shortMessage(err) });
    }
  }

  const label = s.phase === "switching" ? "Switching network…" : s.phase === "confirm" ? "Confirm in wallet…" : s.phase === "pending" ? "Withdrawing…" : "Withdraw";
  const txHash = "hash" in s ? s.hash : undefined;
  return (
    <li className="py-3">
      <div className="flex items-center justify-between gap-4">
        <span className="min-w-0">
          <span className="num block text-[18px]">{formatAmount(c.amount, c.decimals)} <span className="text-[14px] text-text-subtle">{c.symbol}</span></span>
          {txHash && (
            <span className="meta mt-0.5 block">
              <span>{s.phase === "done" ? <span className="ok">Withdrawn</span> : s.phase === "pending" ? "Waiting for GIWA Sepolia" : "Transaction"}</span>
              <span><a className="link num" href={explorerTxUrlFor(txHash)} target="_blank" rel="noopener noreferrer">{shortAddress(txHash)}</a></span>
            </span>
          )}
        </span>
        {canWithdraw && (
          <button type="button" className="btn btn-light btn-sm btn-touch" onClick={withdraw} disabled={busy || c.amount === 0n} aria-busy={busy} data-testid={`withdraw-${c.symbol}`}>
            {busy && <span className="spinner" aria-hidden="true" />}{c.amount === 0n && s.phase !== "done" ? "Nothing to withdraw" : s.phase === "done" && c.amount === 0n ? "Withdrawn" : label}
          </button>
        )}
      </div>
      {s.phase === "error" && <p className="mt-2 text-[13px] text-danger" role="alert">{s.message}</p>}
    </li>
  );
}
