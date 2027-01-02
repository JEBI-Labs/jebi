import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { blockRegistry, onchainInfo, toBlockInfo, type OnchainBlockInfo } from "@jebi/core";
import { router } from "@/lib/server-config";
import { registryAddress, registryRecords } from "@/lib/onchain-registry";
import { ListContract } from "./ListContract";
import { RegistryNav } from "./RegistryNav";
import { toComposerBlock, type ComposerBlock } from "../_lib/blocks";
import { CATEGORY_LABELS, chainName, explorerAddressUrl } from "../_lib/site";
import { Address } from "../_components/ui/bits";

export const metadata: Metadata = {
  title: "Block registry",
  description: "The registered contract calls that every JEBI card is composed from, by project.",
};

function targetOf(b: ComposerBlock): { address?: string; note?: string } {
  if (typeof b.target === "string") return { address: b.target };
  return { note: `Chosen by the card creator (${b.target.label})` };
}

export default async function RegistryPage() {
  await connection();
  const blocks = blockRegistry.blocks.map((b) => toComposerBlock(toBlockInfo(b), router));
  // JEBI_REGISTRY: per-block on-chain record; undefined (flag unset or chain unreadable) → as before.
  // Hash the seed definitions themselves (the composer view adds derived fields).
  const records = await registryRecords();
  const onchain = new Map<string, OnchainBlockInfo>(records ? blockRegistry.blocks.map((b) => [b.id, onchainInfo(b, records.get(b.id))]) : []);
  const registryUrl = registryAddress ? `${explorerAddressUrl(registryAddress)}?tab=read_contract` : undefined;
  const groups = new Map<string, ComposerBlock[]>();
  for (const b of blocks) groups.set(b.project.id, [...(groups.get(b.project.id) ?? []), b]);

  return (
    <div className="container-page page">
      <header>
        <nav aria-label="Breadcrumb" className="meta mb-6">
          <span><Link href="/guide" className="hover:text-text">Docs</Link></span>
          <span aria-current="page" className="text-text-muted">Block registry</span>
        </nav>
        <h1 className="h-page">Block registry</h1>
        <p className="lede mt-3">
          Every card is built from these registered contract calls. <span className="num">{blocks.length}</span> blocks
          from <span className="num">{groups.size}</span> projects.
        </p>
        <RegistryNav current="blocks" />
      </header>

      <section aria-labelledby="listing" className="mt-10">
        <h2 id="listing" className="h-item">How contracts get listed</h2>
        <ol className="stagger mt-4 grid gap-3 sm:grid-cols-3">
          <li className="panel p-5">
            <span className="flex items-center gap-2 text-[13px] text-text-muted"><span className="seed-dot" aria-hidden="true" />Now</span>
            <span className="mt-3 block text-[15px]">A curated partner list, reviewed by the JEBI team.</span>
          </li>
          {registryAddress ? (
            <li className="panel p-5">
              <span className="flex items-center gap-2 text-[13px] text-text-muted"><span className="seed-dot" aria-hidden="true" />Now</span>
              <span className="mt-3 block text-[15px]">Contract owners propose their own functions on chain. <a className="link" href="#list-yours">List your contract</a></span>
            </li>
          ) : (
            <li className="not-yet p-[19px]">
              <span className="text-[13px] text-text-subtle">Not yet</span>
              <span className="mt-3 block text-[15px] text-text-muted">Contract owners register their own functions.</span>
            </li>
          )}
          <li className="not-yet p-[19px]">
            <span className="text-[13px] text-text-subtle">Not yet</span>
            <span className="mt-3 block text-[15px] text-text-muted">Automated screening of submitted contracts before review.</span>
          </li>
        </ol>
      </section>

      <nav aria-label="Projects" className="mt-10 flex flex-wrap gap-x-5 text-[13px] leading-7 text-text-subtle">
        {[...groups.entries()].map(([id, list]) => (
          <a key={id} className="whitespace-nowrap hover:text-text" href={`#p-${id}`}>{list[0].project.name}</a>
        ))}
      </nav>

      <div className="mt-6 flex flex-col gap-14">
        {[...groups.entries()].map(([id, list], g) => {
          const project = list[0].project;
          return (
            <section key={id} aria-labelledby={`p-${id}`}>
              <div className="reveal flex flex-wrap items-baseline gap-x-4 gap-y-1 pb-4" style={{ boxShadow: "inset 0 -1px 0 var(--line-strong)" }}>
                <h2 id={`p-${id}`} className="h-section" style={{ fontSize: 24 }}>{project.name}</h2>
                <p className="meta">
                  {project.verified ? <span className="ok">Verified project</span> : <span className="warn">Unverified project</span>}
                  <span><span className="num">{list.length}</span> {list.length === 1 ? "block" : "blocks"}</span>
                  {project.url && (
                    <span><a className="link" href={project.url} target="_blank" rel="noopener noreferrer">{project.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a></span>
                  )}
                </p>
              </div>
              {/* The first project is on screen at once; the others arrive as they are scrolled to. */}
              <ul className={`row-list reveal${g === 0 ? " stagger" : ""}`} data-stagger="">
                {list.map((b) => {
                  const t = targetOf(b);
                  return (
                    <li key={b.id} className="grid gap-x-8 gap-y-2 py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,280px)]">
                      <div className="min-w-0">
                        <p className="h-item"><Link href={`/registry/${b.id}`} className="hover:underline decoration-[var(--line-strong)] underline-offset-4">{b.name}</Link></p>
                        <p className="mt-1 text-[14px] leading-5 text-text-muted">{b.description}</p>
                        <p className="meta mt-2">
                          <span>{CATEGORY_LABELS[b.category] ?? b.category}</span>
                          <span>{chainName(b.chainId)}</span>
                          {b.routed && <span>Commission routed</span>}
                          {b.referral && <span>Creator is the referrer</span>}
                          {b.gated && <span>Needs Dojang</span>}
                          {onchain.get(b.id) && <OnchainMark info={onchain.get(b.id)!} href={registryUrl!} />}
                          <span><Link className="hover:text-text" href={`/registry/${b.id}`}>Performance</Link></span>
                        </p>
                      </div>
                      <dl className="grid content-start gap-1 text-[13px] md:justify-items-end md:text-right">
                        <div className="flex gap-2 md:flex-col md:gap-0">
                          <dt className="text-text-subtle">Contract</dt>
                          <dd className="min-w-0">
                            {t.address ? (
                              <Address value={t.address} href={explorerAddressUrl(t.address, b.chainId)} align="end" />
                            ) : (
                              <span className="text-text-muted">{t.note}</span>
                            )}
                          </dd>
                        </div>
                        <div className="mt-1 flex gap-2 md:flex-col md:gap-0">
                          <dt className="text-text-subtle">Block id</dt>
                          <dd className="num break-all text-text-muted">{b.id}</dd>
                        </div>
                      </dl>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      <div className="mt-14">
        <Link href="/compose" className="btn btn-light">Compose a card from these blocks</Link>
      </div>

      {registryAddress && <ListContract registry={registryAddress} seedSlugs={blocks.map((b) => b.id)} />}
    </div>
  );
}

/** The block's JebiRegistry record, in words, linking to the registry on the explorer. */
function OnchainMark({ info, href }: { info: OnchainBlockInfo; href: string }) {
  const text = !info.registered ? "Not on chain"
    : info.status !== "verified" ? `On chain: ${info.status}`
      : info.specHashMatches ? "Verified on chain" : "On chain, definition differs";
  const good = info.registered && info.status === "verified" && info.specHashMatches;
  return (
    <span className={good ? "ok" : "warn"} data-testid="onchain-mark">
      <a className="hover:text-text" href={href} target="_blank" rel="noopener noreferrer">{text}</a>
    </span>
  );
}
