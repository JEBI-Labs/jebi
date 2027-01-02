"use client";

import Link from "next/link";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { isAddress } from "viem";
import { useAccount, useSignTypedData } from "wagmi";
import { BakCard, cardKindOf, presetUrl } from "@jebi/ui";
import { CHAIN_ID, CARD_PUBLISH_NOTICE, cardPublishTypedData, initialParamValue, pickerOptions, runnerInputsText, type CallGetResponse, type ParamField, type StageSummary } from "@jebi/core";
import type { ComposerBlock } from "../_lib/blocks";
import { chainName, shareOnXUrl, shortAddress } from "../_lib/site";
import { useWalletUI } from "../_components/wallet";
import { CopyButton } from "../_components/CopyButton";
import { CARD_PICTURES, IMAGE_ORIGINS } from "../_components/RunnableCard";
import { PicturePicker, type PictureChoice } from "./PicturePicker";
import { BlockPicker } from "./BlockPicker";
import { readComposePrefill } from "./prefill";
import { Select } from "../_components/ui/Select";
import { Segmented } from "../_components/ui/Segmented";
import { Icon } from "../_components/ui/Icon";
import { useToast } from "../_components/ui/Toast";
import { useMounted, useOrigin } from "../_lib/hooks";

interface Commission { router: `0x${string}`; feeBps: number; creatorShareBps: number }

interface StageDraft {
  uid: number;
  blockId: string;
  label: string;
  params: Record<string, string>;
  /** Its place among the blocks that arrived with it (a recipe, a link): they come in one by one. */
  i?: number;
}

interface Created { shortId: string; url: string; awarded: number }

type Errors = Record<string, string>;

