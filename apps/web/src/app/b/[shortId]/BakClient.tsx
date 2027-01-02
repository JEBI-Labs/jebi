"use client";

import { PartnerBadge } from "../../_components/PartnerBadge";
import Link from "next/link";
import { useEffect, useRef } from "react";
import type { CallGetResponse } from "@jebi/core";
import { RunnableCard } from "../../_components/RunnableCard";
import { ShareActions } from "../../_components/ShareActions";
import { Address } from "../../_components/ui/bits";
import { Icon, Seal } from "../../_components/ui/Icon";
import { MoiBadgeTag } from "../../points/MoiBadges";
import { COMMUNITY_PICK_USERS } from "../../points/reward-types";
import type { PasskeyOfferInfo } from "../../_lib/passkey/offer";
import { PasskeyOffer } from "./PasskeyOffer";
import { ProofGate } from "./ProofGate";
import { chainName, explorerAddressUrl, shortAddress } from "../../_lib/site";

/**
 * The card page: the card alone, as the hero (it runs here exactly as everywhere else), one line
 * of trust facts on the row that opens the details, and quiet ways to share it or find more.
 */
export function BakClient({
  meta, shortId, executions, createdAt, picture, cardUsers, passkey,
}: {
  meta: CallGetResponse;
  shortId: string;
  executions: number;
  createdAt: string;
  /** The card's photograph, resolved on the server (a taken-down upload already replaced). */
  picture: string;
  cardUsers: number;
  /** Set while passkey accounts are switched on (JEBI_PASSKEY). */
  passkey?: PasskeyOfferInfo;
}) {
  return (
    <>
      <div className="cp-backdrop" aria-hidden="true" style={{ backgroundImage: `url(${JSON.stringify(picture)})` }} />
      <div className="cp-stage">
        <h1 className="sr-only">{meta.title}</h1>
        <div className="cp-card">
          <RunnableCard meta={meta} detail openLink={false} doneNudge={<DoneNudge />} />
        </div>
        <div className="cp-under">
          <ProofGate meta={meta} />
          {passkey && <PasskeyOffer offer={passkey} meta={meta} shortId={shortId} />}
          {cardUsers >= COMMUNITY_PICK_USERS && <MoiBadgeTag badge="communityPick" className="self-center" />}
          <details className="cp-details">
            <summary>
              <span className="min-w-0">
                <span className="cp-details-title">Details</span>
                <TrustFacts meta={meta} executions={executions} />
              </span>
              <Icon name="chevron-down" className="cp-chev" />
            </summary>
            <CardPageDetails meta={meta} executions={executions} createdAt={createdAt} shortId={shortId} cardUsers={cardUsers} />
          </details>
          <div className="cp-share">
            <ShareActions shortId={shortId} title={meta.title} />
          </div>
        </div>
      </div>
      <nav className="cp-foot" aria-label="JEBI">
        <Link href="/explore" className="cp-foot-link">More cards on JEBI</Link>
        <Link href="/compose" className="cp-foot-link">Make your own</Link>
      </nav>
    </>
  );
}

/** After the whole card ran: the moment to introduce the rest of JEBI. */
function DoneNudge() {
  const ref = useRef<HTMLDivElement>(null);
  // On a phone it appears below the fold: bring it into view, gently unless motion is reduced.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, []);
  return (
    <div ref={ref} className="callout callout-success items-center" data-testid="done-nudge">
      <Icon name="check" />
      <span className="flex-1"><strong>Done.</strong> There are more cards like this one on JEBI.</span>
      <Link href="/explore" className="btn btn-quiet btn-sm">See more cards</Link>
    </div>
  );
}

function creatorStatus(meta: CallGetResponse): { tone: "ok" | "warn" | "plain"; label: string } {
  if (!meta.creator.signed) return { tone: "warn", label: "Unsigned card" };
  if (meta.creator.dojang.verified) return { tone: "ok", label: "Dojang verified" };
  // A JEBI Partner is vetted by JEBI; the Partner badge already says so, so no warning here.
  return meta.creator.partner ? { tone: "plain", label: "" } : { tone: "warn", label: "Creator not verified" };
}

function blocksLine(meta: CallGetResponse): { tone: "ok" | "warn"; label: string } | null {
  const stages = meta.stages ?? [];
  if (!stages.length) return null;
  if (!stages.every((s) => s.projectVerified)) return { tone: "warn", label: "Includes a contract outside the registry" };
  return { tone: "ok", label: stages.length > 1 ? `All ${stages.length} blocks in the registry` : "Block in the registry" };
}

