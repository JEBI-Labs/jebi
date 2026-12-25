import type { Metadata } from "next";
import Link from "next/link";
import { CARD_PUBLISH_DOMAIN, CARD_PUBLISH_NOTICE, CARD_PUBLISH_TYPES, CARD_PUBLISH_WINDOW, CHAIN_ID, SPONSOR_DOMAIN_BASE, SPONSORED_CALL_TYPES } from "@jebi/core";
import { CONFIG, baseUrl } from "@/lib/server-config";
import { ApiNav, Code, TryIt } from "./ApiBits";
import { GROUPS, type Endpoint } from "./endpoints";

export const metadata: Metadata = {
  title: "API reference",
  description: "The JEBI HTTP API: card metadata and transactions, publishing, registry blocks, points, sponsored gas, images, block stats and health, with live examples.",
};

// Rate limits and the base URL come from the server's configuration; re-read every hour.
export const revalidate = 3600;

const BASE = baseUrl.replace(/\/+$/, "");
const fill = (s: string) => s.replaceAll("$BASE", BASE);

function rateText(rate: Endpoint["rate"]): string {
  const rl = CONFIG.rateLimits;
  if (rate === "none") return "No per-request limit.";
  if (rate === "health") return "30 requests per minute per IP.";
  if (rate === "images") return "Requests per IP per minute, uploads per wallet and overall per UTC day, and a short cool-down between two uploads from one wallet (see GET /api/images/config).";
  if (!rl.enabled) return "Rate limiting is off on this server.";
  const ip = (kind: "read" | "write") => `${kind === "read" ? rl.readPerMinute : rl.writePerMinute} per minute per IP`;
  switch (rate) {
    case "read": return `${ip("read")}.`;
    case "write": return `${ip("write")}.`;
    case "read+account": return `${ip("read")}, and ${rl.accountPerMinute} per minute per wallet.`;
    case "write+account": return `${ip("write")}, and ${rl.accountPerMinute} per minute per wallet.`;
    case "paymaster": return `${ip("write")}, and ${rl.accountPerMinute} per minute per sender. Daily per-wallet and global caps on signed operations.`;
    case "bundler": return `eth_chainId, eth_supportedEntryPoints and receipts: ${ip("read")}; estimates and sends: ${ip("write")}.`;
  }
}

const json = (v: unknown) => JSON.stringify(v, null, 2);

const PUBLISH_TYPED = json({
  domain: CARD_PUBLISH_DOMAIN,
  primaryType: "PublishCard",
  types: CARD_PUBLISH_TYPES,
  message: { notice: CARD_PUBLISH_NOTICE, title: "<title>", creator: "<creator, checksummed>", contentHash: "<keccak256 of the canonical content>", issuedAt: "<unix seconds>" },
});

const SPONSOR_TYPED = json({
  domain: { ...SPONSOR_DOMAIN_BASE, salt: "<call.salt from /api/sponsor/eligibility>" },
  primaryType: "SponsoredCall",
  types: SPONSORED_CALL_TYPES,
  message: { card: "<shortId>", stage: 0, account: "<signer>", target: "<call.target>", dataHash: "<call.dataHash>", nonce: "<random uint64>", deadline: "<unix seconds>" },
});

const CONTENT_HASH = `contentHash = keccak256(utf8(canonicalJson({
  template, creator: creator.toLowerCase(), title, description,
  icon: icon ?? null, params, issuedAt
})))
// canonicalJson: keys sorted, no whitespace, undefined fields dropped`;

const IMAGE_SESSION = `JEBI image session

Sign to let ${BASE} upload card pictures from this wallet for 24 hours. This is not a transaction and costs nothing.

Origin: ${BASE}
Wallet: <checksummed address>
Expires: <ISO-8601 UTC, at most 24 hours ahead>
Nonce: <32 hex characters>`;

function Badge({ method }: { method: string }) {
  return <span className="api-method" data-method={method}>{method}</span>;
}

