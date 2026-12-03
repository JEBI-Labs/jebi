"use client";

import { useEffect, useRef, useState } from "react";
import { BakCard } from "@jebi/ui";
import { CHAIN_ID, type CallGetResponse } from "@jebi/core";
import { FAUCETS, SEPOLIA_FAUCET, SEPOLIA_ID, chainName, explorerTxUrlFor } from "../_lib/site";
import { useCardRunner, type RunnerHelp } from "./useCardRunner";
import { useWalletUI } from "./wallet";
import { useBalanceReader } from "./useBalanceReader";
import { Icon } from "./ui/Icon";
import { useToast } from "./ui/Toast";
import { GATE_SETTLE_MS, SiteLink, useEmbed } from "./embed-context";

/** The run button's label when the card hands over to its own page (embeds only). */
export const OPEN_ON_SITE = "Open on jebi.app";

/** Where the card photographs live (pre-sized copies of design/img, one per call type). */
export const CARD_PICTURES = "/img/cards";
/**
 * Origins whose /api/images/<id> icons are generated card pictures (docs/images.md): the site's own
 * base URL, known at build time so the server render and the browser pick the same picture.
 * @jebi/ui adds the page origin and jebi.app, www.jebi.app, api.jebi.app, jebi-app.onrender.com.
 */
export const IMAGE_ORIGINS: string[] = process.env.NEXT_PUBLIC_BASE_URL ? [process.env.NEXT_PUBLIC_BASE_URL] : [];

