"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MOI_PROGRAM } from "@jebi/core";
import { useSignMessage } from "wagmi";
import { INVITE_CODE_RE, referralGoals, referralMessage, X_MIN_ACCOUNT_AGE_DAYS, type MoiProgramState, type ReferralAction } from "@/lib/moi-program";
import { Icon } from "../_components/ui/Icon";
import { Missions } from "./Missions";

const X_OUTCOMES = new Map([
  ["cancelled", "X authorization was cancelled."],
  ["conflict", "This X account or wallet is already linked to another account."],
  ["expired", "Your X link session expired. Try again in the same browser tab."],
  ["unavailable", "X could not verify your account. Try again."],
]);

/** The wallet's MOI program state (missions, referral, X link). Shared by the hero and the program cards. */
export function useMoiProgram(account?: string) {
  return useQuery({
    queryKey: ["points", "program", account?.toLowerCase()],
    enabled: !!account,
    queryFn: async () => {
      const response = await fetch(`/api/points/referrals?account=${account}`);
      if (!response.ok) throw new Error("The MOI program could not be loaded.");
      return await response.json() as MoiProgramState;
    },
  });
}

/**
 * The MOI program: the access bar (only while X still needs linking), the missions card, and the
 * side column, which holds whatever the page passes as `aside` above the invite card.
 */
