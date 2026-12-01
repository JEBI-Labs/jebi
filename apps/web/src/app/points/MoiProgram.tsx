"use client";

import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MOI_PROGRAM } from "@jebi/core";
import { useSignMessage } from "wagmi";
import { INVITE_CODE_RE, referralGoals, referralMessage, type MoiProgramState, type ReferralAction } from "@/lib/moi-program";
import { Icon } from "../_components/ui/Icon";
import { Missions } from "./Missions";

const X_OUTCOMES = new Map([
  ["cancelled", "X authorization was cancelled."],
  ["conflict", "This X account or wallet is already linked to another account."],
  ["expired", "Your X link session expired. Try again in the same browser tab."],
  ["unavailable", "X could not verify your account. Try again."],
]);

export function MoiProgram({ account, origin, invite, onConnect, requiresX, xAvailable, xOutcome }: {
  account?: `0x${string}`;
  origin: string;
  invite?: string;
  onConnect: () => Promise<void>;
  requiresX: boolean;
  xAvailable: boolean;
  xOutcome?: string;
}) {
  const queryClient = useQueryClient();
  const { signMessageAsync } = useSignMessage();
  const [code, setCode] = useState(invite ?? "");
  const [action, setAction] = useState<ReferralAction>();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState("");
  const state = useQuery({
    queryKey: ["points", "program", account?.toLowerCase()],
    enabled: !!account,
    queryFn: async () => {
      const response = await fetch(`/api/points/referrals?account=${account}`);
      if (!response.ok) throw new Error("The MOI program could not be loaded.");
      return await response.json() as MoiProgramState;
    },
  });
  const canParticipate = !requiresX || !!state.data?.xLinked;
  const referral = canParticipate ? state.data?.referral : undefined;
  const goals = referralGoals(referral?.rewarded ?? 0);
  const nextGoal = goals.find((goal) => goal > (referral?.rewarded ?? 0))!;
  const shareUrl = referral?.code ? `${origin}/points?ref=${referral.code}` : undefined;
  const shareOnX = shareUrl ? `https://x.com/intent/tweet?${new URLSearchParams({ url: shareUrl })}` : undefined;
  const inviteCode = code.trim().toLowerCase();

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

  return (
    <div className="points-columns points-workspace items-start">
      {(requiresX || xAvailable) && (
        <section className="points-access" aria-labelledby="moi-account">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 id="moi-account" className="h-item">MOI access</h2>
              <p className="meta mt-2">{requiresX ? "Connect your wallet and link X to earn MOI and use referrals." : "Link X to verify your account for the MOI program."}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {account ? <span className="meta">Wallet connected</span> : <button className="btn btn-light btn-sm" type="button" onClick={onConnect}>Connect wallet</button>}
              {account && (state.data?.xLinked ? <span className="flex items-center gap-1.5 text-[13px] text-success" role="status"><Icon name="check" />X linked</span> :
                <button className="btn btn-light btn-sm" type="button" onClick={connectX} disabled={linking || state.isPending || !xAvailable}>
                  {linking ? "Connecting to X…" : "Link X"}
                </button>)}
            </div>
          </div>
          {account && !xAvailable && !state.data?.xLinked && <p className="meta mt-3">X linking is temporarily unavailable.</p>}
          {(linkError || X_OUTCOMES.get(xOutcome ?? "")) && <p className="mt-3 text-[14px] text-text-muted" role="alert">{linkError || X_OUTCOMES.get(xOutcome ?? "")}</p>}
        </section>
      )}
      <Missions program={canParticipate ? state.data : undefined} />

      <section id="referrals" className="min-w-0 scroll-mt-24" aria-labelledby="moi-invites">
        <h2 id="moi-invites" className="h-section points-section-head">Referrals</h2>
        <div className="panel panel-pad">
          <h3 className="h-item">Invite a wallet</h3>
          <p className="mt-2 text-[15px] text-text-muted">Earn {MOI_PROGRAM.inviterBonus} MOI per eligible invite. Your friend earns {MOI_PROGRAM.inviteeBonus} MOI on their first eligible run.</p>
          {!requiresX && <p className="meta mt-2">After the first {MOI_PROGRAM.walletOnlyReferralLimit} rewards, both wallets must link X to earn the inviter bonus.</p>}
          {!account ? (
            <div className="mt-5">
              {invite && <p className="mb-3 text-[14px] text-amber-text">You have an invite code.</p>}
              {!requiresX && !xAvailable && <button className="btn btn-light btn-sm" type="button" onClick={onConnect}>Connect wallet</button>}
            </div>
          ) : state.isError ? (
            <div className="mt-5 flex items-center gap-3" role="alert">
              <p className="text-[14px] text-text-muted">Invites could not be loaded.</p>
              <button className="btn btn-quiet btn-sm" type="button" onClick={() => state.refetch()}>Retry</button>
            </div>
          ) : !canParticipate && state.data ? (
            <p className="meta mt-5">Link X to create or accept an invite.</p>
          ) : referral ? (
            <>
              <dl className="my-5 grid grid-cols-3 gap-3 border-y border-line py-4">
                {[["Pending", referral.pending], ["Qualified", referral.qualified], ["MOI earned", referral.earned]].map(([label, value]) => (
                  <div key={label}>
                    <dt className="meta">{label}</dt>
                    <dd className="num mt-1 text-lg">{value}</dd>
                  </div>
                ))}
              </dl>
              {shareUrl ? (
                <div className="grid gap-2">
                  <input className="input num min-w-0 text-sm" readOnly value={shareUrl} aria-label="Your invite link" onFocus={(e) => e.currentTarget.select()} />
                  <div className="flex flex-wrap gap-2">
                    <button className="btn btn-light btn-sm" type="button" onClick={copyInvite}><Icon name={copied ? "check" : "copy"} />{copied ? "Copied" : "Copy link"}</button>
                    <a className="btn btn-quiet btn-sm" href={shareOnX} target="_blank" rel="noopener noreferrer">Share on X <Icon name="open" /></a>
                  </div>
                </div>
              ) : (
                <button className="btn btn-light btn-sm" type="button" disabled={!!action} onClick={() => submit("create-code")}>
                  {action === "create-code" ? "Confirm in wallet…" : "Create invite link"}
                </button>
              )}
              <div className="mt-5 border-t border-line pt-4">
                {referral.status === "available" ? (
                  <form onSubmit={accept}>
                    <label className="mb-2 block text-[14px]" htmlFor="moi-invite-code">Have an invite code?</label>
                    <div className="flex flex-wrap items-center gap-2">
                      <input className="input num min-w-0 flex-1 text-sm" id="moi-invite-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="16-character code" maxLength={16} autoComplete="off" spellCheck={false} />
                      <button className="btn btn-quiet btn-sm" disabled={!!action || !INVITE_CODE_RE.test(inviteCode)}>{action === "accept-code" ? "Confirm in wallet…" : "Accept invite"}</button>
                    </div>
                  </form>
                ) : (
                  <p className="text-[14px] text-text-muted" role="status">
                    {referral.status === "pending" ? "Invite accepted. Earn the bonus by completing a credited, value-moving GIWA card from another creator." :
                      referral.status === "qualified" ? "Your invite qualified. The bonus is in your points history." : "Invite codes must be accepted before your first credited value-moving GIWA run."}
                  </p>
                )}
              </div>
            </>
          ) : <p className="meta mt-5" role="status">Loading your invite status…</p>}
          {error && <p className="mt-3 text-[14px] text-text-muted" role="alert">{error}</p>}
        </div>

        <div className="mt-6 border-t border-line pt-5" aria-labelledby="referral-milestones">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id="referral-milestones" className="h-item">Referral missions</h3>
            {referral && <span className="num text-[13px] text-text-muted">{referral.rewarded} rewarded</span>}
          </div>
          {referral && <>
            <progress aria-label="Progress to next referral goal" className="moi-meter mt-3" value={referral.rewarded} max={nextGoal} />
            <p className="meta mt-2">{nextGoal - referral.rewarded} more to reach {nextGoal} rewarded invites</p>
          </>}
          <ol className="row-list mt-2">
            {goals.map((target) => {
              const reached = (referral?.rewarded ?? 0) >= target;
              return (
                <li key={target} className="points-enter flex flex-wrap items-center justify-between gap-2 py-3 last:pb-0">
                  <span className="flex items-center gap-2 text-[14px]"><Icon name={reached ? "check" : "seed"} className={reached ? "text-success" : "text-text-subtle"} />{target} rewarded {target === 1 ? "invite" : "invites"}</span>
                  <span className="num text-[13px] text-amber-text">{target * MOI_PROGRAM.inviterBonus} MOI total</span>
                </li>
              );
            })}
          </ol>
        </div>
      </section>
    </div>
  );
}
