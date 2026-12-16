"use client";

import { PartnerBadge } from "./PartnerBadge";
import type { CallGetResponse, StageSummary } from "@jebi/core";
import { chainName, explorerAddressUrl } from "../_lib/site";
import { ShareActions } from "./ShareActions";
import { Address } from "./ui/bits";
import { Icon, Seal } from "./ui/Icon";

/** Creator + Dojang, trust summary, run count, stage list and share buttons for one card. */
export function CardDetails({
  shortId, meta, stages: stagesProp, executions, compact = false, createdAt,
}: {
  shortId: string;
  meta?: CallGetResponse;
  stages?: StageSummary[];
  executions?: number;
  compact?: boolean;
  createdAt?: string;
}) {
  const stages = meta?.stages ?? stagesProp ?? [];
  const dojang = meta?.creator.dojang;
  const creator = meta?.creator.address;
  const allVerified = stages.length > 0 && stages.every((s) => s.projectVerified);
  const rows: [string, React.ReactNode][] = [
    ["Creator", creator ? (
      <span className="inline-flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        {meta?.creator.partner && <PartnerBadge />}
        {dojang && (dojang.verified ? (
          <span className="inline-flex items-center gap-2 text-text-muted"><Seal /> Dojang verified</span>
        ) : meta?.creator.partner ? null : (
          <span className="inline-flex items-center gap-2 text-warning"><Icon name="warn" /> Unverified</span>
        ))}
        <Address value={creator} href={explorerAddressUrl(creator)} align="end" />
      </span>
    ) : <span className="skeleton inline-block h-4 w-28 align-middle" />],
    ["Blocks", stages.length === 0 ? "—" : allVerified ? (
      <span className="inline-flex items-center gap-2"><Icon name="check" className="text-success" /> {stages.length > 1 ? `All ${stages.length} in the registry` : "In the registry"}</span>
    ) : (
      <span className="inline-flex items-center gap-2 text-warning"><Icon name="warn" /> Includes a contract outside the registry</span>
    )],
  ];
  if (executions !== undefined) rows.push(["Runs", <span key="r" className="num">{executions.toLocaleString("en-US")}</span>]);
  if (meta?.commission) rows.push(["Commission", <span key="c"><span className="num">{meta.commission.bps / 100}%</span> {meta.commission.inclusive === false ? "on top of the" : "included in the"} {meta.commission.symbol ? `${meta.commission.symbol} spent` : "ETH sent"}, 70% of it to the creator</span>]);
  else if (meta?.commissionOnSome) rows.push(["Commission", <span key="c"><span className="num">{meta.commissionOnSome.bps / 100}%</span> on some tokens only, {meta.commissionOnSome.inclusive === false ? "on top of the" : "included in the"} {meta.commissionOnSome.symbol ?? "token"} spent, 70% of it to the creator</span>]);
  if (createdAt) rows.push(["Published", new Date(createdAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })]);

  return (
    <div className="flex flex-col gap-6 text-[14px]">
      <dl className="row-list">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-start justify-between gap-6 py-3">
            <dt className="flex-none text-text-subtle">{k}</dt>
            <dd className="min-w-0 text-right">{v}</dd>
          </div>
        ))}
      </dl>

      {!compact && stages.length > 1 && (
        <div>
          <h3 className="label mb-2">Chain call, {stages.length} blocks</h3>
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
              </li>
            ))}
          </ol>
        </div>
      )}

      <ShareActions shortId={shortId} title={meta?.title ?? ""} />
    </div>
  );
}
