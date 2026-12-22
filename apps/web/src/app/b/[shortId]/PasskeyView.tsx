"use client";

import { decodeFunctionData, parseAbi, type AbiFunction } from "viem";
import type { CallGetResponse } from "@jebi/core";
import { cardCall } from "../../_lib/passkey/operation";
import type { PasskeyState } from "../../_lib/passkey/flow";
import { CopyButton } from "../../_components/CopyButton";
import { Icon } from "../../_components/ui/Icon";
import { explorerAddressUrl, explorerTxUrlFor, shortAddress } from "../../_lib/site";

export type ViewState =
  | PasskeyState
  | { at: "in-app"; app: string; url: string; openLink: string | null }
  | { at: "unsupported"; url: string };

export interface PasskeyActions {
  onCreate(): void; onFind(): void; onAgain(): void; onRun(): void; onSwitch(): void;
  onRecheck(): void; onRestart(): void; onDismiss(): void; onClose(): void;
}

export function titleOf(state: ViewState): string {
  switch (state.at) {
    case "in-app": return "Open in your browser";
    case "unsupported": return "No passkeys here";
    case "paused": return "Not available right now";
    case "again": return "Confirm once more";
    case "review": return "Check, then run";
    case "limit": return "Daily limit reached";
    case "waiting": return "Waiting for the result";
    case "unknown": return "Result not known yet";
    case "done": return "Done";
    case "failed": return state.txHash ? "The run failed" : "The run did not happen";
    default: return "Continue with a passkey";
  }
}

const WORKING: Record<Extract<PasskeyState, { at: "working" }>["step"], string> = {
  create: "Follow your device to create the passkey.",
  find: "Choose your JEBI passkey on your device.",
  prepare: "Preparing the run…",
  sign: "Confirm on your device to run the card.",
  send: "Sending…",
};

/** Draws one state. Everything it shows about the call comes from the call the browser derived itself. */
export function PasskeyView({ state, meta, actions: a }: { state: ViewState; meta: CallGetResponse; actions: PasskeyActions }) {
  switch (state.at) {
    case "in-app":
      return (
        <>
          <p>Passkeys do not work in the browser inside {state.app}. Open this card in your phone’s own browser, such as Safari or Chrome.</p>
          <div className="pk-actions">
            {state.openLink && <a className="btn btn-light btn-block" href={state.openLink} data-testid="passkey-open-browser">Open in browser</a>}
            <CopyButton value={state.url} className="btn btn-quiet btn-block" />
          </div>
          <p className="pk-small">{state.openLink ? "If nothing opens, copy the link and paste it there." : "Copy the link and paste it there, or use the app’s menu."}</p>
        </>
      );
    case "unsupported":
      return (
        <>
          <p>This browser does not support passkeys. Open the card in a current version of Safari, Chrome, Edge or Firefox, or run it with a wallet.</p>
          <div className="pk-actions"><CopyButton value={state.url} className="btn btn-quiet btn-block" /></div>
        </>
      );
    case "checking":
      return <Busy>Checking…</Busy>;
    case "working":
      return (
        <>
          <Busy>{WORKING[state.step]}</Busy>
          {state.account && <Account value={state.account} />}
        </>
      );
    case "paused":
      return (
        <>
          <p role="alert">{state.message}</p>
          <div className="pk-actions"><button type="button" className="btn btn-quiet btn-block" onClick={a.onRestart}>Try again</button></div>
        </>
      );
    case "start":
      return (
        <>
          <Note>{state.note}</Note>
          <p>Run this card with your fingerprint, face or screen lock. JEBI pays the gas.</p>
          <ul className="pk-facts">
            <li>You get a new, separate account on the GIWA Sepolia testnet. It is not linked to any wallet you have.</li>
            <li>The passkey is the only way into the account. If you lose the passkey, you lose the account.</li>
            <li>Runs with a passkey do not earn points.</li>
          </ul>
          <div className="pk-actions">
            <button type="button" className="btn btn-light btn-block" onClick={a.onCreate} data-testid="passkey-create">Create a passkey</button>
            <button type="button" className="btn btn-quiet btn-block" onClick={a.onFind} data-testid="passkey-find">Use a passkey I have</button>
          </div>
          <p className="pk-small">Your device asks twice: once for the passkey, then once to run the card.</p>
        </>
      );
    case "again":
      return (
        <>
          <Note>{state.note}</Note>
          <p>One more confirmation finds the account that belongs to this passkey. Nothing is sent.</p>
          <div className="pk-actions">
            <button type="button" className="btn btn-light btn-block" onClick={a.onAgain} data-testid="passkey-again">Confirm once more</button>
            <button type="button" className="btn btn-ghost btn-block" onClick={a.onSwitch}>Back</button>
          </div>
        </>
      );
    case "review":
      return (
        <>
          <Note>{state.note}</Note>
          <CallRows meta={meta} account={state.account} />
          <Account value={state.account} isNew={state.isNew} />
          <ul className="pk-facts">
            <li>This is a separate testnet account, not linked to any other wallet.</li>
            <li>If you lose the passkey, you lose the account.</li>
            <li>This run does not earn points.</li>
          </ul>
          <div className="pk-actions">
            <button type="button" className="btn btn-light btn-block" onClick={a.onRun} data-testid="passkey-run">Run with passkey</button>
            <button type="button" className="btn btn-ghost btn-block" onClick={a.onSwitch}>Use another passkey</button>
          </div>
        </>
      );
    case "limit":
      return (
        <>
          <p role="alert">{state.message} Nothing was sent. Your passkey and its account stay as they are, so you can try again tomorrow.</p>
          <Account value={state.account} />
          <div className="pk-actions"><button type="button" className="btn btn-quiet btn-block" onClick={a.onClose}>Close</button></div>
        </>
      );
    case "waiting":
      return (
        <>
          <Busy>{state.other ? "Your last run, on another card, has no result yet." : "The run was sent. The result usually takes a few seconds."}</Busy>
          <Account value={state.account} />
          <p className="pk-small">You can close this. The card will not run twice.</p>
        </>
      );
    case "unknown":
      return (
        <>
          <p role="alert">
            {state.over
              ? "This account has moved on since that run, so it will not happen any more. It may have gone through before: see the account in the explorer."
              : `${state.other ? "Your last run, on another card," : "The run"} was sent, but its result is not known yet. It may still go through, so it is not sent again.`}
          </p>
          <Account value={state.account} />
          <div className="pk-actions">
            {state.over
              ? <button type="button" className="btn btn-light btn-block" onClick={a.onDismiss} data-testid="passkey-dismiss">Continue</button>
              : <button type="button" className="btn btn-light btn-block" onClick={a.onRecheck} data-testid="passkey-recheck">Check again</button>}
          </div>
        </>
      );
    case "done":
      return (
        <>
          <p role="status">{state.other ? "Your last run, on another card, went through." : `${meta.title} ran. JEBI paid the gas.`}</p>
          <Account value={state.account} />
          <div className="pk-actions">
            <a className="btn btn-light btn-block" href={explorerTxUrlFor(state.txHash)} target="_blank" rel="noopener noreferrer" data-testid="passkey-tx">
              See it in the explorer <Icon name="open" size={14} />
            </a>
            {state.other
              ? <button type="button" className="btn btn-quiet btn-block" onClick={a.onRestart}>Go on with this card</button>
              : <button type="button" className="btn btn-quiet btn-block" onClick={a.onClose}>Close</button>}
          </div>
        </>
      );
    case "failed":
      return (
        <>
          <p role="alert">{state.message}</p>
          <Account value={state.account} />
          <div className="pk-actions">
            <button type="button" className="btn btn-light btn-block" onClick={a.onRestart} data-testid="passkey-restart">Start again</button>
            {state.txHash && (
              <a className="btn btn-quiet btn-block" href={explorerTxUrlFor(state.txHash)} target="_blank" rel="noopener noreferrer">
                See it in the explorer <Icon name="open" size={14} />
              </a>
            )}
          </div>
        </>
      );
  }
}

