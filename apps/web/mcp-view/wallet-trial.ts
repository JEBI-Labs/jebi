/**
 * TRIAL: can a wallet be opened from inside a chat app's card, without going to jebi.app? Shown by the
 * MCP tool `wallet_test` (src/lib/mcp/wallet-trial.ts), which exists only while
 * JEBI_WALLETCONNECT_PROJECT_ID is set. It connects, asks for one signature over a fixed sentence, and
 * says what worked. It never builds or sends a transaction, and keeps nothing: the connection lives in
 * this window's memory. Bundled by scripts/build-mcp-view.mjs into public/mcp/wallet-trial.js.
 */
import { SignClient } from "@walletconnect/sign-client";
import QRCode from "qrcode";

const GIWA = "eip155:91342", SEPOLIA = "eip155:11155111";
const MESSAGE = "JEBI wallet test. Signing this does nothing and costs nothing.";
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const root = document.documentElement;
type State = "wait" | "yes" | "no";

function row(id: string, state: State, text: string) {
  $(id).dataset.state = state;
  $(id).querySelector("dd")!.textContent = text;
}
const reason = (e: unknown) => String((e as { message?: unknown })?.message ?? e).slice(0, 140);
const toHex = (s: string) => `0x${Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, "0")).join("")}`;
const within = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(what)), ms))]);

// ---- the chat app (JSON-RPC over postMessage, MCP Apps) ----
let nextId = 1;
const waiting = new Map<number, { yes: (v: unknown) => void; no: (e: Error) => void }>();
const post = (m: object) => window.parent.postMessage({ jsonrpc: "2.0", ...m }, "*");
const request = (method: string, params: unknown) => new Promise<unknown>((yes, no) => { const id = nextId++; waiting.set(id, { yes, no }); post({ id, method, params }); });
function theme(c: { theme?: string } | undefined) { if (c?.theme === "light" || c?.theme === "dark") root.dataset.theme = c.theme; }
window.addEventListener("message", (e) => {
  if (e.source !== window.parent || e.data?.jsonrpc !== "2.0") return;
  const m = e.data as { id?: number; method?: string; params?: { theme?: string }; result?: unknown; error?: { message?: string } };
  if (!m.method) {
    const w = waiting.get(m.id!);
    if (!w) return;
    waiting.delete(m.id!);
    if (m.error) w.no(new Error(m.error.message ?? "refused")); else w.yes(m.result);
  } else if (m.id !== undefined) {
    post(m.method === "ping" || m.method === "ui/resource-teardown" ? { id: m.id, result: {} } : { id: m.id, error: { code: -32601, message: "Method not found" } });
  } else if (m.method === "ui/notifications/host-context-changed") theme(m.params);
});
const size = () => post({ method: "ui/notifications/size-changed", params: { width: document.body.scrollWidth, height: Math.ceil($("app").getBoundingClientRect().height) + 4 } });
void request("ui/initialize", { protocolVersion: "2026-01-26", appInfo: { name: "jebi-wallet-test", version: "1.0.0" }, appCapabilities: { availableDisplayModes: ["inline"] } })
  .then((r) => { theme((r as { hostContext?: { theme?: string } })?.hostContext); post({ method: "ui/notifications/initialized", params: {} }); size(); }, () => {});
new ResizeObserver(size).observe($("app"));

// ---- 1. a wallet extension that reaches into this window ----
type Provider = { request(a: { method: string; params?: unknown[] }): Promise<unknown> };
let injected: Provider | null = null;
window.addEventListener("eip6963:announceProvider", ((e: CustomEvent<{ info?: { name?: string }; provider?: Provider }>) => {
  if (injected || !e.detail?.provider) return;
  injected = e.detail.provider;
  found(e.detail.info?.name ?? "a wallet");
}) as EventListener);
function found(name: string) { row("here", "yes", `${name} is available in this window`); $("use-here").hidden = false; }
window.dispatchEvent(new Event("eip6963:requestProvider"));
setTimeout(() => {
  if (injected) return;
  injected = (window as unknown as { ethereum?: Provider }).ethereum ?? null;
  if (injected) found("A wallet"); else row("here", "no", "No extension reaches this window");
}, 1500);

$("use-here").addEventListener("click", async () => {
  try {
    const [account] = (await injected!.request({ method: "eth_requestAccounts" })) as string[];
    row("here", "wait", "Connected. Confirm the test message in your wallet");
    await injected!.request({ method: "personal_sign", params: [toHex(MESSAGE), account] });
    row("here", "yes", "The wallet opened and signed from this window");
  } catch (e) { row("here", "no", reason(e)); }
});

