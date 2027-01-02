"use client";

import { useRef, useState } from "react";
import { Icon } from "./ui/Icon";
import { useToast } from "./ui/Toast";

/** Copies a value, confirms in place (icon + label) and with a toast. */
export function CopyButton({
  value, label = "Copy link", className = "btn btn-quiet btn-sm", toastTitle = "Link copied", iconOnly = false,
}: {
  value: string;
  label?: string;
  className?: string;
  toastTitle?: string;
  iconOnly?: boolean;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const toast = useToast();
  const reset = useRef<number | undefined>(undefined);
  async function copy(e: React.MouseEvent<HTMLButtonElement>) {
    // "Copied" is shorter than the label: keep the width, so the button beside it stays put.
    e.currentTarget.style.minWidth = `${e.currentTarget.offsetWidth}px`;
    window.clearTimeout(reset.current); // pressed again: the newest result stays its full time
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
      toast({ title: toastTitle, tone: "success" });
    } catch {
      setStatus("failed");
      toast({ title: "Could not copy", body: "Select the text and copy it by hand.", tone: "error" });
    }
    reset.current = window.setTimeout(() => setStatus("idle"), 1800);
  }
  return (
    <button type="button" onClick={copy} className={className} aria-label={iconOnly ? label : undefined} data-copied={status === "copied"} data-failed={status === "failed" || undefined}>
      <Icon name={status === "copied" ? "check" : "copy"} />
      {!iconOnly && <span>{status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : label}</span>}
    </button>
  );
}