export function MoiProgram({ account, origin, invite, onConnect, requiresX, xAvailable, xOutcome, aside, rankShare }: {
  account?: `0x${string}`;
  origin: string;
  invite?: string;
  onConnect: () => Promise<void>;
  requiresX: boolean;
  xAvailable: boolean;
  xOutcome?: string;
  aside?: ReactNode;
  rankShare?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const { signMessageAsync } = useSignMessage();
  const [code, setCode] = useState(invite ?? "");
  const [action, setAction] = useState<ReferralAction>();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState("");
  const state = useMoiProgram(account);
  const canParticipate = !requiresX || !!state.data?.xLinked;
  const referral = canParticipate ? state.data?.referral : undefined;
  const goals = referralGoals(referral?.rewarded ?? 0);
  const nextGoal = goals.find((goal) => goal > (referral?.rewarded ?? 0))!;
  const shareUrl = referral?.code ? `${origin}/points?ref=${referral.code}` : undefined;
  const shareOnX = shareUrl ? `https://x.com/intent/tweet?${new URLSearchParams({ url: shareUrl })}` : undefined;
  const inviteCode = code.trim().toLowerCase();
  const xMessage = linkError || X_OUTCOMES.get(xOutcome ?? "");
  const needsX = !!account && !!state.data && !state.data.xLinked && (requiresX || xAvailable);
  const locked = !account ? "connect" : requiresX && state.data && !state.data.xLinked ? "link-x" : undefined;

  async function connectX() {
    if (!account || linking) return;
    setLinking(true);
    setLinkError("");
    try {
      async function request(body: object) {
        const response = await fetch("/api/identity/x", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ account, ...body }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "X linking is temporarily unavailable.");
        return result;
      }
      const { message } = await request({ action: "begin", invite });
      const signature = await signMessageAsync({ account, message });
      const { url } = await request({ action: "authorize", signature });
      const destination = new URL(url);
      if (destination.origin !== "https://x.com" || destination.pathname !== "/i/oauth2/authorize") throw new Error("X authorization could not start.");
      window.location.assign(destination.href);
    } catch (cause) {
      setLinkError(cause instanceof Error ? cause.message.split("\n")[0] : "X authorization could not start.");
      setLinking(false);
    }
  }

  async function submit(next: ReferralAction) {
    if (!account || action || !canParticipate) return;
    setAction(next);
    setError("");
    try {
      const issuedAt = Math.floor(Date.now() / 1000);
      const signedCode = next === "accept-code" ? inviteCode : "";
      const signature = await signMessageAsync({ account, message: referralMessage(origin, account, next, signedCode, issuedAt) });
      const response = await fetch("/api/points/referrals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, action: next, code: signedCode, signature, issuedAt }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The request could not be saved.");
      await queryClient.invalidateQueries({ queryKey: ["points", "program", account.toLowerCase()] });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message.split("\n")[0] : "The request could not be saved.";
      setError(reason);
    } finally {
      setAction(undefined);
    }
  }

  function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (INVITE_CODE_RE.test(inviteCode)) void submit("accept-code");
  }

  async function copyInvite() {
    if (!shareUrl) return;
    setError("");
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
    } catch {
      setError("You can select and copy the link above.");
    }
  }

  const linkXButton = (
    <button className="btn btn-light btn-sm" type="button" onClick={connectX} disabled={linking || state.isPending || !xAvailable} aria-busy={linking}>
      {linking && <span className="spinner" aria-hidden="true" />}
      {linking ? "Connecting to X…" : "Link X"}
    </button>
  );

  return (
    <>
      {(needsX || xMessage) && (
        <section id="moi-account" className="points-access callout callout-warn scroll-mt-24" aria-labelledby="moi-account-title">
          <Icon name="warn" />
          <div className="points-access-body">
            <p className="grow">
              <strong id="moi-account-title">MOI access</strong>{" "}
              <span className="text-text-muted">{requiresX ? "Connect your wallet and link X to earn MOI and use referrals." : "Link X to verify your account for the MOI program."}</span>
            </p>
            {needsX && (
              <div className="flex flex-wrap items-center gap-3">
                <span className="flex items-center gap-1.5 text-[13px] text-success"><Icon name="check" />Wallet connected</span>
                {linkXButton}
              </div>
            )}
            {needsX && !xAvailable && <p className="meta w-full">X linking is temporarily unavailable.</p>}
            {xMessage && <p className="w-full text-[14px] text-text-muted" role="alert">{xMessage}</p>}
          </div>
        </section>
      )}
      {requiresX && state.data?.xLinked && state.data.xEarnsFrom && (
        <section className="points-access callout callout-warn" aria-labelledby="moi-wait-title">
          <Icon name="warn" />
          <p>
            <strong id="moi-wait-title">MOI starts {new Date(state.data.xEarnsFrom).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}</strong>{" "}
            <span className="text-text-muted">Your X account is under {X_MIN_ACCOUNT_AGE_DAYS} days old. Runs before that date earn no MOI and are not counted later.</span>
          </p>
        </section>
      )}

      <div className="points-grid">
        <Missions
          account={account}
          program={canParticipate ? state.data : undefined}
          loading={!!account && state.isPending}
          locked={locked}
          onConnect={onConnect}
          linkX={locked === "link-x" ? linkXButton : undefined}
        />

        <div className="points-side">
          {aside}
          <section id="referrals" className="panel points-card scroll-mt-24" aria-labelledby="moi-invites">
            <div className="points-card-head">
              <h2 id="moi-invites" className="h-item">Invite a wallet</h2>
              <span className="meta">+{MOI_PROGRAM.inviterBonus} MOI each</span>
            </div>
            <p className="text-[14px] text-text-muted">Earn {MOI_PROGRAM.inviterBonus} MOI per eligible invite. Your friend earns {MOI_PROGRAM.inviteeBonus} MOI on their first eligible run.</p>
            {!requiresX && <p className="meta mt-2">After the first {MOI_PROGRAM.walletOnlyReferralLimit} rewards, both wallets must link X to earn the inviter bonus.</p>}
            {!account ? (
              <div className="points-card-foot grid gap-3">
                {invite && <p className="text-[14px] text-amber-text">You have an invite code. Connect your wallet to accept it.</p>}
                <div><button className="btn btn-light btn-sm" type="button" onClick={onConnect}>Connect wallet</button></div>
              </div>
            ) : state.isError ? (
              <div className="mt-5 flex items-center gap-3" role="alert">
                <p className="text-[14px] text-text-muted">Invites could not be loaded.</p>
                <button className="btn btn-quiet btn-sm" type="button" onClick={() => state.refetch()}>Retry</button>
              </div>
            ) : !canParticipate && state.data ? (
              <p className="callout mt-4"><Icon name="info" /><span>Link X to create or accept an invite.</span></p>
            ) : referral ? (
              <>
                {shareUrl ? (
                  <div className="mt-4 grid gap-2">
                    <div className="flex gap-2">
                      <input className="input num min-w-0 flex-1 text-sm" readOnly value={shareUrl} aria-label="Your invite link" onFocus={(e) => e.currentTarget.select()} />
                      <button className="btn btn-light btn-sm shrink-0" type="button" onClick={copyInvite}><Icon name={copied ? "check" : "copy"} />{copied ? "Copied" : "Copy link"}</button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a className="btn btn-quiet btn-sm" href={shareOnX} target="_blank" rel="noopener noreferrer">Share on X <Icon name="open" /></a>
                      {rankShare}
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button className="btn btn-light btn-sm" type="button" disabled={!!action} aria-busy={action === "create-code"} onClick={() => submit("create-code")}>
                      {action === "create-code" && <span className="spinner" aria-hidden="true" />}
                      {action === "create-code" ? "Confirm in wallet…" : "Create invite link"}
                    </button>
                    {rankShare}
                  </div>
                )}
                <dl className="points-trio">
                  {[["Pending", referral.pending], ["Qualified", referral.qualified], ["MOI earned", referral.earned]].map(([label, value]) => (
                    <div key={label}>
                      <dt className="meta">{label}</dt>
                      <dd className="num mt-1 text-lg">{value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="points-card-foot grid gap-2" aria-labelledby="referral-milestones">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 id="referral-milestones" className="text-[14px] text-text-muted">Next goal: {nextGoal} rewarded {nextGoal === 1 ? "invite" : "invites"}</h3>
                    <span className="num text-[13px] text-text-muted">{referral.rewarded}/{nextGoal} · {nextGoal * MOI_PROGRAM.inviterBonus} MOI</span>
                  </div>
                  <progress aria-label="Progress to next referral goal" className="moi-meter" value={referral.rewarded} max={nextGoal} />
                  {referral.status === "available" ? (
                    <form onSubmit={accept} className="mt-3">
                      <label className="mb-2 block text-[14px]" htmlFor="moi-invite-code">Have an invite code?</label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input className="input num min-w-0 flex-1 text-sm" id="moi-invite-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="16-character code" maxLength={16} autoComplete="off" spellCheck={false} />
                        <button className="btn btn-quiet btn-sm" disabled={!!action || !INVITE_CODE_RE.test(inviteCode)} aria-busy={action === "accept-code"}>{action === "accept-code" ? "Confirm in wallet…" : "Accept invite"}</button>
                      </div>
                    </form>
                  ) : (
                    <p className="meta mt-1" role="status">
                      {referral.status === "pending" ? "Invite accepted. Earn the bonus by completing a credited, value-moving GIWA card from another creator." :
                        referral.status === "qualified" ? "Your invite qualified. The bonus is in your points history." : "Invite codes must be accepted before your first credited value-moving GIWA run."}
                    </p>
                  )}
                </div>
              </>
            ) : <div className="mt-4 grid gap-2" role="status" aria-label="Loading your invite status"><div className="skeleton h-9 w-full" /><div className="skeleton h-14 w-full" /></div>}
            {error && <p className="mt-3 text-[14px] text-text-muted" role="alert">{error}</p>}
          </section>
        </div>
      </div>
    </>
  );
}