// ---- 2. WalletConnect: a relay carries encrypted messages between this window and the wallet app ----
const memory = new Map<string, unknown>();
const storage = {
  getKeys: async () => [...memory.keys()], getEntries: async () => [...memory.entries()] as [string, never][],
  getItem: async <T,>(k: string) => memory.get(k) as T | undefined, setItem: async (k: string, v: unknown) => { memory.set(k, v); }, removeItem: async (k: string) => { memory.delete(k); },
};
// Set by the banner in scripts/build-mcp-view.mjs.
if ((window as unknown as { jebiStorage?: boolean }).jebiStorage) row("store", "yes", "Possible: this window can keep a connection");
else row("store", "no", "Not here: you would connect again in each chat");

const projectId = $("app").dataset.project!;
async function start() {
  $("start").hidden = true;
  row("relay", "wait", "Connecting…");
  const client = await within(SignClient.init({
    projectId, storage: storage as never, telemetryEnabled: false, logger: "silent",
    metadata: { name: "JEBI wallet test", description: "Tests opening a wallet from a chat", url: "https://jebi.app", icons: ["https://jebi.app/card-icon.png"] },
  }), 20_000, "No answer from the relay");
  const chains = [GIWA, SEPOLIA];
  const { uri, approval } = await within(client.connect({
    optionalNamespaces: { eip155: { chains, methods: ["eth_sendTransaction", "personal_sign", "eth_signTypedData_v4"], events: ["accountsChanged", "chainChanged"] } },
  }), 20_000, "The relay did not answer. The chat app may block it");
  if (!uri) throw new Error("no pairing link");
  row("relay", "yes", "This chat app allows the connection");
  row("wallet", "wait", "Scan the code, or open your wallet on this phone");
  const box = $("qr") as HTMLCanvasElement;
  await QRCode.toCanvas(box, uri, { width: 232, margin: 2, errorCorrectionLevel: "M" });
  $("pair").hidden = false;
  $("open-metamask").onclick = () => void request("ui/open-link", { url: `https://metamask.app.link/wc?uri=${encodeURIComponent(uri)}` })
    .then((r) => { if ((r as { isError?: boolean })?.isError) row("wallet", "no", "The chat app did not open the wallet link"); }, () => row("wallet", "no", "The chat app did not open the wallet link"));
  $("copy").onclick = async () => {
    try { await navigator.clipboard.writeText(uri); $("copy").textContent = "Copied"; } catch { ($("uri") as HTMLTextAreaElement).value = uri; $("uri").hidden = false; ($("uri") as HTMLTextAreaElement).select(); }
  };
  const session = await approval();
  $("pair").hidden = true; $("uri").hidden = true;
  const accounts = session.namespaces.eip155?.accounts ?? [];
  const account = accounts.find((a) => a.startsWith(`${GIWA}:`)) ?? accounts[0];
  row("wallet", "yes", `Connected to ${session.peer.metadata.name || "a wallet"}`);
  const giwa = accounts.some((a) => a.startsWith(`${GIWA}:`));
  row("giwa", giwa ? "yes" : "no", giwa ? "The wallet accepts GIWA Sepolia" : "The wallet did not offer GIWA Sepolia. Add the network in the wallet and try again");
  if (!account) throw new Error("the wallet shared no account");
  const [ns, id, address] = account.split(":");
  const sign = $("sign") as HTMLButtonElement;
  sign.hidden = false;
  sign.onclick = async () => {
    sign.disabled = true;
    row("prompt", "wait", "Confirm the test message in your wallet");
    try {
      await client.request({ topic: session.topic, chainId: `${ns}:${id}`, request: { method: "personal_sign", params: [toHex(MESSAGE), address] } });
      row("prompt", "yes", "The wallet opened from this chat and signed");
      sign.hidden = true;
    } catch (e) { row("prompt", "no", reason(e)); sign.disabled = false; }
  };
  client.on("session_delete", () => { row("wallet", "no", "The wallet disconnected"); sign.hidden = true; });
}
$("start").addEventListener("click", () => start().catch((e) => {
  const at = $("relay").dataset.state === "yes" ? "wallet" : "relay";
  row(at, "no", reason(e));
  $("pair").hidden = true;
  $("start").hidden = false;
  $("start").textContent = "Try again";
}));
row("script", "yes", "The test loaded");
($("start") as HTMLButtonElement).disabled = false;
