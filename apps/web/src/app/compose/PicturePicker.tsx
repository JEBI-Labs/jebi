"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSignMessage } from "wagmi";
import { PRESETS, type Preset } from "@jebi/ui";
import { encodeSessionHeader, SESSION_HEADER } from "@/lib/images";
import {
  imageSessionKey, imageSessionMessage, newImageSessionFields, sessionStillValid, type ImageSession,
} from "@/lib/image-session";
import { isUserRejection } from "../_lib/errors";
import { Icon } from "../_components/ui/Icon";
import { CARD_PICTURES } from "../_components/RunnableCard";
import { cropToBlob, loadPicture, OUTPUT, type Crop, type LoadedPicture } from "./crop";

/** What the creator chose for the card's picture (docs/images.md). */
export type PictureChoice =
  | { kind: "default" }
  | { kind: "preset"; name: Preset }
  | { kind: "upload"; id: string; url: string; size: number };

/** The house set, named for people (design/README.md, "Pictures"). */
export const PRESET_NAMES: Record<Preset, string> = {
  chain: "Joined blocks",
  mint: "Brass pass",
  name: "Paper tag",
  stamp: "Stone seal",
  tip: "Bowl of seeds",
  seed: "Brass seed",
};

interface UploadsConfig { uploads: boolean; perWallet: number; remaining: number }

type Phase =
  | { kind: "idle" }
  | { kind: "cropping"; pic: LoadedPicture }
  | { kind: "signing"; pic: LoadedPicture }
  | { kind: "uploading"; pic: LoadedPicture; bytes: number }
  | { kind: "error"; message: string; pic?: LoadedPicture };

function readSession(address: string): ImageSession | null {
  try {
    const raw = window.localStorage.getItem(imageSessionKey(address));
    return raw ? (JSON.parse(raw) as ImageSession) : null;
  } catch {
    return null;
  }
}
function writeSession(address: string, s: ImageSession | null) {
  try {
    if (s) window.localStorage.setItem(imageSessionKey(address), JSON.stringify(s));
    else window.localStorage.removeItem(imageSessionKey(address));
  } catch { /* private mode: the wallet is simply asked again next time */ }
}