function shortIdOf(meta: CallGetResponse): string | undefined {
  try {
    return new URL(meta.links.calls[0]?.href ?? "", "http://x").pathname.split("/").pop() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The shared call card, wired to the connected wallet. Used in the landing fan, on Cards and on
 * the card page. Executing is always an explicit press of the card's action.
 */
export function RunnableCard({
  meta: initialMeta,
  showComposeNudge = false,
  detail = false,
  fill = false,
  inert = false,
  delivered,
  lazy,
  openLink = true,
  doneNudge,
  variant = "full",
  trust = false,
}: {
  meta: CallGetResponse;
  /** 'compact': the lower card (embeds). 'full': the photograph fills the card (the site). */
  variant?: "full" | "compact";
  /** Spell out the block trust in the meta line without the detail view's stage list. */
  trust?: boolean;
  showComposeNudge?: boolean;
  /** Shown under the card once the whole card has run (replaces the compose nudge). */
  doneNudge?: React.ReactNode;
  /** The detail view: the dense stage list and the full description. */
  detail?: boolean;
  /** Fill the slot's height (phone deck). */
  fill?: boolean;
  /** Shown but not the chosen card: no inputs, no notices. */
  inert?: boolean;
  /** Seed lamp control for the swallow delivery: false keeps the lamp dark until the seed lands. */
  delivered?: boolean;
  lazy?: boolean;
  openLink?: boolean;
}) {
  const r = useCardRunner(initialMeta);
  const { meta, state, help } = r;
  const { availability, connectWallet } = useWalletUI();
  const toast = useToast();
  const getBalance = useBalanceReader();
  const shortId = shortIdOf(initialMeta);
  const verified = meta.creator.dojang.verified && (meta.trust ? meta.trust.blocksVerified : true);

  // ---- inside a partner's frame (/embed) ----
  // The run button reads "Open on jebi.app" (a new tab) while the visibility gate is closed, when
  // this browser has no wallet in the frame, or when connecting gave up (no wallet, no answer).
  const embed = useEmbed();
  const [connectGaveUp, setConnectGaveUp] = useState(false);
  const connecting = useRef(false);
  const noWalletHere = availability === "install" || availability === "open-in-app" || connectGaveUp;
  const openOnSite = embed.embedded && (!embed.gateOpen || (!r.isConnected && noWalletHere));
  const openSite = () => {
    if (embed.openUrl) window.open(embed.openUrl, "_blank", "noopener");
  };
  const settling = () => embed.embedded && performance.now() - embed.gateOpenedAt < GATE_SETTLE_MS;
  const onExecute: typeof r.onExecute = !embed.embedded ? r.onExecute : async (call, values) => {
    if (openOnSite) return openSite();
    if (settling()) return;
    if (!r.isConnected) {
      // One wallet request at a time: presses while it is open are ignored.
      if (connecting.current) return;
      connecting.current = true;
      try {
        const result = await connectWallet();
        if (result === "no-wallet" || result === "timeout") setConnectGaveUp(true);
      } finally {
        connecting.current = false;
      }
      return;
    }
    return r.onExecute(call, values);
  };
  const onExecuteBatch: typeof r.onExecuteBatch = !embed.embedded ? r.onExecuteBatch : async (values) => {
    if (openOnSite) return openSite();
    if (settling()) return;
    return r.onExecuteBatch(values);
  };

  // Points earned: a toast, once per credited claim.
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (r.claim?.status !== "credited") return;
    const key = `${r.lastTx?.hash ?? ""}`;
    if (announced.current === key) return;
    announced.current = key;
    toast({
      tone: "points",
      title: `+${r.claim.points ?? 10} MOI`,
      body: <>Points credited for this run. <SiteLink embedded={embed.embedded} className="link" href="/points">See your points</SiteLink></>,
    });
  }, [embed.embedded, r.claim, r.lastTx, toast]);

  const stageChain = meta.chainId ?? CHAIN_ID;
  const notes = (
    <>
      {help && <HelpNote help={help} />}
      {!help && r.arrivingFrom !== null && state.phase === "idle" && (
        <p className="card-note" data-testid="cross-chain-wait">
          <Icon name="info" />
          <span>
            The previous step ran on {chainName(r.arrivingFrom)}. Bridged funds reach {chainName(stageChain)} in
            about 1–3 minutes. If this wallet already holds enough there, continue now.
          </span>
        </p>
      )}
      {state.phase === "success" && state.hasNext && r.upcomingCrossChain && (
        <p className="card-note">
          <Icon name="info" />
          <span>
            The next step runs on {chainName(r.upcomingCrossChain.to)}. Funds take about 1–3 minutes to
            arrive there; the card switches your wallet network for you.
          </span>
        </p>
      )}
      {r.isConnected && r.walletChainId !== stageChain && state.phase === "idle" && !help && (
        <p className="card-note" data-tone="info">
          <Icon name="info" />
          <span>This step runs on {chainName(stageChain)}. Your wallet will ask to switch network.</span>
        </p>
      )}
      {(() => {
        // What the wallet will be asked to approve, and to whom — before it opens (web audit C-2/C-3).
        const line = r.review ?? (state.phase === "idle" ? approveLine(meta.stages?.[meta.stage ?? 0]?.approve) : null);
        return line ? (
          <p className="card-note" data-tone="info" data-testid="approve-review">
            <Icon name="info" />
            <span>{line}</span>
          </p>
        ) : null;
      })()}
      {r.batchNote && state.phase !== "success" && (
        <p className="card-note" data-tone="info" data-testid="batch-fallback">
          <Icon name="info" />
          <span>{r.batchNote}</span>
        </p>
      )}
      {r.claim && r.claim.status !== "credited" && (
        <p className="card-note" data-tone="info" aria-live="polite" data-testid="points-claim">
          <Icon name="seed" />
          <span>
            {r.claim.status === "pending" && "Crediting your MOI points…"}
            {r.claim.status === "already" && "Points for this transaction were already credited."}
            {r.claim.status === "failed" && "Your transaction confirmed, but points could not be credited right now."}
            {r.claim.status === "link-required" && (embed.embedded
              ? <>Transaction confirmed. <SiteLink embedded className="link" href="/points">Link X on jebi.app to earn MOI</SiteLink> on future runs.</>
              : <>Transaction confirmed. <SiteLink embedded={false} className="link" href="/points">Link X on the Points page</SiteLink> to earn MOI on future runs.</>)}
            {r.claim.status === "before-link" && "This transaction confirmed before you linked X. Your next eligible run can earn MOI."}
          </span>
        </p>
      )}
    </>
  );

  const hasNotice = !!r.review || (state.phase === "idle" && !!meta.stages?.[meta.stage ?? 0]?.approve?.length) || !!help || r.arrivingFrom !== null || (state.phase === "success" && !!r.upcomingCrossChain) ||
    (r.isConnected && r.walletChainId !== stageChain) || (!!r.claim && r.claim.status !== "credited") || (!!r.batchNote && state.phase !== "success");

  return (
    <div className={`card-slot flex flex-col gap-3${fill ? " h-full" : ""}`}>
      <BakCard
        key={`${meta.label}:${meta.stage ?? 0}`}
        variant={variant}
        pictureBase={CARD_PICTURES}
        imageOrigins={IMAGE_ORIGINS}
        meta={meta}
        state={state}
        onExecute={onExecute}
        {...(r.sponsored && !r.batch ? { amount: "Gas free · sponsored" } : {})}
        onRetry={r.onRetry}
        onNext={r.onNext}
        batch={r.batch}
        onExecuteBatch={onExecuteBatch}
        showStages={detail}
        showTrust={detail || trust}
        showCommission={detail}
        fill={fill}
        inert={inert}
        lazy={lazy}
        lit={delivered === undefined ? undefined : delivered && verified}
        openHref={openLink && shortId ? `/b/${shortId}` : undefined}
        points={r.claim?.status === "credited" ? (r.claim.points ?? 10) : undefined}
        buttonLabel={openOnSite ? OPEN_ON_SITE : r.isConnected ? undefined : availability === "open-in-app" ? "Open in a wallet app" : "Connect wallet"}
        getBalance={r.isConnected ? getBalance : undefined}
        notice={hasNotice ? notes : undefined}
        txUrl={(hash) => explorerTxUrlFor(hash, r.lastTx?.chainId ?? meta.chainId ?? CHAIN_ID)}
      />
      {r.claim?.status === "credited" && (
        <p className="sr-only" aria-live="polite" data-testid="points-claim">+{r.claim.points ?? 10} MOI points credited.</p>
      )}
      {doneNudge && r.finished && doneNudge}
      {showComposeNudge && !embed.embedded && !doneNudge && r.finished && (
        <div className="callout callout-success items-center" data-testid="compose-nudge">
          <Icon name="check" />
          <span className="flex-1"><strong>Done.</strong> Make one of your own and earn when people run it.</span>
          <SiteLink embedded={false} href="/compose" className="btn btn-quiet btn-sm">Compose</SiteLink>
        </div>
      )}
    </div>
  );
}