const pct = (bps: number) => `${(bps / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
const DECIMAL_RE = /^\d+(\.\d+)?$/;
const HEX_RE = /^0x(?:[0-9a-fA-F]{2})*$/;
const MAX_LABEL = 40;

/** Client-side mirror of the API's param coercion (packages/core blocks.ts), for instant feedback. */
export function validateField(f: ParamField, input: string): string | null {
  const raw = input.trim() === "" && f.default !== undefined ? f.default : input.trim();
  if (raw === "") return `${f.label} is required.`;
  const picks = pickerOptions(f);
  if (picks && !picks.some((o) => (f.kind === "address" ? o.value.toLowerCase() === raw.toLowerCase() : o.value === raw))) {
    return "Choose one of the listed options.";
  }
  switch (f.kind) {
    case "address":
      return isAddress(raw) ? null : "Enter a valid 0x address (40 hex characters).";
    case "string": {
      const min = f.minLength ?? 1;
      const max = f.maxLength ?? 256;
      if (raw.length < min || raw.length > max) return `Must be ${min}–${max} characters.`;
      if (f.pattern && !new RegExp(`^(?:${f.pattern})$`).test(raw)) return "This value is not in the required format.";
      return null;
    }
    case "bool":
      return raw === "true" || raw === "false" ? null : "Choose yes or no.";
    case "hex":
      return HEX_RE.test(raw) ? null : "Enter 0x-prefixed hex bytes.";
    case "integer":
      if (!/^\d+$/.test(raw)) return "Enter a whole number.";
      if (BigInt(raw) === 0n && !f.allowZero) return "Must be greater than zero.";
      return null;
    case "amount": {
      if (!DECIMAL_RE.test(raw)) return "Enter a number such as 0.01.";
      const decimals = f.decimals ?? 18;
      if ((raw.split(".")[1] ?? "").length > decimals) return `At most ${decimals} decimal places.`;
      if (!f.allowZero && Number(raw) === 0) return "Must be greater than zero.";
      return null;
    }
  }
  return null;
}

export function ComposeClient({
  blocks,
  commission,
  maxStages,
  points,
}: {
  blocks: ComposerBlock[];
  commission: Commission | null;
  maxStages: number;
  points: { create: number; executed: number };
}) {
  const { address, isConnected } = useAccount();
  const { signTypedDataAsync } = useSignTypedData();
  const { connectWallet } = useWalletUI();
  const toast = useToast();
  const queryClient = useQueryClient();
  const byId = useMemo(() => new Map(blocks.map((b) => [b.id, b])), [blocks]);

  const [step, setStep] = useState<1 | 2>(1);
  // ?blocks=id1,id2 (the landing composer, the blocks row) starts the card with those blocks:
  // known registry ids only, at most maxStages. A link may also prefill the title, description,
  // picture preset and the stages' creator values (./prefill.ts); all stay editable and validated.
  const searchParams = useSearchParams();
  const [initial] = useState(() => {
    const ids = (searchParams.get("blocks") ?? "").split(",").map((id) => id.trim()).filter((id) => byId.has(id)).slice(0, maxStages);
    const prefill = readComposePrefill(searchParams, ids.map((id) => byId.get(id)!.creatorParams.map((f) => f.name)));
    const stages = ids.map((blockId, i) => {
      const params: Record<string, string> = {};
      for (const f of byId.get(blockId)!.creatorParams) params[f.name] = prefill.stageParams[i]?.[f.name] ?? initialParamValue(f);
      return { uid: i + 1, blockId, label: "", params, i };
    });
    return { stages, prefill };
  });
  const [stages, setStages] = useState<StageDraft[]>(initial.stages);
  // Preselected stages took uids 1…n; new ones continue from there.
  const seq = useRef(stages.length);

  const [title, setTitle] = useState(initial.prefill.title);
  const [description, setDescription] = useState(initial.prefill.description);
  const [icon, setIcon] = useState("");
  // The card's picture (docs/images.md): the call type's photograph by default, another preset, or
  // an upload. A preset or upload is published as the card's icon and shown full-bleed.
  const [picture, setPicture] = useState<PictureChoice>(initial.prefill.picture ? { kind: "preset", name: initial.prefill.picture } : { kind: "default" });
  const origin = useOrigin();
  const defaultIcon = `${origin}/card-icon.png`;
  const pictureIcon = picture.kind === "upload" ? picture.url : picture.kind === "preset" ? presetUrl(origin, picture.name) : null;

  const [errors, setErrors] = useState<Errors>({});
  const [apiError, setApiError] = useState<string | null>(null);
  /** What the publish button is waiting for. */
  const [busy, setBusy] = useState<null | "connecting" | "signing" | "publishing">(null);
  const submitting = busy === "signing" || busy === "publishing";
  /** Publish presses that found errors: the notice shakes for each, not only the first. */
  const [attempt, setAttempt] = useState(0);
  const [created, setCreated] = useState<Created | null>(null);
  const mounted = useMounted();

  const stageBlocks = stages.map((s) => byId.get(s.blockId)!).filter(Boolean);

  // ---- step 1: picking -----------------------------------------------------------------
  const presets = useMemo(() => {
    const has = (id: string) => byId.has(id);
    const firstOf = (cat: string, chain?: number) => blocks.find((b) => b.category === cat && (chain === undefined || b.chainId === chain));
    const list: { name: string; body: string; ids: string[] }[] = [];
    if (has("jebi.eth.transfer")) list.push({ name: "Tip jar", body: "Followers send you ETH.", ids: ["jebi.eth.transfer"] });
    if (has("jebi.nft.mint")) list.push({ name: "Free mint", body: "One-tap GOURD NFT mint.", ids: ["jebi.nft.mint"] });
    const bridge = firstOf("bridge");
    const wrap = byId.get("giwa.weth.wrap");
    const buy = blocks.find((b) => b.category === "swap" && b.referral);
    if (bridge && wrap && buy) list.push({ name: "Bridge, wrap, buy", body: `Bridge with ${bridge.project.name}, wrap to WETH, buy on ${buy.project.name}.`, ids: [bridge.id, wrap.id, buy.id] });
    else if (has("jebi.nft.mint") && has("jebi.eth.transfer")) list.push({ name: "Mint, then tip", body: "A two-stage chain call.", ids: ["jebi.nft.mint", "jebi.eth.transfer"] });
    return list;
  }, [blocks, byId]);

  function newStage(blockId: string, i = 0): StageDraft {
    const b = byId.get(blockId)!;
    const params: Record<string, string> = {};
    for (const f of b.creatorParams) params[f.name] = initialParamValue(f);
    seq.current += 1;
    return { uid: seq.current, blockId, label: "", params, i };
  }
  function addBlock(id: string) {
    setStages((prev) => (prev.length >= maxStages ? prev : [...prev, newStage(id)]));
  }
  function applyPreset(ids: string[]) {
    setStages(ids.slice(0, maxStages).map((id, i) => newStage(id, i)));
    setErrors({});
  }
  function move(uid: number, delta: number) {
    setStages((prev) => {
      const i = prev.findIndex((s) => s.uid === uid);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }
  function remove(uid: number) {
    setStages((prev) => prev.filter((s) => s.uid !== uid));
  }
  function clearError(key: string) {
    setErrors((e) => {
      if (!(key in e)) return e;
      const rest = { ...e };
      delete rest[key];
      return rest;
    });
  }
  function patchStage(uid: number, patch: Partial<StageDraft>) {
    setStages((prev) => prev.map((s) => (s.uid === uid ? { ...s, ...patch } : s)));
  }
  function setParam(uid: number, name: string, value: string) {
    setStages((prev) => prev.map((s) => (s.uid === uid ? { ...s, params: { ...s.params, [name]: value } } : s)));
    clearError(`s${uid}.${name}`);
    clearError(`s${uid}.__api`);
  }

  // ---- validation & submit -------------------------------------------------------------
  function validate(): Errors {
    const e: Errors = {};
    if (stages.length === 0) e.stages = "Add at least one block.";
    stages.forEach((s) => {
      const b = byId.get(s.blockId);
      if (!b) return;
      for (const f of b.creatorParams) {
        const msg = validateField(f, s.params[f.name] ?? "");
        if (msg) e[`s${s.uid}.${f.name}`] = msg;
      }
      if (s.label.trim().length > MAX_LABEL) e[`s${s.uid}.label`] = `At most ${MAX_LABEL} characters.`;
    });
    if (!title.trim()) e.title = "Give your card a title.";
    else if (title.trim().length > 80) e.title = "Keep the title under 80 characters.";
    if (!description.trim()) e.description = "Add a one-line description of what the card does.";
    else if (description.trim().length > 280) e.description = "Keep the description under 280 characters.";
    return e;
  }

  async function connect() {
    if (busy) return;
    setBusy("connecting");
    try {
      await connectWallet();
    } finally {
      setBusy(null);
    }
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (busy) return;
    setApiError(null);
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      setAttempt((n) => n + 1);
      // After the errors have rendered, move focus to the first field that needs fixing.
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
      return;
    }
    if (!isConnected || !address) {
      await connect();
      return;
    }
    setBusy("signing");
    try {
      // The card's content, exactly as sent; the creator signs its hash (web audit C-2). No gas.
      const content = {
        template: "chain",
        creator: address,
        title: title.trim(),
        description: description.trim(),
        ...(pictureIcon ? { icon: pictureIcon } : {}),
        params: {
          stages: stages.map((s) => {
            const b = byId.get(s.blockId)!;
            const params: Record<string, string> = {};
            for (const f of b.creatorParams) {
              const v = (s.params[f.name] ?? "").trim();
              if (v !== "") params[f.name] = v;
            }
            return { blockId: s.blockId, params, ...(s.label.trim() ? { label: s.label.trim() } : {}) };
          }),
        },
        issuedAt: Math.floor(Date.now() / 1000),
      };
      let signature: `0x${string}`;
      try {
        signature = await signTypedDataAsync(cardPublishTypedData(content));
      } catch {
        setApiError(`${CARD_PUBLISH_NOTICE} The card was not published because the wallet did not sign.`);
        return;
      }
      setBusy("publishing");
      const res = await fetch("/api/blinks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...content, signature }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        // "stage 2: missing recipient (…)" → show it on that stage.
        const m = /^stage (\d+): (.*)$/.exec(body?.error ?? "");
        if (m) {
          const s = stages[Number(m[1]) - 1];
          setErrors({ [`s${s?.uid}.__api`]: m[2] });
          setApiError(`Stage ${m[1]}: ${m[2]}`);
        } else {
          setApiError(body?.error ?? `The card could not be created (${res.status}).`);
        }
        return;
      }
      const url = new URL(`/b/${body.shortId}`, window.location.origin).toString();
      setCreated({ shortId: body.shortId, url, awarded: body.points?.onFirstRun ?? points.create });
      void queryClient.invalidateQueries({ queryKey: ["points"] });
      void queryClient.invalidateQueries({ queryKey: ["cards"] });
      toast({
        tone: "success", title: "Card published",
        body: body.points?.duplicate
          ? "You already have a card that does the same thing, so this one earns no creation bonus. Runs still earn MOI."
          : `+${body.points?.onFirstRun ?? points.create} MOI when someone else first runs it.`,
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setApiError("Could not reach the JEBI server. Check your connection and try again.");
      toast({ tone: "error", title: "Could not reach the JEBI server", body: "Check your connection and try again." });
    } finally {
      setBusy(null);
    }
  }

  function reset() {
    setCreated(null);
    setStages([]);
    setTitle("");
    setDescription("");
    setIcon("");
    setPicture({ kind: "default" });
    setErrors({});
    setApiError(null);
    setStep(1);
  }

  // ---- preview -------------------------------------------------------------------------
  const preview: CallGetResponse | null = useMemo(() => {
    if (!stageBlocks.length) return null;
    const total = stageBlocks.length;
    const summaries: StageSummary[] = stages.map((s, i) => {
      const b = byId.get(s.blockId)!;
      return {
        index: i, total, blockId: b.id, blockName: b.name, projectName: b.project.name,
        projectVerified: b.project.verified, chainId: b.chainId, label: s.label.trim() || b.label, routed: b.routed,
      };
    });
    const first = stageBlocks[0];
    const label = total > 1 ? `Stage 1/${total} — ${summaries[0].label}` : summaries[0].label;
    const dojang = { verified: false, source: null };
    return {
      icon: pictureIcon ?? (icon.trim() || defaultIcon),
      title: title.trim() || "Your card title",
      description: description.trim() || "A one-line description of what this card does.",
      label,
      links: { calls: [{ href: "#", label, parameters: first.userParams.map((f) => ({ name: f.name, label: f.label, required: f.required })) }] },
      creator: { address: (address ?? "0x0000000000000000000000000000000000000000") as `0x${string}`, dojang },
      stages: summaries,
      stage: 0,
      chainId: first.chainId,
      trust: { dojang, blocksVerified: summaries.every((s) => s.projectVerified) },
      ...(first.routed && commission
        ? { commission: { bps: commission.feeBps, router: commission.router, ...(first.tokenRoute ? { token: first.tokenRoute.tokenIn, symbol: first.tokenRoute.symbol } : {}) } }
        : {}),
    };
  }, [address, byId, commission, defaultIcon, description, icon, pictureIcon, stageBlocks, stages, title]);
  const kind = cardKindOf(preview?.stages);

  const earnings = earningLines(stageBlocks, commission);

  // ---- render --------------------------------------------------------------------------
  if (created) {
    return (
      <div className="container-page page">
        <div className="stagger mx-auto max-w-2xl" role="status" data-testid="compose-success">
          <p className="live"><span className="seed-dot" aria-hidden="true" />Card published</p>
          <h1 className="h-page mt-4">Your card is live. Share it.</h1>
          <p className="lede mt-4">
            Anyone with the link can run it. On X the link opens into the card for people with the JEBI
            extension, and opens the card page for everyone else.
          </p>
          <p className="num mt-8 break-all rounded-md bg-surface px-4 py-4 text-[14px]" style={{ boxShadow: "inset 0 0 0 1px var(--line)" }} data-testid="created-url">
            {created.url}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <CopyButton value={created.url} className="btn btn-light" />
            <a className="btn btn-quiet" href={shareOnXUrl(created.url, title.trim())} target="_blank" rel="noopener noreferrer">Share on X</a>
            <Link className="btn btn-quiet" href={`/b/${created.shortId}`}>Open card</Link>
          </div>
          <div className="panel panel-pad mt-10">
            <p className="text-[15px]">
              {created.awarded > 0 ? (
                <><span className="num text-amber-text">+{created.awarded} MOI</span> when someone else first runs it, then{" "}</>
              ) : (
                <>No creation bonus: you already have a card that does the same thing. You still earn{" "}</>
              )}
              <span className="num text-amber-text">+{points.executed} MOI</span> every time someone else runs it.
            </p>
            {earnings.length > 0 && (
              <ul className="row-list mt-3 text-[14px] text-text-muted">
                {earnings.map((e) => <li key={e} className="py-3">{e}</li>)}
              </ul>
            )}
          </div>
          <div className="mt-8 flex gap-2">
            <button type="button" className="btn btn-quiet btn-sm" onClick={reset}>Compose another</button>
            <Link className="btn btn-ghost btn-sm" href="/points">See your points</Link>
          </div>
        </div>
      </div>
    );
  }

  const full = stages.length >= maxStages;

  return (
    <div className="container-page page">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="h-page">Compose a card</h1>
          <p className="lede mt-3">
            Assemble a card from verified blocks, fill in what only you know, and publish. One block is a
            call; several in a row are a chain call.
          </p>
        </div>
        <Segmented
          label="Steps"
          value={String(step) as "1" | "2"}
          onChange={(v) => (v === "1" || stages.length > 0 ? setStep(Number(v) as 1 | 2) : setErrors({ stages: "Add at least one block first." }))}
          options={[
            { value: "1", label: <><span className="num">1</span> Pick blocks</> },
            { value: "2", label: <><span className="num">2</span> Details and publish</>, title: stages.length ? undefined : "Add a block first" },
          ]}
        />
      </header>

      <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-16">
        <div className="min-w-0">
          {step === 1 ? (
            <section aria-labelledby="pick-title">
              <h2 id="pick-title" className="sr-only">Pick blocks</h2>

              <StageRail
                stages={stages}
                byId={byId}
                maxStages={maxStages}
                onMove={move}
                onRemove={remove}
                error={errors.stages}
              />
              <div className="next-bar mt-2 flex flex-wrap items-center justify-between gap-3 pl-11" data-on={stages.length > 0 || undefined}>
                <p className="meta">
                  <span><span className="num">{stages.length}/{maxStages}</span> blocks</span>
                  {stages.length > 1 && <span>runs top to bottom</span>}
                </p>
                <button type="button" className="btn btn-light ml-auto" onClick={() => setStep(2)} disabled={stages.length === 0} data-testid="to-step-2">
                  Continue to details
                </button>
              </div>

              {presets.length > 0 && (
                <div className="mt-12">
                  <h3 className="label mb-3">Start from a recipe</h3>
                  <ul className="stagger grid gap-3 sm:grid-cols-3">
                    {presets.map((p) => (
                      <li key={p.name}>
                        <button type="button" onClick={() => applyPreset(p.ids)} className="panel h-full w-full p-4 text-left transition-[background-color,transform] duration-150 hover:bg-surface active:scale-[0.98] active:bg-surface">
                          <span className="flex items-center justify-between gap-2">
                            <span className="h-item">{p.name}</span>
                            <span className="num text-[12px] text-text-subtle">{p.ids.length} {p.ids.length === 1 ? "block" : "blocks"}</span>
                          </span>
                          <span className="mt-1 block text-[13px] leading-5 text-text-muted">{p.body}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mt-12">
                <h3 className="label mb-3">Blocks</h3>
                <BlockPicker
                  blocks={blocks}
                  full={full}
                  feeLabel={commission ? pct(commission.feeBps) : null}
                  countOf={(id) => stages.filter((s) => s.blockId === id).length}
                  onAdd={(id) => { addBlock(id); clearError("stages"); }}
                />
              </div>
            </section>
          ) : (
            <form onSubmit={submit} noValidate aria-labelledby="details-title" className="flex flex-col gap-10">
              <h2 id="details-title" className="sr-only">Details and publish</h2>
              <ol className="rail">
                {stages.map((s, i) => {
                  const b = byId.get(s.blockId)!;
                  const apiErr = errors[`s${s.uid}.__api`];
                  return (
                    <li key={s.uid} style={{ "--i": i } as React.CSSProperties}>
                      <span className="rail-num" aria-hidden="true">{i + 1}</span>
                      <fieldset className="panel panel-pad mb-3 min-w-0">
                        <legend className="sr-only">Block {i + 1}: {b.name}</legend>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="h-item">{b.name}</p>
                            <p className="meta mt-1"><span>Block <span className="num">{i + 1}</span> of <span className="num">{stages.length}</span></span><span>{b.project.name}</span><span>{chainName(b.chainId)}</span></p>
                          </div>
                          <button type="button" className="btn btn-ghost btn-sm -mx-3" onClick={() => setStep(1)}>Change blocks</button>
                        </div>
                        <StageNotes block={b} commission={commission} index={i} prev={stageBlocks[i - 1]} />
                        <div className="mt-5 grid gap-4">
                          {b.creatorParams.length === 0 && (
                            <p className="text-[14px] text-text-muted">Nothing to fill in. Runners {runnerInputsText(b.userParams)}.</p>
                          )}
                          {b.creatorParams.map((f) => (
                            <ParamInput
                              key={f.name}
                              id={`s${s.uid}-${f.name}`}
                              field={f}
                              value={s.params[f.name] ?? ""}
                              error={errors[`s${s.uid}.${f.name}`]}
                              onChange={(v) => setParam(s.uid, f.name, v)}
                              myAddress={address}
                            />
                          ))}
                          <TextField
                            id={`s${s.uid}-label`}
                            label="Button label"
                            optional
                            hint={`Defaults to “${b.label}”.`}
                            value={s.label}
                            error={errors[`s${s.uid}.label`]}
                            onChange={(v) => {
                              patchStage(s.uid, { label: v });
                              clearError(`s${s.uid}.label`);
                            }}
                            maxLength={MAX_LABEL}
                          />
                          {apiErr && <p className="callout callout-danger" role="alert"><Icon name="alert" /><span>{apiErr}</span></p>}
                        </div>
                      </fieldset>
                    </li>
                  );
                })}
              </ol>

              <fieldset className="min-w-0">
                <legend className="h-section" style={{ fontSize: 24 }}>Card details</legend>
                <div className="mt-5 grid gap-4">
                  <TextField id="title" label="Title" value={title} onChange={(v) => { setTitle(v); clearError("title"); }} error={errors.title} placeholder="Bridge in and buy my token" maxLength={80} />
                  <TextField id="description" label="Description" value={description} onChange={(v) => { setDescription(v); clearError("description"); }} error={errors.description} placeholder="One tap: ETH from Sepolia to GIWA, then into the token." multiline />
                  <PicturePicker
                    value={picture}
                    onChange={(p) => { setPicture(p); clearError("icon"); }}
                    typePreset={kind.picture}
                    address={mounted ? address : undefined}
                    isConnected={mounted && isConnected}
                    onConnect={() => void connect()}
                  />
                </div>
              </fieldset>

              <div className="panel panel-pad flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="h-item">Creator</p>
                  {mounted && isConnected && address ? (
                    <p className="mt-1 text-[14px] text-text-muted">
                      Publishing as <span className="num text-text">{shortAddress(address)}</span>. Points and commission go to this wallet. {CARD_PUBLISH_NOTICE}
                    </p>
                  ) : (
                    <p className="mt-1 text-[14px] text-text-muted">Connect the wallet that should receive points and commission.</p>
                  )}
                </div>
                {!(mounted && isConnected && address) && (
                  <button type="button" className="btn btn-quiet btn-sm" onClick={() => void connect()} disabled={busy !== null} aria-busy={busy === "connecting"}>
                    {busy === "connecting" && <span className="spinner" aria-hidden="true" />}
                    {busy === "connecting" ? "Connecting…" : "Connect wallet"}
                  </button>
                )}
              </div>

              {apiError && <p className="callout callout-danger" role="alert" data-testid="api-error"><Icon name="alert" /><span>{apiError}</span></p>}
              {Object.keys(errors).length > 0 && !apiError && (
                <p key={attempt} className="callout callout-danger" role="alert"><Icon name="alert" /><span>Fix the highlighted fields to publish.</span></p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button type="submit" className="btn btn-light" disabled={busy !== null} aria-busy={busy !== null} data-testid="publish">
                  {busy && <span className="spinner" aria-hidden="true" />}
                  {busy === "connecting" ? "Connecting…" : busy === "signing" ? "Sign in your wallet…" : busy === "publishing" ? "Publishing…" : mounted && isConnected ? "Publish card" : "Connect wallet to publish"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setStep(1)} disabled={submitting}><Icon name="arrow-left" /> Back to blocks</button>
              </div>
            </form>
          )}
        </div>

        <aside className="min-w-0 lg:sticky lg:top-28 lg:self-start" aria-label="Live preview">
          <h2 className="label mb-3">Live preview</h2>
          {preview ? (
            <div className="card-slot mx-auto max-w-[360px]">
              <BakCard variant="full" pictureBase={CARD_PICTURES} imageOrigins={IMAGE_ORIGINS} meta={preview} state={{ phase: "idle" }} onExecute={() => {}} onRetry={() => {}} preview />
            </div>
          ) : (
            <div className="not-yet mx-auto flex aspect-[4/5] max-w-[360px] flex-col items-center justify-center gap-2 p-8 text-center">
              <p className="h-item text-text-muted">Your card appears here</p>
              <p className="text-[14px] text-text-subtle">Add a block to start.</p>
            </div>
          )}
          <p className="meta mx-auto mt-3 max-w-[360px]">
            <span>The creator check (Dojang) is read from GIWA when the card loads.</span>
          </p>
          <div className="mx-auto mt-8 max-w-[360px]">
            <h2 className="label">What you earn</h2>
            <ul className="row-list mt-1 text-[14px] text-text-muted">
              <li className="py-3"><span className="num text-amber-text">+{points.create} MOI</span> when someone else first runs your card.</li>
              <li className="py-3"><span className="num text-amber-text">+{points.executed} MOI</span> each time someone else runs it.</li>
              {earnings.map((e) => <li key={e} className="py-3">{e}</li>)}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}

function earningLines(blocks: ComposerBlock[], commission: Commission | null): string[] {
  const lines: string[] = [];
  const routed = blocks.filter((b) => b.routed);
  if (routed.length && commission) {
    const effective = (commission.feeBps * commission.creatorShareBps) / 10_000;
    lines.push(
      `Commission on ${routed.map((b) => b.name).join(", ")}: a ${pct(commission.feeBps)} commission is included in the ${routed.some((b) => b.tokenRoute) ? "ETH or token" : "ETH"} runners ${routed.some((b) => b.tokenRoute) ? "spend" : "send"}, and ${pct(commission.creatorShareBps)} of that fee (${pct(effective)} of the amount) is yours, claimable from the JebiRouter.`,
    );
  }
  for (const b of blocks.filter((x) => x.referral)) {
    lines.push(`Referral on ${b.name}: your wallet is passed as the referrer, so you earn ${b.project.name}'s referral share.`);
  }
  return [...new Set(lines)];
}

