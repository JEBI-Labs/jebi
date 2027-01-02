"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isAddress } from "viem";
import { useAccount, useConfig, useSwitchChain, useWriteContract } from "wagmi";
import { readContract, waitForTransactionReceipt } from "wagmi/actions";
import {
  BLOCK_CATEGORIES, CHAIN_ID, JEBI_REGISTRY_ABI, readAllRegistryBlocks, REGISTRY_STATUSES,
  type RegistryReadClient, type RegistryRecord,
} from "@jebi/core";
import { buildListing, suggestSlug, writableSignatures } from "../_lib/listing";
import { CATEGORY_LABELS, explorerAddressUrl, explorerTxUrlFor, shortAddress } from "../_lib/site";
import { useWalletUI } from "../_components/wallet";
import { Select } from "../_components/ui/Select";
import { Icon } from "../_components/ui/Icon";
import { Address, RowsSkeleton } from "../_components/ui/bits";
import { RetryButton } from "../_components/stats/LiveStatus";
import { useToast } from "../_components/ui/Toast";
import { useMounted } from "../_lib/hooks";
import { isUserRejection, shortMessage } from "../_lib/errors";

const EXPLORER_API = "https://sepolia-explorer.giwa.io/api/v2/smart-contracts";

const RESULT_ICON = { success: "check", danger: "alert", warn: "warn", note: "info" } as const;

type Abi = { state: "idle" | "loading" | "none" } | { state: "ok"; signatures: string[] };

/**
 * "List your contract": a contract owner proposes one of their functions as a JEBI block, from
 * their own wallet. JebiRegistry accepts it only from the target's owner() (or AccessControl
 * admin), as Proposed; JEBI verifies it before it can be used in cards.
 */
