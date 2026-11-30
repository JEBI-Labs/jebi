import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { blockRegistry, onchainInfo } from "@jebi/core";
import { blockFacts } from "@/lib/stats-api";
import { registryAddress, registryRecords } from "@/lib/onchain-registry";
import { CATEGORY_LABELS, chainName, explorerAddressUrl } from "../../_lib/site";
import { Address } from "../../_components/ui/bits";
import { BlockLive } from "./BlockLive";

type PageParams = { params: Promise<{ id: string }> };

/** Only registry blocks have a page; any other id is a plain 404. */
export const dynamicParams = false;
export function generateStaticParams() {
  return blockRegistry.blocks.map((b) => ({ id: b.id }));
}

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const { id } = await params;
  const b = blockRegistry.get(id);
  if (!b) return { title: "Block not found" };
  return { title: `${b.name} · Block performance`, description: `Live runs, wallets and amounts for the ${b.project.name} block “${b.name}” on JEBI.` };
}

export default async function BlockPage({ params }: PageParams) {
  const { id } = await params;
  const def = blockRegistry.get(id);
  if (!def) notFound();
  // The registry status is read live (cached 60 s), so this page is rendered per request.
  await connection();
  const records = await registryRecords();
  const f = blockFacts(def, records ? onchainInfo(def, records.get(id)) : undefined);
  const onchainText = !f.onchain ? null
    : f.onchain.status === "unverifiable" ? "Could not be read right now"
      : !f.onchain.registered ? "Not on chain"
        : f.onchain.status !== "verified" ? `On chain: ${f.onchain.status}`
          : f.onchain.specHashMatches ? "Verified on chain" : "On chain, definition differs";
  const onchainGood = f.onchain?.registered && f.onchain.status === "verified" && f.onchain.specHashMatches;

  return (
    <div className="container-page page">
      <header>
        <nav aria-label="Breadcrumb" className="meta mb-6">
          <span><Link href="/registry" className="hover:text-text">Block registry</Link></span>
          <span><Link href="/registry/performance" className="hover:text-text">Performance</Link></span>
          <span aria-current="page" className="text-text-muted">{f.name}</span>
        </nav>
        <h1 className="h-page">{f.name}</h1>
        <p className="meta mt-3">
          <span>{f.project.name}</span>
          <span>{CATEGORY_LABELS[f.category] ?? f.category}</span>
          <span>{chainName(f.chainId)}</span>
          {f.commission ? <span>1% commission</span> : <span>No commission</span>}
        </p>
        <p className="lede mt-3">{def.description}</p>
      </header>

      <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-16">
        <BlockLive id={id} name={f.name} measured={f.commission ? "router" : "ledger"} />

        <aside aria-labelledby="facts" className="lg:pt-1">
          <h2 id="facts" className="h-item">About this block</h2>
          <dl className="fact-list mt-3">
            <div><dt>Project</dt><dd>{f.project.url ? <a className="link" href={f.project.url} target="_blank" rel="noopener noreferrer">{f.project.name}</a> : f.project.name}{f.project.verified ? "" : " (unverified)"}</dd></div>
            <div>
              <dt>Contract</dt>
              <dd>
                {f.target ? <Address value={f.target} href={explorerAddressUrl(f.target, f.chainId)} />
                  : f.targetOptions?.length ? (
                    <span className="flex flex-col gap-1">
                      <span>Picked by the card creator from:</span>
                      {f.targetOptions.map((o) => <span key={o.value} className="flex flex-wrap items-center gap-2">{o.label} <Address value={o.value} href={explorerAddressUrl(o.value, f.chainId)} /></span>)}
                    </span>
                  ) : "Picked by the card creator"}
              </dd>
            </div>
            <div><dt>Function</dt><dd className="num text-[13px]">{f.function ?? "Plain ETH transfer"}{f.selector && <span className="block text-text-subtle">{f.selector}</span>}</dd></div>
            <div><dt>Commission</dt><dd>{f.commission ? "Yes, 1% included in the amount, through JebiRouter, 70% of it to the card creator" : "No, called directly"}</dd></div>
            <div><dt>Needs Dojang</dt><dd>{f.needsDojang ? "Yes, the contract checks it" : "No"}</dd></div>
            {onchainText && (
              <div>
                <dt>Registry</dt>
                <dd>
                  <span className={onchainGood ? "text-success" : "text-warning"}>{onchainText}</span>
                  {registryAddress && <> · <a className="link" href={`${explorerAddressUrl(registryAddress)}?tab=read_contract`} target="_blank" rel="noopener noreferrer">JebiRegistry</a></>}
                </dd>
              </div>
            )}
            <div><dt>Block id</dt><dd className="num text-[13px]">{f.id}</dd></div>
          </dl>
          <Link href={`/compose?blocks=${encodeURIComponent(f.id)}`} className="btn btn-light btn-sm mt-6">Compose a card with this block</Link>
        </aside>
      </div>
    </div>
  );
}
