"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

export interface ToastInput {
  title: string;
  body?: React.ReactNode;
  tone?: "neutral" | "success" | "error" | "points";
  /** e.g. { label: "Retry", onClick } on an error. */
  action?: { label: string; onClick: () => void };
  /** ms; errors with an action stay until dismissed. */
  duration?: number;
}

interface ToastItem extends ToastInput { id: number; leaving?: boolean }

const Ctx = createContext<(t: ToastInput) => void>(() => {});

export function useToast() {
  return useContext(Ctx);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    window.setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 200);
  }, []);

  const push = useCallback((t: ToastInput) => {
    seq.current += 1;
    const id = seq.current;
    setItems((list) => [...list.slice(-3), { ...t, id }]);
    const duration = t.duration ?? (t.tone === "error" && t.action ? 0 : t.tone === "error" ? 7000 : 4000);
    if (duration > 0) timers.current.set(id, window.setTimeout(() => dismiss(id), duration));
  }, [dismiss]);

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => window.clearTimeout(t));
  }, []);

  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="toasts" role="region" aria-label="Notifications">
        {items.map((t) => (
          <div key={t.id} className="toast" data-tone={t.tone ?? "neutral"} data-leaving={t.leaving} role={t.tone === "error" ? "alert" : "status"} data-testid="toast">
            <Icon name={t.tone === "error" ? "alert" : t.tone === "points" ? "seed" : t.tone === "success" ? "check" : "info"} />
            <div className="toast-body">
              <strong className="font-medium">{t.title}</strong>
              {t.body && <p>{t.body}</p>}
            </div>
            {t.action && (
              <button type="button" className="toast-action" onClick={() => { t.action!.onClick(); dismiss(t.id); }}>
                {t.action.label}
              </button>
            )}
            <button type="button" className="toast-close" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