export function ListContract({ registry, seedSlugs }: { registry: `0x${string}`; seedSlugs: string[] }) {
  const mounted = useMounted();
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const { connectWallet } = useWalletUI();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();

  const [target, setTarget] = useState("");
  const [abi, setAbi] = useState<Abi>({ state: "idle" });
  const [signature, setSignature] = useState("");
  const [projectName, setProjectName] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("other");
  const [slugEdit, setSlugEdit] = useState<string | null>(null);
  const [uri, setUri] = useState("");
  const [controls, setControls] = useState<boolean | null>(null);
  const toast = useToast();
  /** What the button is waiting for. The ref refuses a second press before the button is redrawn. */
  const [waiting, setWaiting] = useState<"wallet" | "chain" | null>(null);
  const inFlight = useRef(false);
  const [result, setResult] = useState<{ tone: "success" | "danger" | "warn" | "note"; text: string; hash?: string } | null>(null);
  const [proposals, setProposals] = useState<RegistryRecord[] | null>(null);
  const [list, setList] = useState<"busy" | "ready" | "failed">("busy");
  const [retrying, setRetrying] = useState(false);

  const targetOk = isAddress(target.trim());
  const slug = slugEdit ?? suggestSlug(projectName, signature);

  // The verified ABI, when the explorer has one; otherwise the owner pastes a signature.
  useEffect(() => {
    if (!targetOk) return setAbi({ state: "idle" });
    let live = true;
    setAbi({ state: "loading" });
    fetch(`${EXPLORER_API}/${target.trim()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!live) return;
        const signatures = writableSignatures(d?.abi);
        setAbi(signatures.length ? { state: "ok", signatures } : { state: "none" });
        if (signatures.length) setSignature((s) => (signatures.includes(s) ? s : signatures[0]));
      })
      .catch(() => live && setAbi({ state: "none" }));
    return () => {
      live = false;
    };
  }, [target, targetOk]);

  // Whether the connected wallet controls the target (the registry's own check).
  useEffect(() => {
    if (!targetOk || !address) return setControls(null);
    let live = true;
    readContract(config, { address: registry, abi: JEBI_REGISTRY_ABI, functionName: "controls", args: [target.trim() as `0x${string}`, address], chainId: CHAIN_ID })
      .then((v) => live && setControls(Boolean(v)))
      .catch(() => live && setControls(null));
    return () => {
      live = false;
    };
  }, [address, config, registry, target, targetOk]);

  const loadProposals = useCallback(async () => {
    try {
      const client: RegistryReadClient = {
        readContract: (args) => readContract(config, { ...args, chainId: CHAIN_ID } as Parameters<typeof readContract>[1]),
      };
      const all = await readAllRegistryBlocks(client, registry);
      setProposals(all.filter((r) => REGISTRY_STATUSES[r.status] === "proposed" || (!seedSlugs.includes(r.slug) && REGISTRY_STATUSES[r.status] !== "none")));
      setList("ready");
    } catch {
      setList("failed");
    }
  }, [config, registry, seedSlugs]);
  useEffect(() => {
    void loadProposals();
  }, [loadProposals]);

  const listing = useMemo(
    () => (targetOk && signature ? buildListing({ slug, projectName, name, description, category, target, signature }) : null),
    [category, description, name, projectName, signature, slug, target, targetOk],
  );
  const missing = !projectName.trim() ? "Add the project name" : !name.trim() ? "Add a name for the block" : !description.trim() ? "Add a one-line description" : null;
  // Why the button is off, or what pressing it does.
  const next = !target.trim() ? "Start with the contract address."
    : !targetOk ? "Enter a valid contract address."
      : !signature ? "Choose or paste the function."
        : missing ? `${missing}.`
          : "Sent from your wallet: one transaction, gas only.";
  const taken = seedSlugs.includes(slug) || proposals?.some((p) => p.slug === slug);

  async function propose() {
    if (!listing?.ok || missing || taken || inFlight.current) return;
    setResult(null);
    inFlight.current = true;
    setWaiting("wallet");
    let sent: `0x${string}` | undefined;
    try {
      if (!isConnected || !address) {
        await connectWallet();
        return;
      }
      if (chainId !== CHAIN_ID) await switchChainAsync({ chainId: CHAIN_ID });
      const hash = await writeContractAsync({
        address: registry, abi: JEBI_REGISTRY_ABI, functionName: "propose", chainId: CHAIN_ID,
        args: [listing.block.id, listing.block.target as `0x${string}`, listing.selector, BigInt(CHAIN_ID), listing.specHash, uri.trim()],
      });
      sent = hash;
      setWaiting("chain");
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: CHAIN_ID });
      const ok = receipt.status === "success";
      setResult(ok
        ? { tone: "success", text: "Proposed. It is listed below until JEBI reviews it.", hash }
        : { tone: "danger", text: "The proposal reverted on chain.", hash });
      if (ok) toast({ title: "Block proposed", body: "JEBI reviews it before it can be used in cards.", tone: "success" });
      await loadProposals();
    } catch (err) {
      if (sent) setResult({ tone: "warn", text: "Sent, but its result could not be read yet. Check the transaction before you propose again.", hash: sent });
      else if (isUserRejection(err)) setResult({ tone: "note", text: "Cancelled in your wallet. Nothing was sent." });
      else {
        const msg = shortMessage(err);
        setResult({ tone: "danger", text: /NotTargetOwner/.test(msg) ? "This wallet is not the contract's owner() or admin, so the registry refused the proposal." : msg });
      }
    } finally {
      inFlight.current = false;
      setWaiting(null);
    }
  }

  const categoryOptions = BLOCK_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] ?? c }));

  return (
    <section aria-labelledby="list-yours" className="mt-14">
      <h2 id="list-yours" className="h-section" style={{ fontSize: 24 }}>List your contract</h2>
      <p className="mt-2 max-w-[640px] text-[15px] leading-6 text-text-muted">
        If you own a contract on GIWA Sepolia, propose one of its functions as a block. The registry accepts the proposal only
        from the contract&apos;s <span className="num">owner()</span> or admin. It stays out of cards until JEBI verifies it.
      </p>

      <div className="panel mt-6 grid grid-cols-1 gap-5 p-5 sm:p-6 md:grid-cols-2">
        <Field id="lc-target" label="Contract address" ok={controls === true} warn={controls === false} hint={controls === true ? "Your wallet controls this contract." : controls === false ? "The connected wallet is not this contract's owner() or admin." : "A contract on GIWA Sepolia."} error={target && !targetOk ? "Enter a 0x address" : undefined}>
          <input id="lc-target" aria-describedby="lc-target-msg" className="input" placeholder="0x…" value={target} onChange={(e) => setTarget(e.target.value)} aria-invalid={!!target && !targetOk} spellCheck={false} />
        </Field>
        <Field id="lc-fn" label="Function" busy={abi.state === "loading"} hint={abi.state === "ok" ? "From the verified source on the explorer." : abi.state === "loading" ? "Looking for a verified ABI…" : abi.state === "none" ? "No verified ABI found. Paste the signature." : undefined}>
          {abi.state === "ok" ? (
            <Select id="lc-fn" describedBy="lc-fn-msg" value={signature} onChange={setSignature} options={abi.signatures.map((s) => ({ value: s, label: s.replace(/^function /, "") }))} />
          ) : (
            <input id="lc-fn" aria-describedby="lc-fn-msg" className="input" placeholder="function stake(uint256 amount)" value={signature} onChange={(e) => setSignature(e.target.value)} spellCheck={false} />
          )}
        </Field>
        <Field id="lc-project" label="Project name">
          <input id="lc-project" aria-describedby="lc-project-msg" className="input" value={projectName} onChange={(e) => setProjectName(e.target.value)} />
        </Field>
        <Field id="lc-category" label="Category">
          <Select id="lc-category" value={category} onChange={setCategory} options={categoryOptions} />
        </Field>
        <Field id="lc-name" label="Block name">
          <input id="lc-name" aria-describedby="lc-name-msg" className="input" placeholder="Stake tokens" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field id="lc-slug" label="Block id" hint="Permanent. Lowercase words joined by dots or dashes." error={taken ? "That block id is taken" : undefined}>
          <input id="lc-slug" aria-describedby="lc-slug-msg" className="input num" value={slug} onChange={(e) => setSlugEdit(e.target.value)} aria-invalid={!!taken} spellCheck={false} />
        </Field>
        <div className="md:col-span-2">
          <Field id="lc-desc" label="Description">
            <textarea id="lc-desc" aria-describedby="lc-desc-msg" className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field id="lc-uri" label="Where the definition lives" optional hint="A public URL (repo, gist, IPFS) with the JSON below, so anyone can check it against the hash.">
            <input id="lc-uri" aria-describedby="lc-uri-msg" className="input" maxLength={256} placeholder="https://…" value={uri} onChange={(e) => setUri(e.target.value)} />
          </Field>
        </div>

        {listing && (
          <div className="md:col-span-2">
            {listing.ok ? (
              <>
                <p className="field-label">Block definition</p>
                <pre className="num max-h-56 overflow-auto rounded-[10px] p-3 text-[12px] leading-5 text-text-muted" style={{ background: "var(--surface-2, rgba(245,242,234,0.06))" }}>{JSON.stringify(listing.block, null, 2)}</pre>
                <p className="meta mt-2">
                  <span>Spec hash <span className="num break-all">{listing.specHash}</span></span>
                  <span>Selector <span className="num">{listing.selector}</span></span>
                </p>
              </>
            ) : (
              <p className="field-msg flex items-start gap-1.5" data-error="true" role="alert"><Icon name="alert" size={14} className="mt-0.5 flex-none" /><span>{listing.error}</span></p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 md:col-span-2">
          <button type="button" className="btn btn-light max-[480px]:w-full" aria-busy={!!waiting || undefined} disabled={!mounted || !!waiting || !listing?.ok || !!missing || !!taken || controls === false} onClick={propose}>
            {waiting && <span className="spinner" aria-hidden="true" />}
            {waiting === "chain" ? "Confirming on chain…" : waiting ? "Check your wallet…" : !mounted || isConnected ? "Propose this block" : "Connect wallet to propose"}
          </button>
          <span className="text-[14px] text-text-muted">{next}</span>
        </div>
        {result && (
          <p className={`callout md:col-span-2 ${result.tone === "note" ? "" : `callout-${result.tone}`}${result.tone === "success" ? " fx-tick" : ""}`} role={result.tone === "danger" ? "alert" : "status"} data-testid="propose-result">
            <Icon name={RESULT_ICON[result.tone]} />
            <span>
              {result.text}{" "}
              {result.hash && <a className="link" href={explorerTxUrlFor(result.hash)} target="_blank" rel="noopener noreferrer">View transaction</a>}
            </span>
          </p>
        )}
      </div>

      <h3 className="h-item mt-10">Proposed, awaiting review</h3>
      {list === "failed" && (
        <div className="callout callout-warn mt-3 items-center" role="status">
          <Icon name="warn" />
          <span className="flex-1">The proposals could not be read from the chain.</span>
          <RetryButton busy={retrying} onClick={async () => { setRetrying(true); await loadProposals(); setRetrying(false); }} />
        </div>
      )}
      {proposals === null ? (
        list === "busy" && <div className="mt-2"><RowsSkeleton rows={2} rowClass="py-4" label="Reading the registry" /></div>
      ) : proposals.length === 0 ? (
        <p className="mt-2 text-[14px] text-text-muted">No proposals right now.</p>
      ) : (
        <ul className="row-list stagger mt-2">
          {proposals.map((p) => (
            <li key={p.slug} className="grid gap-x-8 gap-y-1 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,280px)]" data-testid="proposal">
              <div className="min-w-0">
                <p className="num break-all text-[15px]">{p.slug}</p>
                <p className="meta mt-1">
                  <span className={REGISTRY_STATUSES[p.status] === "verified" ? "ok" : REGISTRY_STATUSES[p.status] === "revoked" ? "warn" : undefined}>
                    {REGISTRY_STATUSES[p.status] === "proposed" ? "Awaiting review" : REGISTRY_STATUSES[p.status] === "verified" ? "Verified on chain, not yet in cards" : "Rejected"}
                  </span>
                  <span>Selector <span className="num">{p.selector}</span></span>
                  <span>By <span className="num">{shortAddress(p.registrant)}</span></span>
                </p>
              </div>
              <div className="text-[13px] md:text-right">
                <Address value={p.target} href={explorerAddressUrl(p.target)} align="end" />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Field({ id, label, optional, error, hint, ok, warn, busy, children }: { id: string; label: string; optional?: boolean; error?: string; hint?: string; ok?: boolean; warn?: boolean; busy?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="field-label">
        {label} {optional && <span className="text-text-subtle">(optional)</span>}
      </label>
      {children}
      <p id={`${id}-msg`} className="field-msg flex items-start gap-1.5" data-error={!!error} role={error ? "alert" : undefined}>
        {error ? <Icon name="alert" size={14} className="mt-0.5 flex-none" />
          : busy ? <span className="spinner mt-1" aria-hidden="true" />
            : ok ? <Icon name="check" size={14} className="mt-0.5 flex-none text-success" />
              : warn ? <Icon name="warn" size={14} className="mt-0.5 flex-none text-warning" /> : null}
        <span>{error ?? hint ?? ""}</span>
      </p>
    </div>
  );
}
