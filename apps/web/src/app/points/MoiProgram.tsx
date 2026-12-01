"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MOI_PROGRAM } from "@jebi/core";
import { useSignMessage } from "wagmi";
import { INVITE_CODE_RE, referralMessage, type MoiProgramState, type ReferralAction } from "@/lib/moi-program";
import { Icon } from "../_components/ui/Icon";

const X_OUTCOMES = new Map([
  ["cancelled", "X authorization was cancelled."],
  ["conflict", "This X account or wallet is already linked to another account."],
  ["expired", "Your X link session expired. Start again."],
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
  const shareUrl = referral?.code ? `${origin}/points?ref=${referral.code}` : undefined;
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

  const missions = [
    { title: "Run a card today", period: "Daily · 00:00 UTC", limit: MOI_PROGRAM.dailyRuns, runs: canParticipate ? state.data?.daily.runs : undefined },
    { title: `Run ${MOI_PROGRAM.weeklyRuns} cards this week`, period: "Weekly · Monday 00:00 UTC", limit: MOI_PROGRAM.weeklyRuns, runs: canParticipate ? state.data?.weekly.runs : undefined },
  ];

  return (
    <div className="mt-12 grid items-start gap-4 lg:grid-cols-2">
      {(requiresX || xAvailable) && (
        <section className="panel panel-pad lg:col-span-2" aria-labelledby="moi-account">
          <h2 id="moi-account" className="h-section">MOI access</h2>
          <p className="mt-2 text-[15px] text-text-muted">{requiresX ? "Connect your wallet and link X to earn MOI and use referrals." : "Link X to verify your account for the MOI program."}</p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {account ? <span className="meta">Wallet connected</span> : <button className="btn btn-light btn-sm" type="button" onClick={onConnect}>Connect wallet</button>}
            {account && (state.data?.xLinked ? <span className="meta" role="status">X linked</span> :
              <button className="btn btn-light btn-sm" type="button" onClick={connectX} disabled={linking || state.isPending || !xAvailable}>
                {linking ? "Connecting to X…" : "Link X"}
              </button>)}
          </div>
          {account && !xAvailable && !state.data?.xLinked && <p className="meta mt-3">X linking is temporarily unavailable.</p>}
          {(linkError || X_OUTCOMES.get(xOutcome ?? "")) && <p className="mt-3 text-[14px] text-text-muted" role="alert">{linkError || X_OUTCOMES.get(xOutcome ?? "")}</p>}
        </section>
      )}
      <section className="panel panel-pad" aria-labelledby="moi-missions">
        <h2 id="moi-missions" className="h-section">MOI missions</h2>
        <p className="mt-2 text-[15px] text-text-muted">Track verified runs that earned MOI on GIWA Sepolia.</p>
        <ul className="row-list mt-4">
          {missions.map(({ title, period, limit, runs }) => (
            <li key={title} className="flex items-center justify-between gap-4 py-4">
              <div>
                <p className="h-item">{title}</p>
                <p className="meta mt-1">{period}</p>
              </div>
              {runs !== undefined && (
                <span className="num shrink-0 text-[13px] text-amber-text" aria-label={`${Math.min(runs, limit)} of ${limit} runs`}>
                  {runs >= limit ? <Icon name="check" /> : `${runs} / ${limit}`}
                </span>
              )}
            </li>
          ))}
        </ul>
        <Link className="btn btn-quiet btn-sm mt-4" href="/explore">Browse cards</Link>
      </section>

      <section className="panel panel-pad" aria-labelledby="moi-invites">
        <h2 id="moi-invites" className="h-section">Invite a wallet</h2>
        <p className="mt-2 text-[15px] text-text-muted">An invited wallet earns {MOI_PROGRAM.inviteeBonus} MOI on its first eligible GIWA run. You earn {MOI_PROGRAM.inviterBonus} MOI for each of your first {MOI_PROGRAM.rewardedInvites} qualified wallets.</p>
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
              <div className="flex flex-wrap items-center gap-2">
                <input className="input num min-w-0 flex-1 text-sm" readOnly value={shareUrl} aria-label="Your invite link" onFocus={(e) => e.currentTarget.select()} />
                <button className="btn btn-light btn-sm" type="button" onClick={copyInvite}><Icon name={copied ? "check" : "copy"} />{copied ? "Copied" : "Copy link"}</button>
              </div>
            ) : (
              <button className="btn btn-light btn-sm" type="button" disabled={!!action} onClick={() => submit("create-code")}>
                {action === "create-code" ? "Confirm in wallet…" : "Create invite link"}
              </button>
            )}
            <p className="meta mt-3">Inviter rewards used {referral.rewarded} / {MOI_PROGRAM.rewardedInvites}</p>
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
      </section>
    </div>
  );
}
