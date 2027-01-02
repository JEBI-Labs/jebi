"use client";

import { useEffect, useRef } from "react";
import { Icon } from "./Icon";

/** A little over the leave animation (motion.css): the dialog closes even if the animation never ends. */
const LEAVE_MS = 220;

/**
 * Modal dialog on the native <dialog>: showModal() gives the focus trap, Esc and an inert page;
 * we add scroll lock, click-outside and the enter and leave motion. On phones it is a bottom sheet.
 */
export function Dialog({
  open, onClose, title, children, labelledBy = "dialog-title", className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  labelledBy?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    document.documentElement.classList.toggle("scroll-locked", open);
    const unlock = () => document.documentElement.classList.remove("scroll-locked");
    if (open) {
      delete el.dataset.closing; // reopened while it was leaving
      if (!el.open) el.showModal();
      return unlock;
    }
    if (!el.open) return unlock;
    const close = () => { delete el.dataset.closing; el.close(); };
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      close();
      return unlock;
    }
    el.dataset.closing = "true";
    const timer = window.setTimeout(close, LEAVE_MS);
    return () => { window.clearTimeout(timer); unlock(); };
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={className ? `dialog ${className}` : "dialog"}
      aria-labelledby={labelledBy}
      // Esc goes through onClose like every other way out, so it leaves with the same motion.
      onCancel={(e) => {
        if (e.target !== ref.current) return;
        e.preventDefault();
        onClose();
      }}
      onClose={() => {
        // Closed by the browser itself (a second Esc): tell the owner. Our own close() already did.
        if (open) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id={labelledBy} className="h-section" style={{ fontSize: 24 }}>{title}</h2>
          <button type="button" className="btn btn-ghost btn-icon btn-sm -mr-2 -mt-1" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