/** One compact line on the Details row: who made it, whether its blocks are vetted, how often it ran. */
function TrustFacts({ meta, executions }: { meta: CallGetResponse; executions: number }) {
  const creator = creatorStatus(meta);
  const blocks = blocksLine(meta);
  return (
    <span className="cp-facts" data-testid="trust-facts">
      {meta.creator.partner && <PartnerBadge />}
      <span className={creator.tone === "warn" ? "cp-warn" : undefined}>
        {creator.tone === "ok" ? <Seal size={14} /> : creator.tone === "warn" ? <Icon name="warn" size={14} /> : null}
        {creator.label}
        <span className="num cp-addr">{shortAddress(meta.creator.address)}</span>
      </span>
      {blocks && (
        <span className={blocks.tone === "warn" ? "cp-warn" : undefined}>
          <Icon name={blocks.tone === "ok" ? "check" : "warn"} size={14} className={blocks.tone === "ok" ? "text-success" : undefined} />
          {blocks.label}
        </span>
      )}
      <span><span className="num">{executions.toLocaleString("en-US")}</span> {executions === 1 ? "run" : "runs"}</span>
    </span>
  );
}

/** The full trust and details: creator, every step with its project and chain, fees, dates, links. */
function CardPageDetails({ meta, executions, createdAt, shortId, cardUsers }: { meta: CallGetResponse; executions: number; createdAt: string; shortId: string; cardUsers: number }) {
  const creator = creatorStatus(meta);
  const blocks = blocksLine(meta);
  const stages = meta.stages ?? [];
  const rows: [string, React.ReactNode][] = [
    ["Creator", (
      <span key="cr" className="inline-flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        {meta.creator.partner && <PartnerBadge />}
        {creator.tone !== "plain" && (
          <span className={`inline-flex items-center gap-2 ${creator.tone === "warn" ? "text-warning" : "text-text-muted"}`}>
            {creator.tone === "ok" ? <Seal /> : <Icon name="warn" />} {creator.label}
          </span>
        )}
        <Address value={meta.creator.address} href={explorerAddressUrl(meta.creator.address)} align="end" />
      </span>
    )],
  ];
  if (!meta.creator.signed) rows.push(["Signature", <span key="s" className="text-text-muted">Published before cards were signed, so it carries no creator trust mark</span>]);
  if (blocks) rows.push(["Blocks", <span key="b" className={`inline-flex items-center gap-2 ${blocks.tone === "warn" ? "text-warning" : ""}`}><Icon name={blocks.tone === "ok" ? "check" : "warn"} className={blocks.tone === "ok" ? "text-success" : undefined} /> {blocks.label}</span>]);
  rows.push(["Runs", <span key="r" className="num">{executions.toLocaleString("en-US")}</span>]);
  rows.push(["Community Pick", <span key="pick"><span className="num">{cardUsers.toLocaleString("en-US")}</span> distinct runners · {COMMUNITY_PICK_USERS} to earn the badge</span>]);
  if (meta.commission) rows.push(["Commission", <span key="c"><span className="num">{meta.commission.bps / 100}%</span> {meta.commission.inclusive === false ? "on top of the" : "included in the"} {meta.commission.symbol ? `${meta.commission.symbol} spent` : "ETH sent"}, 70% of it to the creator</span>]);
  else if (meta.commissionOnSome) rows.push(["Commission", <span key="c"><span className="num">{meta.commissionOnSome.bps / 100}%</span> on some tokens only, {meta.commissionOnSome.inclusive === false ? "on top of the" : "included in the"} {meta.commissionOnSome.symbol ?? "token"} spent, 70% of it to the creator</span>]);
  rows.push(["Published", new Date(createdAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" })]);
  rows.push(["Card", <span key="id" className="num text-text-muted">{shortId}</span>]);

  return (
    <div className="cp-details-body">
      <dl className="row-list">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-start justify-between gap-6 py-3">
            <dt className="flex-none text-text-subtle">{k}</dt>
            <dd className="min-w-0 text-right">{v}</dd>
          </div>
        ))}
      </dl>
      {stages.length > 0 && (
        <div className="mt-6">
          <h2 className="label mb-2">{stages.length > 1 ? `Chain call, ${stages.length} blocks` : "Call"}</h2>
          <ol className="row-list">
            {stages.map((s) => (
              <li key={s.index} className="flex items-start gap-4 py-3">
                <span className="step-num mt-1">{String(s.index + 1).padStart(2, "0")}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-text">{s.label}</span>
                  <span className="meta block">
                    <span>{s.blockName}</span><span>{s.projectName}</span><span>{chainName(s.chainId)}</span>
                    {!s.projectVerified && <span className="warn">Not in registry</span>}
                  </span>
                </span>
                {s.target && <Address value={s.target} href={explorerAddressUrl(s.target, s.chainId)} align="end" />}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
