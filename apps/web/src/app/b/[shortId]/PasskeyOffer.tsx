"use client";

import { useState, type ComponentType } from "react";
import { useAccount } from "wagmi";
import type { CallGetResponse } from "@jebi/core";
import { hostMatches } from "../../_lib/passkey/environment";
import type { PasskeyOfferInfo } from "../../_lib/passkey/offer";
import { useMounted } from "../../_lib/hooks";
import type { PasskeySheetProps } from "./PasskeySheet";

/**
 * Under the card, for a visitor with no wallet connected: run it with a passkey, or a plain line
 * saying that this card needs a wallet. All the passkey code loads on the press, not with the page.
 */
export function PasskeyOffer({ offer, meta, shortId, onDone }: { offer: PasskeyOfferInfo; meta: CallGetResponse; shortId: string; onDone?: (opHash: string) => void }) {
  const { status } = useAccount();
  const mounted = useMounted();
  const [Sheet, setSheet] = useState<ComponentType<PasskeySheetProps> | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  // A sheet already open stays, whatever a wallet extension does meanwhile.
  if (!Sheet && (status === "connected" || status === "reconnecting" || (mounted && !hostMatches(window.location.hostname, offer.rpId)))) return null;
  if (!offer.runnable) return <p className="cp-passkey-note" data-testid="passkey-needs-wallet">This card needs a wallet. A passkey can only run cards with a single free call.</p>;

  async function start() {
    setFailed(false);
    if (!Sheet) {
      setLoading(true);
      try {
        const m = await import("./PasskeySheet");
        setSheet(() => m.PasskeySheet);
      } catch {
        setFailed(true);
        return;
      } finally {
        setLoading(false);
      }
    }
    setOpen(true);
  }

  return (
    <div className="cp-passkey" data-testid="passkey-offer">
      <button type="button" className="btn btn-quiet btn-block" onClick={start} disabled={loading} aria-busy={loading} aria-haspopup="dialog" data-testid="passkey-open">
        {loading && <span className="spinner" aria-hidden="true" />}
        Continue with a passkey
      </button>
      <p className="cp-passkey-note" role={failed ? "alert" : undefined}>
        {failed ? "This did not load. Check your connection and try again." : "No wallet needed. JEBI pays the gas."}
      </p>
      {Sheet && <Sheet open={open} onClose={() => setOpen(false)} meta={meta} shortId={shortId} rpId={offer.rpId} onDone={onDone} />}
    </div>
  );
}