/** The card being assembled: an ordered rail of parts, with the next free slot drawn dashed. */
function StageRail({
  stages, byId, maxStages, onMove, onRemove, error,
}: {
  stages: StageDraft[];
  byId: Map<string, ComposerBlock>;
  maxStages: number;
  onMove: (uid: number, d: number) => void;
  onRemove: (uid: number) => void;
  error?: string;
}) {
  const list = useRef<HTMLOListElement>(null);
  const tops = useRef(new Map<string, number>());
  /** The control to keep the keyboard on after a move or a removal (the pressed one moves or goes). */
  const focusNext = useRef<{ uid: number; act: "up" | "down" | "remove" } | null>(null);
  const order = stages.map((s) => s.uid).join();
  // Parts slide to their new place when one is added, moved or removed.
  useLayoutEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, number>();
    for (const li of list.current?.querySelectorAll<HTMLElement>(":scope > li") ?? []) {
      const id = li.dataset.part ?? "";
      const top = li.offsetTop;
      const before = tops.current.get(id);
      if (!still && before !== undefined && before !== top) {
        li.animate([{ transform: `translateY(${before - top}px)` }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(.22,1,.36,1)" });
      }
      next.set(id, top);
    }
    tops.current = next;
    const want = focusNext.current;
    focusNext.current = null;
    if (!want) return;
    const row = list.current?.querySelector(`[data-part="${want.uid}"]`);
    (row?.querySelector<HTMLElement>(`[data-act="${want.act}"]:not(:disabled)`) ?? row?.querySelector<HTMLElement>("[data-act]:not(:disabled)"))?.focus({ preventScroll: true });
  }, [order]);
  const move = (uid: number, d: number) => {
    focusNext.current = { uid, act: d < 0 ? "up" : "down" };
    onMove(uid, d);
  };
  const remove = (uid: number) => {
    const i = stages.findIndex((s) => s.uid === uid);
    const neighbour = stages[i + 1] ?? stages[i - 1];
    focusNext.current = neighbour ? { uid: neighbour.uid, act: "remove" } : null;
    onRemove(uid);
  };
  return (
    <div>
      <h3 className="label mb-3">Your card</h3>
      <ol ref={list} className="rail rail-pick" data-testid="stage-list">
        {stages.map((s, i) => {
          const b = byId.get(s.blockId)!;
          const prev = i > 0 ? byId.get(stages[i - 1].blockId) : undefined;
          return (
            <li key={s.uid} data-part={s.uid} style={{ "--i": s.i ?? 0 } as React.CSSProperties}>
              <span className="rail-num" aria-hidden="true">{i + 1}</span>
              <div className="rail-part">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{b.name}</span>
                  <span className="meta block truncate">
                    <span>{b.project.name}</span><span>{chainName(b.chainId)}</span>
                    {prev && prev.chainId !== b.chainId && <span>waits for bridged funds</span>}
                  </span>
                </span>
                <span className="flex flex-none">
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" data-act="up" onClick={() => move(s.uid, -1)} disabled={i === 0} aria-label={`Move ${b.name} up`}><Icon name="arrow-up" /></button>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" data-act="down" onClick={() => move(s.uid, 1)} disabled={i === stages.length - 1} aria-label={`Move ${b.name} down`}><Icon name="arrow-down" /></button>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" data-act="remove" onClick={() => remove(s.uid)} aria-label={`Remove ${b.name}`}><Icon name="trash" /></button>
                </span>
              </div>
            </li>
          );
        })}
        {stages.length < maxStages && (
          <li className="rail-slot" data-part="slot" aria-hidden={stages.length > 0}>
            <span className="rail-num">{stages.length + 1}</span>
            <div className="rail-part">{stages.length === 0 ? "Add a block from the list below, or start from a recipe." : "Add another block to make a chain call."}</div>
          </li>
        )}
      </ol>
      {error && <p className="callout callout-danger ml-11 mt-1" role="alert"><Icon name="alert" /><span>{error}</span></p>}
    </div>
  );
}

