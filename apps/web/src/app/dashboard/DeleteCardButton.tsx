"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useSignTypedData } from "wagmi";
import { CARD_DELETE_NOTICE, cardDeleteTypedData } from "@jebi/core";
import { Dialog } from "../_components/ui/Dialog";
import { Icon } from "../_components/ui/Icon";
import { useToast } from "../_components/ui/Toast";
import { useMounted } from "../_lib/hooks";

/**
 * Delete one of your cards: a confirm dialog, then a DeleteCard signature (no gas) and
 * DELETE /api/blinks/{shortId}. Shown only on your own dashboard. The dialog is portalled to <body>:
 * the button sits in a table cell whose nowrap and right alignment would otherwise leak into it.
 */
export function DeleteCardButton({ shortId, title, creator, onDeleted, compact }: {
  shortId: string;
  title: string;
  creator: string;
  onDeleted: (shortId: string) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<false | "sign" | "delete">(false);
  const [error, setError] = useState<string | null>(null);
  const { signTypedDataAsync } = useSignTypedData();
  const toast = useToast();
  const mounted = useMounted();
  const close = () => { if (!busy) { setOpen(false); setError(null); } };

  const confirm = async () => {
    setBusy("sign");
    setError(null);
    try {
      const issuedAt = Math.floor(Date.now() / 1000);
      let signature: `0x${string}`;
      try {
        signature = await signTypedDataAsync(cardDeleteTypedData({ shortId, creator, issuedAt }));
      } catch {
        setError(`${CARD_DELETE_NOTICE} The card was not deleted because the wallet did not sign.`);
        return;
      }
      setBusy("delete");
      const res = await fetch(`/api/blinks/${shortId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ issuedAt, signature }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body?.error ?? `The card could not be deleted (${res.status}).`);
        return;
      }
      setOpen(false);
      onDeleted(shortId);
      toast({ title: "Card deleted", body: title, tone: "success" });
    } catch {
      setError("The server did not answer, so the card may or may not be deleted. Reload the page to check.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={compact ? "btn btn-ghost btn-icon btn-sm dash-delete" : "btn btn-quiet btn-sm btn-touch flex-none"}
        aria-label={`Delete ${title}`}
        title="Delete card"
        onClick={() => setOpen(true)}
        data-testid="delete-card"
      >
        <Icon name="trash" />{!compact && <span>Delete</span>}
      </button>
      {mounted && createPortal(<Dialog open={open} onClose={close} title="Delete this card?" labelledBy={`delete-${shortId}-title`}>
        <p className="mt-3 text-[15px] leading-6 text-text-muted">
          <span className="text-text">{title}</span> will stop running, leave Explore and your dashboard, and its link will say it was deleted. This cannot be undone.
        </p>
        <ul className="mt-3 list-disc pl-5 text-[14px] leading-6 text-text-muted">
          <li>The +20 MOI creation bonus for this card is withdrawn.</li>
          <li>MOI and commission already earned from its runs stay yours.</li>
          <li>Transactions already made with it stay on chain.</li>
        </ul>
        {error && <p className="callout callout-danger mt-4" role="alert"><Icon name="alert" /><span>{error}</span></p>}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-quiet btn-sm btn-touch" onClick={close} disabled={!!busy}>Keep card</button>
          <button type="button" className="btn btn-light btn-sm btn-touch" onClick={confirm} aria-busy={!!busy} disabled={!!busy} data-testid="confirm-delete">
            {busy && <span className="spinner" aria-hidden="true" />}
            {busy === "sign" ? "Sign in your wallet…" : busy ? "Deleting…" : "Delete card"}
          </button>
        </div>
      </Dialog>, document.body)}
    </>
  );
}