function HelpNote({ help }: { help: NonNullable<RunnerHelp> }) {
  const { openNetworkHelp } = useWalletUI();
  if (help.kind === "wrong-network") {
    return (
      <div className="card-note" role="alert" data-testid="help-wrong-network">
        <Icon name="warn" />
        <div>
          <strong>Switch your wallet to {chainName(help.chainId)}</strong>
          Approve the network switch in your wallet, then press the button again.
          {help.chainId === CHAIN_ID && (
            <div className="links">
              <button type="button" className="btn btn-quiet btn-sm" onClick={openNetworkHelp} data-testid="open-network-help">
                Add GIWA Sepolia
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (help.kind === "insufficient-funds") {
    const onSepolia = help.chainId === SEPOLIA_ID;
    return (
      <div className="card-note" role="alert" data-testid="help-no-funds">
        <Icon name="warn" />
        <div>
          <strong>Not enough ETH on {chainName(help.chainId)}</strong>
          {help.afterBridge
            ? "If you just bridged, the funds may still be on their way (about 1–3 minutes). Otherwise top up from a faucet, then press the button again."
            : "This call and its gas are paid in test ETH. Get some from a faucet, then press the button again."}
          <div className="links">
            {(onSepolia ? [SEPOLIA_FAUCET] : FAUCETS).map((f) => (
              <a key={f.url} className="btn btn-quiet btn-sm" href={f.url} target="_blank" rel="noopener noreferrer">
                {f.name} <Icon name="open" size={12} />
              </a>
            ))}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="card-note" data-tone="danger" role="alert" data-testid="help-rpc">
      <Icon name="alert" />
      <div>
        <strong>The network did not respond as expected</strong>
        <span className="break-words">{help.message}</span> Press Retry; your funds were not moved.
      </div>
    </div>
  );
}

/**
 * "Approve WETH → JEBI router 0x7e05…6f65" from the stage metadata: short, but always the token and
 * whom it is approved to (web audit C-3). The exact amounts follow in the review before the wallet.
 */
export function approveLine(approve: { symbol: string; spender: string; spenderName: string }[] | undefined): string | null {
  if (!approve?.length) return null;
  const parts = approve.map((a) => `${a.symbol} → ${a.spenderName} ${a.spender.slice(0, 6)}…${a.spender.slice(-4)}`);
  return `Approve ${parts.join(", ")}`;
}