async function fetchConfig(address: string | undefined): Promise<UploadsConfig> {
  const res = await fetch(`/api/images/config${address ? `?address=${address}` : ""}`, { cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!body || typeof body.uploads !== "boolean") return { uploads: false, perWallet: 0, remaining: 0 };
  return { uploads: body.uploads, perWallet: body.perWallet ?? 0, remaining: body.remaining ?? 0 };
}

const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

/**
 * Step 2's "Picture" section: the house photographs as presets (the call type's own one is the
 * default) and "Upload a picture" with a small crop step. The choice shows in the live preview at
 * once and is published as the card's `icon`.
 */
export function PicturePicker({
  value, onChange, typePreset, address, isConnected, onConnect,
}: {
  value: PictureChoice;
  onChange: (p: PictureChoice) => void;
  /** The call type's photograph: the default. */
  typePreset: Preset;
  address?: `0x${string}`;
  isConnected: boolean;
  onConnect: () => void;
}) {
  const queryClient = useQueryClient();
  const config = useQuery({ queryKey: ["images-config", address ?? ""], queryFn: () => fetchConfig(address), staleTime: 30_000 });
  const { signMessageAsync } = useSignMessage();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // Both are per wallet: kept with the address they belong to, so switching wallets resets them.
  const [remainingFor, setRemainingFor] = useState<{ address?: string; n: number } | null>(null);
  const [signedFor, setSignedFor] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);

  const remaining = remainingFor && remainingFor.address === address ? remainingFor.n : null;
  const setRemaining = (n: number) => setRemainingFor({ address, n });
  // Read only after a user action (the crop panel), never during the server render.
  const hasSession = !!address && (signedFor === address ||
    (typeof window !== "undefined" && sessionStillValid(readSession(address), address, window.location.origin)));
  const setHasSession = (v: boolean) => setSignedFor(v ? address ?? null : null);
  useEffect(() => () => abort.current?.abort(), []);

  const cfg = config.data;
  const uploads = !!cfg?.uploads;
  const perWallet = cfg?.perWallet ?? 0;
  const left = remaining ?? cfg?.remaining ?? 0;
  const capReached = uploads && isConnected && left <= 0;
  const busy = phase.kind === "signing" || phase.kind === "uploading";
  const selected: Preset | "upload" = value.kind === "default" ? typePreset : value.kind === "preset" ? value.name : "upload";

  const pickFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    const loaded = await loadPicture(file);
    if (!loaded.ok) setPhase({ kind: "error", message: loaded.error });
    else setPhase({ kind: "cropping", pic: loaded.pic });
  }, []);

  function openPicker() {
    if (!isConnected) return onConnect();
    fileRef.current?.click();
  }

  async function ensureSession(addr: `0x${string}`, pic: LoadedPicture): Promise<ImageSession | null> {
    const origin = window.location.origin;
    const stored = readSession(addr);
    if (sessionStillValid(stored, addr, origin)) return stored;
    setPhase({ kind: "signing", pic });
    const message = imageSessionMessage(newImageSessionFields(origin, addr));
    try {
      const signature = await signMessageAsync({ message });
      const s = { message, signature };
      writeSession(addr, s);
      setHasSession(true);
      return s;
    } catch (err) {
      setPhase({
        kind: "error",
        pic,
        message: isUserRejection(err)
          ? "The signature was declined, so nothing was uploaded. It is free and only proves the picture is yours."
          : "Your wallet could not sign. Open it and try again.",
      });
      return null;
    }
  }

  async function upload(pic: LoadedPicture, crop: Crop) {
    if (!address) return onConnect();
    let blob: Blob;
    try {
      blob = await cropToBlob(pic, crop);
    } catch {
      setPhase({ kind: "error", pic, message: "This picture could not be prepared in your browser. Try another file." });
      return;
    }
    const session = await ensureSession(address, pic);
    if (!session) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setPhase({ kind: "uploading", pic, bytes: blob.size });
    try {
      const res = await fetch("/api/images", {
        method: "POST",
        headers: { "Content-Type": blob.type, [SESSION_HEADER]: encodeSessionHeader(session) },
        body: blob,
        signal: ctl.signal,
      });
      const body = await res.json().catch(() => ({}));
      if (typeof body.remaining === "number") setRemaining(body.remaining);
      if (!res.ok) {
        if (body.code === "session") {
          writeSession(address, null);
          setHasSession(false);
        }
        setPhase({ kind: "error", pic, message: body.error ?? `The picture could not be uploaded (${res.status}). Try again.` });
        return;
      }
      pic.release();
      onChange({ kind: "upload", id: body.id, url: body.url, size: body.size });
      setPhase({ kind: "idle" });
      void queryClient.invalidateQueries({ queryKey: ["images-config"] });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return setPhase({ kind: "cropping", pic });
      setPhase({ kind: "error", pic, message: "Could not reach the JEBI server. Check your connection and try again." });
    } finally {
      if (abort.current === ctl) abort.current = null;
    }
  }

  const leftLine = uploads && isConnected && perWallet > 0 ? (
    <span data-testid="picture-left"><span className="num">{left}</span> of <span className="num">{perWallet}</span> uploads left today</span>
  ) : null;
  const selectedName = selected === "upload" ? "Your picture" : PRESET_NAMES[selected];

  return (
    <section
      aria-labelledby="picture-title"
      data-testid="picture-section"
      data-dragging={dragging || undefined}
      onDragOver={(e) => { if (uploads && isConnected && !busy && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => {
        if (!uploads || !isConnected || busy) return;
        e.preventDefault();
        setDragging(false);
        void pickFile(e.dataTransfer.files?.[0]);
      }}
    >
      <h3 id="picture-title" className="field-label">Picture</h3>

      <div role="radiogroup" aria-labelledby="picture-title" className="grid grid-cols-3 gap-2 sm:grid-cols-6" data-testid="picture-presets">
        {PRESETS.map((p) => {
          const on = selected === p;
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`${PRESET_NAMES[p]}${p === typePreset ? " (default for this card)" : ""}`}
              title={PRESET_NAMES[p]}
              data-preset={p}
              disabled={busy}
              onClick={() => onChange(p === typePreset ? { kind: "default" } : { kind: "preset", name: p })}
              className="relative aspect-[4/3] overflow-hidden rounded-[10px] transition-opacity disabled:opacity-60"
              style={{ boxShadow: on ? "0 0 0 2px var(--jebi-text)" : "inset 0 0 0 1px var(--line)", opacity: on ? 1 : 0.72 }}
            >
              <img src={`${CARD_PICTURES}/${p}.jpg`} alt="" className="h-full w-full object-cover" draggable={false} />
            </button>
          );
        })}
      </div>
      <p className="meta mt-2" data-testid="picture-current">
        <span className="text-text">{selectedName}</span>
        {selected === typePreset && value.kind === "default" && <span>Default for this card</span>}
        {value.kind === "upload" && <span className="num">{kb(value.size)}</span>}
      </p>

      {config.isLoading || !uploads ? null : (
        <div className="mt-4">
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="picture-file"
            onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }}
          />

          {phase.kind === "cropping" || phase.kind === "signing" || phase.kind === "uploading" || (phase.kind === "error" && phase.pic) ? (
            <CropPanel
              key={(phase as { pic: LoadedPicture }).pic.url}
              pic={(phase as { pic: LoadedPicture }).pic}
              phase={phase}
              needsSignature={!hasSession}
              perWallet={perWallet}
              onUpload={(crop) => void upload((phase as { pic: LoadedPicture }).pic, crop)}
              onCancel={() => {
                if (phase.kind === "uploading") return abort.current?.abort();
                (phase as { pic: LoadedPicture }).pic.release();
                setPhase({ kind: "idle" });
              }}
            />
          ) : (
            <div className={`panel flex flex-wrap items-center gap-3 p-3${dragging ? " ring-1 ring-[var(--jebi-text)]" : ""}`} data-testid="picture-upload">
              {value.kind === "upload" ? (
                <>
                  <img src={value.url} alt="" width={64} height={48} className="h-12 w-16 flex-none rounded-md object-cover" style={{ boxShadow: "inset 0 0 0 1px var(--line)" }} />
                  <p className="min-w-0 flex-1 text-[14px]" data-testid="picture-uploaded">
                    Your picture is on the card.
                    <span className="meta mt-1 block">{leftLine}</span>
                  </p>
                  <button type="button" className="btn btn-quiet btn-sm" onClick={openPicker} disabled={capReached} data-testid="picture-replace">Replace</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ kind: "default" })} data-testid="picture-remove">Remove</button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-quiet btn-sm" onClick={openPicker} disabled={isConnected && capReached} data-testid="picture-upload-open">
                    <Icon name="plus" /> Upload a picture
                  </button>
                  <p className="min-w-0 flex-1 text-[13px] text-text-subtle">
                    {!isConnected
                      ? "Connect your wallet to upload. JPEG, PNG or WebP."
                      : capReached
                        ? `You have uploaded today’s ${perWallet}. More tomorrow (00:00 UTC); presets are always there.`
                        : "Or drop a JPEG, PNG or WebP here."}
                    {isConnected && !capReached && leftLine && <span className="meta mt-1 block">{leftLine}</span>}
                  </p>
                </>
              )}
              <p className="w-full text-[13px] text-text-subtle" data-testid="picture-public-note">
                Pictures you upload are public and tied to your wallet. Only upload what you have the right to share.
              </p>
            </div>
          )}
          {phase.kind === "error" && !phase.pic && (
            <p className="callout callout-danger mt-3" role="alert" data-testid="picture-error"><Icon name="alert" /><span>{phase.message}</span></p>
          )}
        </div>
      )}
    </section>
  );
}

