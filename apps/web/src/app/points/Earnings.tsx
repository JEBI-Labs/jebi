"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { encodeFunctionData } from "viem";
import { useAccount, useConfig, useReadContracts, useSendTransaction, useSwitchChain } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { CHAIN_ID, JEBI_ROUTER_ABI } from "@jebi/core";
import { Icon } from "../_components/ui/Icon";
import { CountUpAmount, RowsSkeleton } from "../_components/ui/bits";
import { useToast } from "../_components/ui/Toast";
import { useWalletUI } from "../_components/wallet";
import { RetryButton } from "./RetryButton";
import { isUserRejection, shortMessage } from "../_lib/errors";
import { explorerTxUrlFor, shortAddress } from "../_lib/site";
import { formatAmount, getJson, type CreatorStats } from "../_lib/stats-client";

/** Cards listed before "+N more": the ones with the most runs (the API sorts by runs). */
const TOP_CARDS = 3;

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
  const [showAll, setShowAll] = useState(false);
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
      <div className="flex flex-1 flex-col items-start gap-4">
        <p className="text-[14px] text-text-muted">Earn a share each time someone runs a card you published.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-light btn-sm" onClick={onConnect}>Connect wallet</button>
          <Link className="btn btn-quiet btn-sm btn-touch" href="/compose">Compose a card</Link>
        </div>
      </div>
    );
  }
  if (stats.isLoading) return <RowsSkeleton rows={2} label="Loading earnings" />;
  if (stats.isError || !stats.data) {
    return (
      <div className="callout callout-danger items-center" role="alert">
        <Icon name="alert" /><span className="flex-1">Earnings could not be loaded.</span>
        <RetryButton query={stats} />
      </div>
    );
  }
  if (!router) {
    return <p className="text-[14px] text-text-muted">This server routes no calls through JebiRouter, so there is no commission to show.</p>;
  }

  const d = stats.data;
  const readFailed = reads.isError || (reads.data?.some((r) => r.status === "failure") ?? false);
  const claimable: Claimable[] | undefined = reads.data && !reads.isError ? [
    { asset: "eth", symbol: "ETH", decimals: 18, amount: reads.data[0]?.status === "success" ? (reads.data[0].result as bigint) : 0n },
    ...tokens.map((t, i) => ({ asset: t.address, symbol: t.symbol, decimals: t.decimals, amount: reads.data![i + 1]?.status === "success" ? (reads.data![i + 1].result as bigint) : 0n })),
  ] : undefined;
  // Only assets with something to withdraw: one Withdraw button per asset that holds a balance.
  const shown = claimable?.filter((c) => c.amount > 0n);

  // An asset the router saw with no creator cut yet is not "earned": it is not listed.
  const earned = d.earned.filter(nonZero);
  return (
    <div className="points-earnings-body flex flex-1 flex-col">
      <h3 id="claimable" className="text-[13px] text-text-muted">Ready to withdraw</h3>
      {!shown ? <div className="mt-3"><RowsSkeleton rows={1} label="Reading balances" /></div> : shown.length === 0 ? (
        <p className="mt-2 text-[14px] text-text-muted" data-testid="claimable">Nothing to withdraw right now.</p>
      ) : (
        <ul className="row-list" data-testid="claimable">
          {shown.map((c) => <ClaimRow key={c.asset} c={c} router={router} canWithdraw={canWithdraw} onDone={() => { void reads.refetch(); void stats.refetch(); }} />)}
        </ul>
      )}
      {readFailed && (
        <div className="callout callout-warn mt-3 items-center" role="status">
          <Icon name="warn" /><span className="flex-1">Some balances could not be read from GIWA Sepolia.</span>
          <RetryButton query={reads} />
        </div>
      )}
      <div className="points-card-foot">
        {earned.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[14px] text-text-muted">No commission yet. Cards that send ETH or spend tokens earn it when someone runs them.</p>
            <Link className="btn btn-quiet btn-sm btn-touch" href="/compose">Compose a card</Link>
          </div>
        ) : (
          <ul className="points-earned" data-testid="per-card" aria-labelledby="lifetime">
            <li id="lifetime" className="points-earned-total">
              <span className="meta">Earned so far{d.runs ? `, ${d.runs} ${d.runs === 1 ? "run" : "runs"}` : ""}</span>
              <span className="points-earned-amounts num">{earned.map((e) => <span key={e.asset}>{formatAmount(e.amount, e.decimals)} <span className="text-text-subtle">{e.symbol}</span></span>)}</span>
            </li>
            {(showAll ? d.cards : d.cards.slice(0, TOP_CARDS)).map((c) => (
              <li key={c.shortId ?? "none"} className="points-earned-card">
                <span className="min-w-0 truncate">{c.shortId ? <Link className="link" href={`/b/${c.shortId}`}>{c.title}</Link> : <span className="text-text-muted">Runs without a JEBI card</span>}</span>
                <span className="points-earned-amounts num text-text-muted"><span>{c.runs} {c.runs === 1 ? "run" : "runs"}</span>{c.earned.filter(nonZero).map((e) => <span key={e.asset}>{formatAmount(e.amount, e.decimals)} {e.symbol}</span>)}</span>
              </li>
            ))}
            {d.cards.length > TOP_CARDS && (
              <li>
                <button type="button" className="btn btn-ghost btn-sm points-earned-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                  {showAll ? "Show top cards" : `+${d.cards.length - TOP_CARDS} more ${d.cards.length - TOP_CARDS === 1 ? "card" : "cards"}`}
                  <Icon name="chevron-down" size={13} className={showAll ? "rotate-180" : undefined} />
                </button>
              </li>
            )}
          </ul>
        )}
        {!canWithdraw && <p className="mt-3 text-[13px] text-text-subtle">Read only. Connect {shortAddress(account)} to withdraw.</p>}
      </div>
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

  // The toast announces it (the person may have scrolled on); the same words stay under the amount.
  function fail(title: string, message: string, hash?: `0x${string}`) {
    setS({ phase: "error", message, hash });
    toast({ title, body: message, tone: "error" });
  }

  async function withdraw() {
    if (busy) return;
    let sent: `0x${string}` | undefined;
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
      sent = hash;
      setS({ phase: "pending", hash });
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash, chainId: CHAIN_ID });
      if (receipt.status !== "success") {
        fail(`${c.symbol} not withdrawn`, "The withdrawal reverted on chain. Nothing was moved.", hash);
        return;
      }
      setS({ phase: "done", hash });
      toast({ title: `${c.symbol} withdrawn`, body: `${formatAmount(c.amount, c.decimals)} ${c.symbol} is in your wallet.`, tone: "success" });
      onDone();
    } catch (err) {
      if (isUserRejection(err)) { setS({ phase: "idle" }); return; }
      const gone = /NothingToWithdraw/.test(String((err as Error)?.message));
      // Once sent, a throw can mean a revert or an answer that never came: say only what is known, and keep the link.
      if (sent && !gone) { fail("Withdrawal not confirmed", "It was sent, but it is not confirmed as done. Check the transaction before trying again.", sent); return; }
      fail(`${c.symbol} not withdrawn`, gone ? "There is nothing to withdraw any more." : shortMessage(err), sent);
    }
  }

  const label = s.phase === "switching" ? "Switching network…" : s.phase === "confirm" ? "Confirm in wallet…" : s.phase === "pending" ? "Withdrawing…" : "Withdraw";
  const txHash = "hash" in s ? s.hash : undefined;
  return (
    <li className="py-3">
      <div className="flex items-center justify-between gap-4">
        <span className="min-w-0">
          <span className="num block text-[24px] leading-tight"><CountUpAmount text={formatAmount(c.amount, c.decimals)} /> <span className="text-[14px] text-text-subtle">{c.symbol}</span></span>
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
      {s.phase === "error" && <p className="mt-2 text-[13px] text-danger">{s.message}</p>}
    </li>
  );
}

/** Lifetime amounts are decimal strings in raw units; "0" means nothing earned in that asset. */
function nonZero(e: { amount: string }) {
  return e.amount !== "0";
}