function Table({ head, rows }: { head: [string, string, string?]; rows: string[][] }) {
  return (
    <div className="api-table-wrap">
      <table className="api-table">
        <thead><tr>{head.filter(Boolean).map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={j === 0 ? "num text-text" : j === 1 && r.length === 3 ? "text-text-subtle" : undefined}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EndpointSection({ e }: { e: Endpoint }) {
  return (
    <section id={e.id} aria-labelledby={`${e.id}-t`} className="api-endpoint">
      <div className="flex flex-wrap items-center gap-3">
        <Badge method={e.method} />
        <code className="api-path">{e.path}</code>
        <a href={`#${e.id}`} className="api-anchor" aria-label={`Link to ${e.title}`}>#</a>
      </div>
      <h3 id={`${e.id}-t`} className="h-item mt-3 text-[19px]">{e.title}</h3>
      <p className="mt-1 text-text-muted">{e.summary}</p>
      {e.availability && <p className="callout mt-4">{e.availability}</p>}

      {e.params && (<><h4 className="api-h4">Parameters</h4><Table head={["Name", "In", "Meaning"]} rows={e.params.map((p) => [p.name, p.type, p.note])} /></>)}
      {e.body && (<><h4 className="api-h4">Body</h4><Table head={["Field", "Type", "Meaning"]} rows={e.body.map((p) => [p.name, p.type, p.note])} /></>)}

      <h4 className="api-h4">Example</h4>
      <Code code={fill(e.curl)} label="curl" />
      <div className="mt-3"><Code code={fill(e.response)} label="Response" /></div>
      {e.responseNotes && (
        <ul className="api-notes">{e.responseNotes.map((n) => <li key={n}>{n}</li>)}</ul>
      )}
      {e.tryIt && <div className="mt-4"><TryIt path={e.tryIt} /></div>}

      <h4 className="api-h4">Errors</h4>
      <Table head={["Status", "When"]} rows={e.errors.map((x) => [x.status, x.when])} />
      <p className="mt-3 text-[14px] text-text-subtle"><span className="text-text-muted">Rate limit:</span> {rateText(e.rate)}</p>
    </section>
  );
}

export default function ApiReferencePage() {
  const nav = [
    { id: "basics", title: "Basics", children: [] as Array<{ id: string; title: string; method: string }> },
    ...GROUPS.map((g) => ({ id: g.id, title: g.title, children: g.endpoints.map((e) => ({ id: e.id, title: e.title, method: e.method })) })),
    { id: "typed-data", title: "Typed data", children: [] },
  ];
  return (
    <div className="container-page page">
      <div className="grid gap-x-14 lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside className="lg:pt-1">
          <ApiNav items={nav} />
        </aside>

        <div className="min-w-0 max-w-[860px]">
          <header className="pb-8">
            <p className="meta"><span><Link className="hover:text-text" href="/guide">Docs</Link></span><span>API reference</span></p>
            <h1 className="h-page mt-3">API reference</h1>
            <p className="lede mt-3">
              The HTTP API behind the card site and the X extension. Everything here is public: reading needs no
              key, and anything that changes state is authorised by a wallet signature.
            </p>
          </header>

          <section id="basics" aria-labelledby="basics-t" className="api-group">
            <h2 id="basics-t" className="h-section">Basics</h2>
            <ul className="api-basics">
              <li><b>Base URL.</b> The API is served by the site itself: <code className="num">{BASE}</code>. Every path below is relative to it.</li>
              <li><b>Format.</b> JSON in and out (<code className="num">Content-Type: application/json</code>), except image uploads. Errors are <code className="num">{"{ \"error\": \"…\" }"}</code> with a 4xx or 5xx status; messages are written to be shown to people.</li>
              <li><b>CORS.</b> JSON endpoints answer any origin (<code className="num">Access-Control-Allow-Origin: *</code>, methods GET, POST, OPTIONS, header Content-Type). No cookies or credentials are used. Image uploads are same-origin only.</li>
              <li><b>Limits.</b> Rate limits are per IP (and per wallet for writes), in memory per server instance; a 429 carries <code className="num">Retry-After</code>. JSON bodies above {Math.round(CONFIG.maxBodyBytes / 1024)} KB are refused with 413.</li>
              <li><b>Chain.</b> GIWA Sepolia, chain id <span className="num">{CHAIN_ID}</span>. Amounts in wei travel as decimal strings.</li>
              <li><b>Configuration.</b> Sponsored gas, the paymaster and the bundler exist only when this server is configured for them; <a className="link" href="#health">GET /api/health</a> lists which are on.</li>
            </ul>
          </section>

          {GROUPS.map((g) => (
            <section key={g.id} id={g.id} aria-labelledby={`${g.id}-t`} className="api-group">
              <h2 id={`${g.id}-t`} className="h-section">{g.title}</h2>
              <p className="mt-3 max-w-2xl text-text-muted">{g.intro}</p>
              {g.endpoints.map((e) => <EndpointSection key={e.id} e={e} />)}
            </section>
          ))}

          <section id="typed-data" aria-labelledby="typed-data-t" className="api-group">
            <h2 id="typed-data-t" className="h-section">Typed data</h2>
            <p className="mt-3 max-w-2xl text-text-muted">What a client asks the wallet to sign. None of these is a transaction and none costs gas.</p>

            <h3 className="h-item mt-8 text-[19px]">PublishCard (EIP-712)</h3>
            <p className="mt-1 text-text-muted">
              Signed by the creator to publish a card (POST /api/blinks) or to sign a legacy card. <span className="num">issuedAt</span> must
              be within {CARD_PUBLISH_WINDOW.past / 60} minutes before and {CARD_PUBLISH_WINDOW.future / 60} minutes after the server&apos;s clock.
              Smart accounts are checked on chain (ERC-1271).
            </p>
            <div className="mt-4"><Code code={PUBLISH_TYPED} label="eth_signTypedData_v4" /></div>
            <div className="mt-3"><Code code={CONTENT_HASH} label="contentHash" /></div>

            <h3 className="h-item mt-10 text-[19px]">SponsoredCall (EIP-712)</h3>
            <p className="mt-1 text-text-muted">
              Signed by the runner for POST /api/sponsor. The domain is bound to this deployment by its salt, which the eligibility answer
              returns; <span className="num">dataHash</span> is keccak256 of the calldata the relayer will send.
            </p>
            <div className="mt-4"><Code code={SPONSOR_TYPED} label="eth_signTypedData_v4" /></div>

            <h3 className="h-item mt-10 text-[19px]">Image session (EIP-191)</h3>
            <p className="mt-1 text-text-muted">
              A <span className="num">personal_sign</span> over this exact text lets a wallet upload pictures for 24 hours. Send it with each upload as
              <span className="num"> X-Jebi-Image-Session: base64url(JSON {"{ message, signature }"})</span>.
            </p>
            <div className="mt-4"><Code code={IMAGE_SESSION} label="message" /></div>
          </section>
        </div>
      </div>
    </div>
  );
}