function StageNotes({ block: b, commission, index, prev }: { block: ComposerBlock; commission: Commission | null; index: number; prev?: ComposerBlock }) {
  const notes: { tone: "earn" | "info"; text: string }[] = [];
  if (b.routed && commission) {
    const effective = (commission.feeBps * commission.creatorShareBps) / 10_000;
    notes.push({ tone: "earn", text: `You earn: a ${pct(commission.feeBps)} commission is included in what runners spend here; ${pct(effective)} of every amount goes to you through the JebiRouter.` });
  }
  if (b.referral) notes.push({ tone: "earn", text: `You earn: you are set as the referrer, so ${b.project.name}'s referral share of the fee goes to your wallet.` });
  if (b.gated) notes.push({ tone: "info", text: "Runners need a Dojang-verified wallet for this block." });
  if (b.needsApproval) notes.push({ tone: "info", text: "Runners approve the token first, then the call runs: two wallet prompts." });
  if (b.chainId !== CHAIN_ID) notes.push({ tone: "info", text: `Runs on ${chainName(b.chainId)}: runners need ETH there.` });
  if (index > 0 && prev && prev.chainId !== b.chainId) notes.push({ tone: "info", text: `Runners wait about 1–3 minutes for funds to arrive from ${chainName(prev.chainId)} before this block. The card tells them.` });
  if (!notes.length) return null;
  return (
    <ul className="mt-4 flex flex-col gap-2">
      {notes.map((n) => (
        <li key={n.text} className="callout"><Icon name={n.tone === "earn" ? "seed" : "info"} className={n.tone === "earn" ? "!text-seed" : undefined} /><span>{n.text}</span></li>
      ))}
    </ul>
  );
}

