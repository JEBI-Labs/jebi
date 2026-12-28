"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useConfig } from "wagmi";
import { getPublicClient } from "wagmi/actions";
import { CHAIN_ID, ENTRY_POINT_ABI, ENTRY_POINT_V09, type CallGetResponse } from "@jebi/core";
import { browserDevice, passkeysSupported } from "../../_lib/passkey/device";
import { inAppBrowser, openInBrowserLink } from "../../_lib/passkey/environment";
import { createPasskeyFlow, type ChainReads } from "../../_lib/passkey/flow";
import { sponsorService } from "../../_lib/passkey/service";
import { passkeyStore } from "../../_lib/passkey/store";
import { Dialog } from "../../_components/ui/Dialog";
import { PasskeyView, titleOf, type ViewState } from "./PasskeyView";

export interface PasskeySheetProps {
  open: boolean;
  onClose: () => void;
  meta: CallGetResponse;
  shortId: string;
  rpId: string;
  /** A run of this card went through (not one left over from another card). */
  onDone?: (opHash: string) => void;
}

/** What this browser rules out before anything else. */
function browserProblem(): ViewState | null {
  const url = window.location.href;
  const app = inAppBrowser(navigator.userAgent);
  if (app) return { at: "in-app", app, url, openLink: openInBrowserLink(url, navigator.userAgent) };
  return passkeysSupported() ? null : { at: "unsupported", url };
}

/** The passkey dialog of a card: wires the flow (_lib/passkey/flow.ts) to this browser and draws it. */
export function PasskeySheet({ open, onClose, meta, shortId, rpId, onDone }: PasskeySheetProps) {
  const config = useConfig();
  const [problem] = useState(browserProblem);
  const [flow] = useState(() => {
    const client = () => {
      const c = getPublicClient(config, { chainId: CHAIN_ID });
      if (!c) throw new Error("no RPC");
      return c;
    };
    const chain: ChainReads = {
      deployed: async (address) => ((await client().getCode({ address })) ?? "0x") !== "0x",
      nonce: (sender) => client().readContract({ address: ENTRY_POINT_V09, abi: ENTRY_POINT_ABI, functionName: "getNonce", args: [sender, 0n] }),
      time: async () => Number((await client().getBlock({ blockTag: "latest" })).timestamp),
    };
    return createPasskeyFlow({
      meta, card: shortId, rpId, origin: window.location.origin, device: browserDevice(rpId), service: sponsorService(), store: passkeyStore(rpId), chain,
    });
  });
  const running = useSyncExternalStore(flow.subscribe, () => flow.state, () => flow.state);
  const state: ViewState = problem ?? running;

  useEffect(() => {
    if (problem || !open) return;
    void flow.open();
    return () => flow.close();
  }, [flow, open, problem]);

  const doneOp = state.at === "done" && !state.other ? state.opHash : null;
  useEffect(() => {
    if (doneOp) onDone?.(doneOp);
  }, [doneOp, onDone]);

  // The button that was pressed is gone in the next state: keep the keyboard and the screen reader here.
  const body = useRef<HTMLDivElement>(null);
  const at = state.at;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (open) body.current?.focus({ preventScroll: true });
  }, [at, open]);

  const actions = useMemo(() => ({
    onCreate: () => void flow.create(), onFind: () => void flow.find(), onAgain: () => void flow.again(), onRun: () => void flow.run(),
    onSwitch: () => flow.switchPasskey(), onRecheck: () => void flow.recheck(), onRestart: () => void flow.open(), onDismiss: () => void flow.dismiss(), onClose,
  }), [flow, onClose]);

  return (
    <Dialog open={open} onClose={onClose} title={titleOf(state)} labelledBy="passkey-title">
      <div ref={body} tabIndex={-1} className="pk" data-testid="passkey-sheet" data-state={at}>
        <PasskeyView state={state} meta={meta} actions={actions} />
      </div>
    </Dialog>
  );
}
