"use client";

import { useState } from "react";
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
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
      toast({ title: toastTitle, tone: "success" });
    } catch {
      setStatus("failed");
      toast({ title: "Could not copy", body: "Select the text and copy it by hand.", tone: "error" });
    }
    setTimeout(() => setStatus("idle"), 1800);
  }
  return (
    <button type="button" onClick={copy} className={className} aria-label={iconOnly ? label : undefined} data-copied={status === "copied"}>
      <Icon name={status === "copied" ? "check" : "copy"} />
      {!iconOnly && <span aria-live="polite">{status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : label}</span>}
    </button>
  );
}