/** Position the picture in the card's 4:3 frame: drag to move, slider (or arrow keys) to zoom. */
function CropPanel({ pic, phase, needsSignature, perWallet, onUpload, onCancel }: {
  pic: LoadedPicture;
  phase: Phase;
  needsSignature: boolean;
  perWallet: number;
  onUpload: (crop: Crop) => void;
  onCancel: () => void;
}) {
  const [crop, setCrop] = useState<Crop>({ zoom: 1, x: 0.5, y: 0.5 });
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const busy = phase.kind === "signing" || phase.kind === "uploading";

  // Cover scale: the picture always fills the frame; zoom multiplies it.
  const frameAspect = OUTPUT.width / OUTPUT.height;
  const picAspect = pic.width / pic.height;
  const baseW = picAspect > frameAspect ? (picAspect / frameAspect) * 100 : 100; // % of frame width
  const baseH = picAspect > frameAspect ? 100 : (frameAspect / picAspect) * 100;
  const w = baseW * crop.zoom;
  const h = baseH * crop.zoom;
  const left = -(w - 100) * crop.x;
  const top = -(h - 100) * crop.y;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));

  function move(dxPx: number, dyPx: number) {
    const el = frame.current;
    if (!el) return;
    const fw = el.clientWidth;
    const fh = el.clientHeight;
    setCrop((c) => {
      const spanX = ((baseW * c.zoom - 100) / 100) * fw;
      const spanY = ((baseH * c.zoom - 100) / 100) * fh;
      return { ...c, x: spanX > 0 ? clamp(c.x - dxPx / spanX) : 0.5, y: spanY > 0 ? clamp(c.y - dyPx / spanY) : 0.5 };
    });
  }

  return (
    <div className="panel panel-pad" data-testid="picture-crop" aria-busy={busy}>
      <div
        ref={frame}
        tabIndex={busy ? -1 : 0}
        role="application"
        aria-label="Picture position. Drag, or use the arrow keys to move and + or − to zoom."
        className="relative aspect-[4/3] w-full max-w-[420px] cursor-grab touch-none select-none overflow-hidden rounded-[16px] active:cursor-grabbing"
        style={{ boxShadow: "inset 0 0 0 1px var(--line)", background: "var(--jebi-surface-2)" }}
        onPointerDown={(e) => {
          if (busy) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, cx: crop.x, cy: crop.y };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          move(e.clientX - d.x, e.clientY - d.y);
          drag.current = { ...d, x: e.clientX, y: e.clientY };
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onKeyDown={(e) => {
          if (busy) return;
          const step = e.shiftKey ? 40 : 12;
          if (e.key === "ArrowLeft") move(step, 0);
          else if (e.key === "ArrowRight") move(-step, 0);
          else if (e.key === "ArrowUp") move(0, step);
          else if (e.key === "ArrowDown") move(0, -step);
          else if (e.key === "+" || e.key === "=") setCrop((c) => ({ ...c, zoom: Math.min(3, c.zoom + 0.1) }));
          else if (e.key === "-") setCrop((c) => ({ ...c, zoom: Math.max(1, c.zoom - 0.1) }));
          else return;
          e.preventDefault();
        }}
      >
        <img
          src={pic.url}
          alt=""
          draggable={false}
          className="pointer-events-none absolute max-w-none"
          style={{ width: `${w}%`, height: `${h}%`, left: `${left}%`, top: `${top}%` }}
        />
        {busy && <div className="skeleton absolute inset-0 !rounded-none !bg-transparent" aria-hidden="true" />}
      </div>

      <div className="mt-4 flex max-w-[420px] items-center gap-3">
        <label htmlFor="picture-zoom" className="text-[13px] text-text-muted">Zoom</label>
        <input
          id="picture-zoom"
          type="range"
          min={1}
          max={3}
          step={0.01}
          value={crop.zoom}
          disabled={busy}
          onChange={(e) => setCrop((c) => ({ ...c, zoom: Number(e.target.value) }))}
          className="flex-1 accent-[var(--jebi-text)]"
        />
      </div>

      {phase.kind === "error" ? (
        <p className="callout callout-danger mt-4" role="alert" data-testid="picture-error"><Icon name="alert" /><span>{phase.message}</span></p>
      ) : needsSignature && !busy ? (
        <p className="callout mt-4" data-testid="picture-sign-note">
          <Icon name="info" />
          <span>
            Uploading asks your wallet for one signature, good for a day. It proves the picture is yours and
            keeps the limit of {perWallet} uploads a day per wallet. It is not a transaction and costs nothing.
          </span>
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3" aria-live="polite">
        {busy ? (
          <p className="flex flex-1 items-center gap-2 text-[14px]" data-testid="picture-busy">
            <span className="spinner" aria-hidden="true" />
            {phase.kind === "signing" ? "Confirm the signature in your wallet" : <>Uploading <span className="num text-text-subtle">{kb((phase as { bytes: number }).bytes)}</span></>}
          </p>
        ) : (
          <button type="button" className="btn btn-quiet" onClick={() => onUpload(crop)} data-testid="picture-use">
            {phase.kind === "error" ? "Try again" : "Use this picture"}
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel} data-testid="picture-cancel">Cancel</button>
      </div>
      <p className="field-msg">
        The card shows it at {OUTPUT.width}×{OUTPUT.height}, re-encoded in your browser without camera or location data.
      </p>
    </div>
  );
}
