"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./Icon";

export interface ToastInput {
  title: string;
  body?: React.ReactNode;
  tone?: "neutral" | "success" | "warn" | "error" | "points";
  /** e.g. { label: "Retry", onClick } on an error. */
  action?: { label: string; onClick: () => void };
  /** ms; errors with an action stay until dismissed. */
  duration?: number;
}

interface ToastItem extends ToastInput { id: number; leaving?: boolean }

const ICONS: Record<NonNullable<ToastInput["tone"]>, IconName> = { neutral: "info", success: "check", warn: "warn", error: "alert", points: "seed" };
const LEAVE_MS = 200;

const Ctx = createContext<(t: ToastInput) => void>(() => {});

export function useToast() {
  return useContext(Ctx);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const region = useRef<HTMLDivElement>(null);

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    window.setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), LEAVE_MS);
  }, []);

  const push = useCallback((t: ToastInput) => {
    seq.current += 1;
    const id = seq.current;
    // The same plain notice again (Copy pressed twice) replaces the one on screen instead of piling up.
    setItems((list) => [...list.filter((x) => !(x.title === t.title && x.tone === t.tone && typeof t.body !== "object" && x.body === t.body)).slice(-3), { ...t, id }]);
  }, []);

  // In the top layer while it holds anything, and above a dialog that opened after it.
  const latest = items.at(-1)?.id;
  useEffect(() => {
    const el = region.current;
    if (!el?.showPopover) return;
    const shown = el.matches(":popover-open");
    if (latest === undefined) { if (shown) el.hidePopover(); return; }
    if (shown && document.querySelector("dialog[open]")) el.hidePopover();
    if (!el.matches(":popover-open")) el.showPopover();
  }, [latest]);

  return (
    <Ctx.Provider value={push}>
      {children}
      <div ref={region} className="toasts" role="region" aria-label="Notifications" popover="manual">
        {items.map((t) => <Toast key={t.id} t={t} onDismiss={dismiss} />)}
      </div>
    </Ctx.Provider>
  );
}

function Toast({ t, onDismiss }: { t: ToastItem; onDismiss: (id: number) => void }) {
  const tone = t.tone ?? "neutral";
  const life = t.duration ?? (tone === "error" && t.action ? 0 : tone === "error" ? 7000 : 4000);
  // Reading or reaching for a notice stops its clock; the line along the bottom stops with it.
  const clock = useRef<{ timer?: number; left: number; since: number }>({ left: life, since: 0 });
  const held = useRef({ hover: false, focus: false });
  const { id } = t;
  const run = useCallback(() => {
    const c = clock.current;
    if (!life || c.timer) return;
    c.since = performance.now();
    c.timer = window.setTimeout(() => onDismiss(id), c.left);
  }, [id, life, onDismiss]);
  const stop = useCallback(() => {
    const c = clock.current;
    if (!c.timer) return;
    window.clearTimeout(c.timer);
    c.timer = undefined;
    c.left = Math.max(0, c.left - (performance.now() - c.since));
  }, []);
  useEffect(() => { run(); return stop; }, [run, stop]);
  const hold = (what: "hover" | "focus", on: boolean) => {
    held.current[what] = on;
    if (held.current.hover || held.current.focus) stop(); else run();
  };
  return (
    <div
      className="toast" data-tone={tone} data-leaving={t.leaving} role={tone === "error" ? "alert" : "status"} data-testid="toast"
      onPointerEnter={(e) => { if (e.pointerType === "mouse") hold("hover", true); }}
      onPointerLeave={() => hold("hover", false)}
      onFocus={() => hold("focus", true)}
      onBlur={() => hold("focus", false)}
    >
      <Icon name={ICONS[tone]} />
      <div className="toast-body">
        <strong className="font-medium">{t.title}</strong>
        {t.body && <p>{t.body}</p>}
      </div>
      {t.action && (
        <button type="button" className="toast-action" onClick={() => { t.action!.onClick(); onDismiss(t.id); }}>
          {t.action.label}
        </button>
      )}
      <button type="button" className="toast-close" onClick={() => onDismiss(t.id)} aria-label="Dismiss">
        <Icon name="close" size={14} />
      </button>
      {life > 0 && !t.leaving && <span className="toast-life" style={{ "--life": `${life}ms` } as React.CSSProperties} aria-hidden="true" />}
    </div>
  );
}