function Busy({ children }: { children: React.ReactNode }) {
  return <p className="pk-busy" role="status"><span className="spinner" aria-hidden="true" /><span>{children}</span></p>;
}

function Note({ children }: { children?: string }) {
  return children ? <p className="callout" role="alert" data-testid="passkey-note"><Icon name="info" /><span>{children}</span></p> : null;
}

function Account({ value, isNew }: { value: string; isNew?: boolean }) {
  return (
    <div className="pk-account" data-testid="passkey-account">
      <span className="text-text-subtle">{isNew ? "Your new account, created by this run" : "Your account"}</span>
      <a className="num" href={explorerAddressUrl(value)} target="_blank" rel="noopener noreferrer">{value}</a>
    </div>
  );
}

function CallRows({ meta, account }: { meta: CallGetResponse; account: `0x${string}` }) {
  const call = cardCall(meta, account);
  if (!call) return null;
  const abi = parseAbi([call.block.abi]) as readonly [AbiFunction];
  const { functionName, args = [] } = decodeFunctionData({ abi, data: call.data }) as { functionName: string; args?: readonly unknown[] };
  const shown = args.map((v, i) => {
    const value = String(v).toLowerCase() === account.toLowerCase() ? "your account" : /^0x[0-9a-f]{40}$/i.test(String(v)) ? shortAddress(String(v)) : String(v);
    return `${abi[0].inputs[i]?.name || "value"}: ${value}`;
  });
  const rows: [string, React.ReactNode][] = [
    ["Call", `${call.block.name}, by ${call.block.project.name}`],
    ["Function", <span key="f" className="num">{functionName}({shown.join(", ")})</span>],
    ["Contract", <a key="c" className="num" href={explorerAddressUrl(call.target)} target="_blank" rel="noopener noreferrer" aria-label={`${call.target}, open in the explorer`}>{shortAddress(call.target)}</a>],
    ["You pay", "Nothing. JEBI pays the gas"],
    ["Network", "GIWA Sepolia testnet"],
  ];
  return (
    <dl className="pk-rows">
      {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}