function fieldHint(f: ParamField): string | undefined {
  const parts: string[] = [];
  if (f.kind === "amount") parts.push(`Up to ${f.decimals ?? 18} decimals.`);
  if (f.kind === "string" && f.pattern) parts.push(`${f.minLength ?? 1}–${f.maxLength ?? 256} characters.`);
  if (f.default !== undefined) parts.push(`Leave empty for ${f.default}.`);
  return parts.join(" ") || undefined;
}

function ParamInput({ id, field: f, value, error, onChange, myAddress }: {
  id: string; field: ParamField; value: string; error?: string; onChange: (v: string) => void; myAddress?: string;
}) {
  const optional = f.default !== undefined;
  const picks = pickerOptions(f);
  if (picks) {
    // A closed list (an Ammora curve): a picker, never a free address or "Use my wallet".
    return (
      <Field id={id} label={f.label} optional={optional} error={error} hint={fieldHint(f)}>
        <Select
          id={id}
          value={value}
          onChange={onChange}
          invalid={!!error}
          describedBy={`${id}-msg`}
          options={picks}
        />
      </Field>
    );
  }
  if (f.kind === "bool") {
    return (
      <Field id={id} label={f.label} optional={optional} error={error} hint={fieldHint(f)}>
        <Select
          id={id}
          value={value}
          onChange={onChange}
          invalid={!!error}
          describedBy={`${id}-msg`}
          options={[{ value: "true", label: "Yes" }, { value: "false", label: "No" }]}
        />
      </Field>
    );
  }
  const mono = f.kind === "address" || f.kind === "hex";
  return (
    <Field id={id} label={f.label} optional={optional} error={error} hint={fieldHint(f)}>
      <div className="flex gap-2">
        <input
          id={id}
          className={`input ${mono ? "num !text-[14px]" : ""}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={f.placeholder ?? (f.kind === "address" ? "0x…" : f.kind === "amount" ? "0.01" : f.default ?? "")}
          inputMode={f.kind === "amount" ? "decimal" : f.kind === "integer" ? "numeric" : undefined}
          maxLength={f.kind === "string" ? f.maxLength : undefined}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!error}
          aria-describedby={`${id}-msg`}
        />
        {f.kind === "address" && myAddress && (
          <button type="button" className="btn btn-quiet shrink-0" onClick={() => onChange(myAddress)}>
            Use my wallet
          </button>
        )}
      </div>
    </Field>
  );
}

function TextField({ id, label, value, onChange, error, placeholder, hint, optional, multiline, maxLength }: {
  id: string; label: string; value: string; onChange: (v: string) => void; error?: string; placeholder?: string;
  hint?: string; optional?: boolean; multiline?: boolean; maxLength?: number;
}) {
  const common = {
    id, className: "input", value, placeholder, maxLength,
    "aria-invalid": !!error, "aria-describedby": `${id}-msg`,
  };
  return (
    <Field id={id} label={label} optional={optional} error={error} hint={hint}>
      {multiline ? (
        <textarea {...common} rows={2} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input {...common} onChange={(e) => onChange(e.target.value)} />
      )}
    </Field>
  );
}

function Field({ id, label, optional, error, hint, children }: { id: string; label: string; optional?: boolean; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="field-label">
        {label} {optional && <span className="text-text-subtle">(optional)</span>}
      </label>
      {children}
      <p id={`${id}-msg`} className="field-msg flex items-start gap-1.5" data-error={!!error} role={error ? "alert" : undefined}>
        {error && <Icon name="alert" size={14} className="mt-0.5 flex-none" />}
        <span>{error ?? hint ?? ""}</span>
      </p>
    </div>
  );
}
