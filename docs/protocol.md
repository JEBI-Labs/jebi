# The JEBI calls protocol

This is the wire specification for JEBI cards: how a renderer reads a card, asks for the
transaction(s) to sign, chains stages, and shows trust and commission. A third party can build a
compatible renderer (a wallet, a bot, another extension) from this document alone.

The protocol borrows one public convention, `GET` returns card metadata and `POST` returns an
unsigned transaction, and defines the rest itself: Dojang trust metadata, registry verification of
every block, stage chaining, ERC-20 approvals, the commission router and a plain-words review of
what the wallet will be asked.

This page is the protocol-level spec. The in-site API reference at `/guide/api` (for example
<https://jebi.app/guide/api>) documents every endpoint of the JEBI server request by request, with
examples; where the two overlap they describe the same handlers. The API is served by the site itself:
`https://jebi.app/api/...`, or the alias `https://api.jebi.app/api/...` (same service). Absolute `href`s
in responses use the server's `NEXT_PUBLIC_BASE_URL`, so the host in the captured examples below is
whatever that build used.

Reference implementation: [`apps/web/src/lib/call-logic.ts`](../apps/web/src/lib/call-logic.ts)
(protocol core) and [`apps/web/src/app/api/calls/[shortId]/route.ts`](../apps/web/src/app/api/calls/[shortId]/route.ts)
(HTTP surface). Shared types: [`packages/core/src/types.ts`](../packages/core/src/types.ts).

## Vocabulary

| Term | Meaning |
| --- | --- |
| **block** | One whitelisted contract function in the JEBI registry (`packages/core/src/blocks.seed.ts`), addressed by a permanent slug such as `jebi.nft.mint`. See [registry.md](./registry.md). |
| **call** | A card with one stage: one block, one transaction (plus any approvals). |
| **chain call** | A card with 2–5 stages, run in order on the same card. |
| **card** | One stored, creator-signed definition, addressed by an 8-character `shortId` and shared as `/b/{shortId}`. |
| **stage** | One step of a card, zero-indexed. A call has exactly one. |
| **shortId** | 8 characters from `0123456789abcdefghjkmnpqrstvwxyz` (no `i`, `l`, `o`, `u`). |
| **template** | The stored card type. New cards are always `chain` (1–5 registry blocks). `transfer`, `mint`, `stamp`, `name` and `flow` are legacy templates: still readable and runnable, no longer creatable. |
| **linked call** | One `href` + `label` + optional `parameters` triple that a renderer turns into a button. |

The database model and the create endpoint keep the historical name `Blink` / `/api/blinks`; they
are names only.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/calls/{shortId}[?stage=n]` | Card metadata for rendering |
| `POST` | `/api/calls/{shortId}?stage=n&{param}=…` | Unsigned transaction (and approvals) for one stage |
| `OPTIONS` | `/api/calls/{shortId}` | CORS preflight |
| `GET` | `/.well-known/calls.json` | Manifest mapping shareable URLs to API paths |

Server-specific endpoints that a renderer typically also uses are summarised at the end:
[publishing a card](#publishing-a-card-signed), [MOI points](#points-claim),
[block statistics](#block-statistics-apistats), [sponsored calls](#sponsored-calls).

---

## GET /api/calls/{shortId}

Returns everything needed to render a card. Anonymous: no wallet, no body.

### Request

```
GET /api/calls/qpanskaf            HTTP/1.1
GET /api/calls/9zxn0emz?stage=1    HTTP/1.1
```

| Query param | Type | Meaning |
| --- | --- | --- |
| `stage` | 1–2 digits | Which stage to render. Omitted means stage 0. Must be a valid index for multi-stage cards; anything that is not 1–2 digits is `400 invalid stage`. |

### Response — 200 `CallGetResponse`

Live response for the single-stage showcase card `qpanskaf` (a tip routed through the JEBI router):

```json
{
  "icon": "https://i.postimg.cc/XqL1PPdj/app-icon-1024.png",
  "title": "Tip the creator",
  "description": "Send any amount of ETH on GIWA Sepolia straight to the creator of this card.",
  "label": "Send a tip",
  "links": {
    "calls": [{
      "href": "https://jebi-app.onrender.com/api/calls/qpanskaf?amount={amount}",
      "label": "Send a tip",
      "parameters": [{ "name": "amount", "label": "Amount (ETH)", "required": true }]
    }]
  },
  "creator": {
    "address": "0x0a1301df431cC9B855620149B865a3aC62d35A75",
    "dojang": { "verified": true, "source": "giwa" },
    "signed": true
  },
  "stages": [{
    "index": 0, "total": 1, "blockId": "jebi.eth.transfer", "blockName": "Send ETH",
    "projectName": "JEBI", "projectVerified": true, "chainId": 91342, "label": "Send a tip",
    "routed": true, "target": "0x0a1301df431cc9b855620149b865a3ac62d35a75",
    "onchain": { "registered": true, "status": "verified",
                 "registrant": "0x3dac4B67d30B75fbb60DE29e1512FD6e953Ca00d", "specHashMatches": true }
  }],
  "stage": 0,
  "chainId": 91342,
  "trust": { "dojang": { "verified": true, "source": "giwa" }, "blocksVerified": true },
  "commission": { "bps": 100, "router": "0x7E05B723abf92141474b7cF6d54c4447828c6f65", "inclusive": true }
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `icon` | string | Absolute image URL. New cards may only use a JEBI preset, an upload on the JEBI image server, or the default icon ([images.md](./images.md)); older cards may carry other URLs. A renderer must treat it as untrusted remote content. |
| `title`, `description` | string | Creator copy (≤ 80 / ≤ 280 characters for new cards). |
| `label` | string | Primary button text. Multi-stage: `Stage {n}/{total} — {stage label}`. |
| `links.calls` | array | The buttons. The server always emits exactly one; read `links.calls[0]` and tolerate more. |
| `links.calls[].href` | string | Absolute URL to `POST`, built from the server's `NEXT_PUBLIC_BASE_URL`. May contain `{param}` placeholders. |
| `links.calls[].parameters` | array | Inputs to collect. **Key absent** when the stage takes no input. Each: `name` (query name and placeholder), `label`, `required?`; a text input with a rule adds `pattern?` (regex the whole trimmed value must match), `minLength?`, `maxLength?` and `hint?` (the rule in plain words). Renderers should check these before `POST`; the server checks them again. |
| `creator.address` | address | The card's creator, the subject of the Dojang lookup. |
| `creator.dojang` | `{ verified, source }` | See [Dojang](#the-dojang-field). |
| `creator.signed` | boolean | `true` when the creator signed the card at creation (every card created through the current API). `false` for legacy unsigned cards, which never show a Dojang mark. |
| `stages` | `StageSummary[]` | Every stage, in order (one entry for a call). |
| `stage` | number | Index this response renders. |
| `chainId` | number | Chain of the current stage: `91342` (GIWA Sepolia), or `11155111` (Ethereum Sepolia) for the bridge deposit block. |
| `trust` | `{ dojang, blocksVerified }` | `blocksVerified` is true when every stage's `projectVerified` is true. |
| `commission` | object, optional | Present when the **current** stage goes through the JEBI router: `{ bps, router, inclusive }`, plus `token` and `symbol` for a token-routed stage. `inclusive: true`: the runner types the amount and the commission is included in it (the typed figure is the total spent). `inclusive: false`: a fixed or creator-set price that the target receives in full, so the commission is on top (no routed block works this way today). Absent from older servers. |

`StageSummary`:

| Field | Notes |
| --- | --- |
| `index`, `total`, `label` | Position and button label of the stage. |
| `blockId`, `blockName`, `projectName` | The registry block. `blockId` is `null` for a legacy stage that does not call a registry contract. |
| `projectVerified` | The block counts as verified: the seed marks its project verified **and**, when the server reads the on-chain registry, the registry says Verified **and** the spec hash matches. |
| `chainId` | Chain the stage runs on. |
| `routed` | The stage's transaction goes to the JEBI router (ETH `route`/`pay` or token `routeToken`). |
| `target` | Lowercase address the stage's call reaches (the router forwards to it when routed). |
| `spenders` | ERC-20 spenders the user approves on this stage: the router when token-routed, else the block's own spender(s). Absent when no approval. |
| `approve[]` | The same, named: `{ token, symbol, spender, spenderName }` (`spenderName` is `"JEBI router"` when token-routed). |
| `onchain` | Present when the server reads JebiRegistry: `{ registered, status, registrant, specHashMatches }`; `status` is `verified`, `revoked` or `none` (the server reads only Verified and Revoked curated records), or `unverifiable` when the registry cannot be read (fail closed). |
| `sponsorable` | Present (`true`) when the server runs a relayer and the block may run gas-free; ask [`/api/sponsor/eligibility`](#sponsored-calls). |

### The Dojang field

`creator.dojang` is computed on every `GET` and never fails the request
([`packages/core/src/dojang.ts`](../packages/core/src/dojang.ts)). On DojangScroll
`0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9`:

1. `isVerified(creator, UPBIT_ATTESTER_ID)` → `{ verified: true, source: "upbit" }`.
2. Else `isVerified(creator, GIWA_TESTNET_ATTESTER_ID)` → `{ verified: true, source: "giwa" }`. This is
   GIWA's 30-day testnet verification, issued by the GIWA faucet's `payAndIssueEAS()` (0.001 ETH),
   which is also the `giwa.dojang.verify` block.
3. Else, if the server's optional `DEMO_ATTESTATIONS_JSON` map has an attestation UID for the creator,
   `EAS.getAttestation(uid)` on the predeploy `0x4200000000000000000000000000000000000021`; it counts
   only if `recipient` is the creator and it is not revoked → `{ verified: true, source: "demo" }`.
4. Anything else, including a failed RPC → `{ verified: false, source: null }`.

Legacy (unsigned) cards skip the lookup and always report `{ verified: false, source: null }`,
because nothing proves their stored `creator` made them.

The attester ids are constants in [`packages/core/src/chain.ts`](../packages/core/src/chain.ts).

**The verdict is advisory: it never blocks execution.** The reference card shows *Dojang verified*
for a verified creator and, otherwise, *Unverified creator. Review before you sign.* with the
button reading *Review, then run*. An unverified block (not in the registry, or not verified on
chain) shows *This block is not in the JEBI registry. Check the contract before you sign.* and takes
precedence over the creator warning. Dojang is enforced in exactly two places, neither of them the
card: on chain by contracts such as JebiNames (`jebi.names.claim`), the UP name registry and the
TEST faucet, which check the **calling wallet**; and by the JEBI server's sponsorship policy.

---

## POST /api/calls/{shortId}

Returns the transaction for one stage. Parameters travel in the **query string**; the body carries
only the account.

### Request

```
POST /api/calls/xkwsp2mc?amount=1 HTTP/1.1
Content-Type: application/json

{ "account": "0x664bB672e306DC304ADAE5F0d0663844fEB74984" }
```

| Part | Rule |
| --- | --- |
| Query string | The `href` from `GET`, with every `{param}` substituted. `stage` defaults to `0` and must be pure digits and a valid index. |
| Body | JSON object; only `account` is read. At most 4 KB. |
| `account` | Must match `/^0x[0-9a-fA-F]{40}$/`. It becomes the `account` argument of blocks that need one (for example the mint recipient) and the value calldata is re-derived for when points are claimed. |

### Placeholder substitution

```js
href.replace(/\{(\w+)\}/g, (_, name) => encodeURIComponent(values[name] ?? ''));
```

- Substitute with `encodeURIComponent`, so `&`, `=`, `#` or a space cannot break out of a parameter.
- A placeholder without a value becomes the empty string; the server then answers `400`
  (`missing amount (Amount (ETH))` and similar).
- Pass query parameters without a placeholder (`stage=1`) through untouched, and never invent
  parameters of your own.

### Response — 200 `CallPostResponse`

Live response for the token-routed card `xkwsp2mc` (Giwater Earn deposit in USDC), `amount=1`
(calldata shortened):

```json
{
  "transaction": {
    "to": "0x7E05B723abf92141474b7cF6d54c4447828c6f65",
    "data": "0xe101f736…",
    "value": "0",
    "chainId": 91342
  },
  "approvals": [{
    "to": "0xC7aA29e2FcB71c6396650F8Cc76dDA20714A5814",
    "data": "0x095ea7b3…0000000f4240",
    "value": "0",
    "chainId": 91342
  }],
  "message": "Depositing 1 USDC into Giwater Earn. Includes a 1% JEBI commission: at most 0.009901 USDC of the 1 USDC you spend (the app gets up to 0.990099 USDC). You approve the JEBI router for 1 USDC instead of the app; the commission is charged only on what the app actually spends, the rest comes back.",
  "commission": {
    "bps": 100, "router": "0x7E05B723abf92141474b7cF6d54c4447828c6f65",
    "fee": "9901", "amount": "990099", "total": "1000000",
    "token": "0xC7aA29e2FcB71c6396650F8Cc76dDA20714A5814", "symbol": "USDC", "decimals": 6,
    "inclusive": true
  },
  "review": {
    "summary": "Approve 1 USDC for JEBI router (0x7e05…6f65), then call JEBI router → Giwater Finance (0x7e05…6f65).",
    "approvals": [{ "token": "0xc7aa29e2fcb71c6396650f8cc76dda20714a5814", "symbol": "USDC", "amount": "1",
                    "spender": "0x7e05b723abf92141474b7cf6d54c4447828c6f65", "spenderName": "JEBI router" }],
    "target": "0x7e05b723abf92141474b7cf6d54c4447828c6f65",
    "targetName": "JEBI router → Giwater Finance",
    "value": "0"
  }
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `transaction` | yes | `TxPayload`, below. |
| `approvals` | no | ERC-20 `approve` transactions to send **before** `transaction`, in order, each confirmed. Absent when none. |
| `message` | no | Plain-words summary, including the commission when routed. |
| `commission` | no | Present when `transaction` goes through the JEBI router: `{ bps, router, fee, amount, total, inclusive }`, amounts as decimal strings in wei, or, for a token-routed stage, in raw units of `token` with `symbol` and `decimals`. With `inclusive: true` the commission came out of the typed amount: `total` (what is sent or approved) is at most the typed figure and `amount` is what the target gets. With `inclusive: false`, `amount` is a fixed price and `fee` is on top of it. For tokens `fee` is the most that can be charged: on chain the fee is taken on what the target actually spends and the rest is refunded. |
| `review` | no | Present for every registry (`chain`) stage: what the wallet is about to be asked, **before it opens**. `summary` is one sentence; `approvals[]` names each token, exact amount and spender; `target`/`targetName` the contract called (`JEBI router → {project}` when routed); `value` the ETH sent, formatted. `receive[]` (buys with a quoted minimum, see registry.md "Quoted minimums"): `{ token, symbol, decimals, minimum, expected, slippageBps }`, raw units as decimal strings; the `summary` already leads with `You receive at least N SYMBOL (quoted now, less 1% slippage).` Legacy templates do not return it. |
| `next` | no | `{ href }` of the next stage. Present on every stage but the last. See [chaining](#chaining-stages). |

### TxPayload

| Field | Type | Notes |
| --- | --- | --- |
| `to` | address | Contract, router or recipient. |
| `data` | hex | Calldata; `"0x"` only for a plain ETH send built directly (a legacy `transfer` card, or `jebi.eth.transfer` on a server without the router; with the router it is a `pay` call). |
| `value` | **decimal string, wei** | Convert before signing: `'0x' + BigInt(value).toString(16)`. Includes the commission when routed. A typed amount already includes it: a `0.01` ETH tip → `"10000000000000000"` (the router forwards `9900990099009901` wei and keeps `99009900990099` as the fee). |
| `chainId` | number | `91342`, or `11155111` for the bridge stage. Switch the wallet to it before signing. |

No `from`, `gas`, `nonce` or fee fields: the wallet supplies them. JEBI's own runners (site and
extension, `packages/core/src/txflow.ts` `runStepSends`) still estimate the call's gas through their
own RPC after any approve, add 25% and pass it as `gas`; see the renderer checklist.

### Commission routing

When the server is configured with the JEBI router (`JEBI_ROUTER`), a stage is built as a router
call instead of a direct call if its block allows it ([registry.md](./registry.md#commission-routing-jebirouter)):

- **ETH, plain send** (`jebi.eth.transfer`): `pay(recipient, creator, cardId, maxFeeBps)` with
  `value = amount + fee`, `fee = floor(amount × bps / 10000)`.
- **ETH, contract call** (`jebi.nft.mint`, `giwater.swap.eth-buy`): `route(target, data, creator,
  cardId, maxFeeBps)`; a zero-value call carries no fee.
- **Token** (`sae.launchpad.buy`, `ammora.curve.buy` on a listed curve, `giwater.earn.deposit`,
  `giwater.sentusd.deposit`, `giwater.yzsyrup.deposit`):
  `routeToken(target, data, tokenIn, amount, sweep, creator, cardId, maxFeeBps)`, and `approvals` is
  replaced by one `tokenIn.approve(router, amount + fee)` with the fee rounded up.

**Fee-inclusive typed amounts.** On chain the router always charges the fee on top of the routed
`amount` and forwards `amount` in full to the target. When the runner types the amount (a `user`
param), the server treats the typed figure as the total: it builds the call with the largest
`amount` such that `amount + fee(amount) <= typed`, using the router's own rounding (fee rounded down
for ETH, up for tokens; `amountBeforeFee` / `applyFeeInclusive` in `packages/core/src/router.ts`).
So `value` (ETH) or the approval (tokens) is at most what was typed, and `commission.inclusive` is
`true`. A fixed or creator-set price keeps `amount` exact for the target and the commission on top
(`inclusive: false`); no routed block uses one today. A typed amount too small to carry the
commission answers `400` (`The amount is too small to cover the 1% JEBI commission.`).

`cardId = keccak256(utf8(shortId))`. `maxFeeBps` is the fee the server quoted, so the transaction
reverts (`FeeAboveMax`) rather than charge more if the on-chain fee were raised. The fee is split on
chain: 70% to the card creator, 30% to the JEBI treasury (`creatorShareBps = 7000`), each withdrawn
by its owner. Unrouted stages (identity, faucets, wraps, the bridge, multi-token calls, builtins) are
sent directly to the block's contract and carry no commission.

### Legacy templates

Cards stored with `transfer`, `mint`, `stamp`, `name` or `flow` still answer `GET` and `POST`. They
are never routed, return no `review`, and show no Dojang mark when unsigned. ERC-20 `transfer` cards
are retired: their `POST` answers `410` because they scaled every amount by 1e18 whatever the
token's decimals. `name` cards that pointed at the retired demo registrar are built against the
current JebiNames. Legacy cards cannot be created any more; see
[registry.md](./registry.md#creating-a-card-signed).

---

## Chaining stages

A chain call is one card that advances in place:

1. **`GET ?stage=N`** renders stage `N` (default 0). For a multi-stage card the returned `href`
   starts with `stage=N`, then that stage's placeholders:
   `…/api/calls/9zxn0emz?stage=1&name={name}`. A single-stage card has no `stage` in its `href`.
2. **`POST`** builds the stage in `stage` and, if another follows, returns
   `next: { href: "{base}/api/calls/{shortId}?stage={N+1}" }`.
3. **The last stage has no `next`.** Its absence is how a renderer knows the card is done.

After the transaction confirms, offer a continue action; on activation `GET` `next.href`, replace
the card metadata and clear collected inputs. Stages may switch chains: if the next stage's
`chainId` differs (the bridge deposit runs on Ethereum Sepolia, the next stages on GIWA), the
bridged funds take about 1–3 minutes to arrive and the reference renderers say so.

**One confirmation (EIP-5792).** The reference renderers ask the wallet
`wallet_getCapabilities(account, ["0x164ce"])`. When it reports `atomic` `supported`/`ready`, they
`POST` every consecutive same-chain stage first, flatten `approvals` + `transaction` of each, and send
them as one `wallet_sendCalls { version: "2.0.0", atomicRequired: true, calls }`. Nothing in the
protocol changes; it is the same `POST` per stage. No wallet has yet been seen advertising `atomic`
on chain 91342, so in practice every stage runs on its own.

---

## Error model

Every non-2xx response is JSON with one `error` key and carries the CORS and security headers:

```json
{ "error": "invalid stage" }
```

| Status | `error` | When |
| --- | --- | --- |
| `404` | `not found` | No card with that `shortId` (`GET` and `POST`). |
| `400` | `invalid stage` | `stage` is not 1–2 digits (`GET`), not pure digits (`POST`), or out of range. |
| `400` | `invalid account` | `POST` body `account` missing or malformed. |
| `400` | `invalid json body` | `POST` body is not JSON. |
| `400` | Block input errors, for example `missing amount (Amount (ETH))`, `invalid amount: abc`, `amount must be positive`, `invalid amount: at most 6 decimal places`, `Your name: use lowercase letters, numbers and hyphens, 3–32 characters.` (text inputs: the field, then its rule in plain words), `invalid curve: 0x… is not one of the allowed values` | A placeholder value (or a stored creator value) fails the block's rules ([registry.md](./registry.md#units)). |
| `400` | `invalid amount: …`, `Your name: use lowercase letters, numbers and hyphens, 3–32 characters, not starting or ending with a hyphen.`, `invalid … address: …` | The same for legacy templates (their own builders). |
| `410` | `This legacy token-transfer card is retired: …` | Legacy ERC-20 `transfer` card. |
| `413` | `request body larger than 4096 bytes` | Oversized `POST` body. |
| `429` | `too many requests: slow down and retry in a minute` | Per-IP rate limit (with `Retry-After`). |
| `500` | `this card cannot be shown` (`GET`) / `this card cannot be built` (`POST`) | The stored card itself is broken: bad stored params, an unknown template, or a block id that is no longer in the registry. Retrying with other input does not help. |
| `500` | `internal error` | Any other server failure (details are logged server-side only). |

`4xx` means the caller can fix it; `5xx` means the stored card is broken or the server failed. The
`4xx` messages are written for end users and can be shown verbatim.

A wallet rejection (EIP-1193 `4001`, or a message matching `/user rejected|user denied/i`) is not an
error: return the card to idle.

---

## CORS and headers

Every JSON response of the API ([`apps/web/src/lib/cors.ts`](../apps/web/src/lib/cors.ts)):

```
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET, POST, OPTIONS
Access-Control-Allow-Headers: Content-Type
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: no-referrer
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'
Cross-Origin-Resource-Policy: cross-origin
```

Error responses also carry `Cache-Control: no-store`. Any origin may call the API from browser
JavaScript; no cookies or credentials are used, and the wallet signature is the only authorisation.
`next.config.ts` adds `Strict-Transport-Security: max-age=63072000; includeSubDomains` to every response,
API included; site pages get their own set (HSTS, `nosniff`, `X-Frame-Options: DENY`,
`frame-ancestors 'none'`, referrer and permissions policies).
`/.well-known/calls.json` is a static file and carries none of these headers.

---

## /.well-known/calls.json

```json
{ "rules": [{ "pathPattern": "/b/*", "apiPath": "/api/calls/*" }] }
```

Served from [`apps/web/public/.well-known/calls.json`](../apps/web/public/.well-known/calls.json).
A renderer that meets `https://jebi.app/b/qpanskaf` calls `https://jebi.app/api/calls/qpanskaf`.
Both reference renderers skip the manifest and extract the `shortId` directly.

---

## Publishing a card (signed)

Not part of the read protocol, but every card a renderer meets was published this way.
`POST /api/blinks` accepts only `template: "chain"` cards, validated strictly, and only with the
creator's EIP-712 signature ([`packages/core/src/card-proof.ts`](../packages/core/src/card-proof.ts),
[`apps/web/src/lib/cards.ts`](../apps/web/src/lib/cards.ts)):

```json
{ "template": "chain", "creator": "0x…", "title": "…", "description": "…",
  "icon": "https://jebi.app/img/cards/mint.jpg",
  "params": { "stages": [{ "blockId": "jebi.nft.mint", "params": {}, "label": "Mint a GOURD" }] },
  "issuedAt": 1764400000, "signature": "0x…" }
```

The signature (`eth_signTypedData_v4`, "Sign to publish. No gas."):

```
domain      { name: "JEBI cards", version: "1", chainId: 91342 }
PublishCard { string notice; string title; address creator; bytes32 contentHash; uint256 issuedAt }
notice      = "Sign to publish. No gas."
contentHash = keccak256(canonicalJson({ template, creator (lowercase), title, description,
                                        icon ?? null, params, issuedAt }))
```

`canonicalJson` sorts keys recursively; the hash is over the fields **as sent**. The server
recovers the signer (EOA) or verifies it on chain (ERC-1271 / EIP-7702 accounts), accepts
`issuedAt` from 15 minutes before to 5 minutes after its clock, and publishes one signed body once
(`409` on repeat). The rules: no unknown fields; title ≤ 80, description ≤ 280, stage label ≤ 40,
trimmed, no control characters; 1–5 stages of known blocks with only their creator params (strings
≤ 256); creator params with a closed option list (the Ammora curve) must be one of the options; the
icon must be absent or a JEBI preset (`/img/cards/{name}.jpg`), a JEBI upload (`/api/images/{id}`,
which must exist and not be taken down) or the default icon, on this site's origin or a JEBI origin.
Response: `{ shortId, url, points: { account, awarded: 0, onFirstRun: 20 } }`; publishing earns no
points by itself.

**Legacy sign-in-place.** A card created before signatures were required (`creator.signed: false`)
can be signed by its stored creator without changing its link: `GET /api/blinks/{shortId}/sign`
returns `{ content }` (the stored fields to sign), and `POST /api/blinks/{shortId}/sign
{ issuedAt, signature }` with the same `PublishCard` signature over that content marks it signed.
Only the stored creator's signature is accepted, the content cannot change, and an already signed
card answers `409`. There is no UI for this; the operator scripts in `apps/web/scripts/` use it.

## Points claim

After a stage confirms, the reference renderers send `POST /api/points/claim
{ shortId, txHash, stage }` (or `stages: number[]` for a one-confirmation batch). The server reads
the receipt on the stage's chain and credits MOI only for a successful transaction mined after the
card was created that is provably this card's call: the router event naming this card, stage
target and selector, or, for a direct stage, calldata re-derived from the card for the sender.
`409` means there is no receipt from a sealed block yet (a Flashblocks preconfirmation does not
count): retry with back-off. Values: +10 to the executor, +5 to
the creator when someone else runs the card, and +20 to the creator once per card on its first
verified run by someone else; daily caps apply. Full rules: [registry.md](./registry.md#moi-points).

## Block statistics (`/api/stats`)

Read-only figures for every registry block and every creator, served by the same server
([`apps/web/src/app/api/stats/`](../apps/web/src/app/api/stats/), logic in
[`apps/web/src/lib/stats.ts`](../apps/web/src/lib/stats.ts) and `stats-source.ts`). They back the
site's block performance dashboard (`/registry/performance`, `/registry/{blockId}`), the landing page's
live numbers and the creator earnings on `/points`.

| Method | Path | Response |
| --- | --- | --- |
| `GET` | `/api/stats` | `{ source, totals, amounts, trend, unmappedRouterRuns }`: totals over every block |
| `GET` | `/api/stats/blocks` | `{ source, totals, amounts, blocks[] }`: each block's fixed facts plus its figures |
| `GET` | `/api/stats/blocks/{id}` | `{ source, block }`: one block, with `recent` runs (newest first) and `allCards` that use it. Unknown id → `404 unknown block` |
| `GET` | `/api/stats/creators/{account}` | `{ source, account, runs, earned[], cards[], tokens[] }`: a creator's lifetime share per asset and per card, and the tokens to check for a claimable balance. Malformed address → `400 invalid account` |

**How runs are measured.** Two sources, never counted twice:

- **JebiRouter events** (`CallRouted`, `Paid`, `TokenCallRouted`) for routed blocks. Each event is mapped
  to its block by target and selector (`pay`: the recipient), and to its card by
  `cardId = keccak256(shortId)`. These runs carry amounts: `spent` (what the target actually received),
  `commission` and `creatorShare`, in raw units as decimal strings.
- **The verified-runs ledger** (`PointClaim`, one row per transaction the server verified for points)
  for blocks called directly (bridge, wrap, Dojang, names, faucets, Quadrix) and the rare direct run of a
  routed block (a sponsored mint). These have a run count, no amount (`measured: "ledger"`). A ledger
  row whose transaction also emitted a router event is skipped.

Per block (`BlockStats`): `measured` (`router` | `ledger`), `runs { total, last24h, last7d, router, ledger }`,
`wallets`, `amounts[] { asset, symbol, decimals, spent, commission, creatorShare }`, `cards { count, top[] }`,
`lastRun`, `trend { start, counts[14] }` (runs per UTC day). Fixed facts next to them: `id`, `name`,
`project`, `category`, `chainId`, `target` (null when the creator picks it), `function`, `selector`,
`commission` (routed through JebiRouter on this server), `needsDojang`, and `onchain` (the JebiRegistry
record) when the server reads the registry. `totals`: `cardsPublished`, `creators`, `verifiedRuns`,
`routerRuns`, `runs`, `last24h`, `last7d`, `wallets`, `blocks`, `blocksWithRuns`.

**`source`** on every response: `asOf` (time of the last chain read), `builtAt`, `chainId`, `router`
(address or `null`), `fromBlock`, `scannedTo`, `stale` (true when the last refresh could not reach the RPC
and older events are served), `problem` (`off`: no router configured; `unscannable`: no start block
known for this router; `rpc`; or `null`).

The server scans router logs from the router's deployment block (for the router in
`contracts/deployments/giwa-sepolia.json`) or from `JEBI_STATS_FROM_BLOCK` (any other router), then
incrementally; it rebuilds its snapshot at most every 30 seconds. Responses carry
`Cache-Control: public, max-age=10, stale-while-revalidate=20` and the read rate limit. Testnet amounts
have no market value; on 2026-11-29 every run counted came from the team's own test wallets.

Abridged example, `GET /api/stats/blocks/jebi.eth.transfer`:

```json
{
  "source": { "asOf": "2026-11-29T18:03:07.843Z", "chainId": 91342,
              "router": "0x7E05B723abf92141474b7cF6d54c4447828c6f65",
              "fromBlock": 42618732, "scannedTo": 42630270, "stale": false, "problem": null },
  "block": {
    "id": "jebi.eth.transfer", "name": "Send ETH", "project": { "id": "jebi", "name": "JEBI", "verified": true },
    "category": "transfer", "chainId": 91342, "target": null, "function": null, "selector": null,
    "commission": true, "needsDojang": false,
    "onchain": { "registered": true, "status": "verified", "specHashMatches": true, "registrant": "0x3dac…a00d" },
    "measured": "router",
    "runs": { "total": 61, "last24h": 61, "last7d": 61, "router": 61, "ledger": 0 },
    "wallets": 3,
    "amounts": [{ "asset": "eth", "symbol": "ETH", "decimals": 18,
                  "spent": "1630000000000000", "commission": "16300000000000", "creatorShare": "11410000000000" }],
    "cards": { "count": 1, "top": [{ "shortId": "qpanskaf", "title": "Tip the creator", "runs": 60 }] },
    "lastRun": { "at": "2026-11-29T16:44:17.000Z", "txHash": "0x7e47…e166", "chainId": 91342 },
    "trend": { "start": "2026-11-16", "counts": [0, 0, "…", 61] },
    "recent": [{ "txHash": "0x7e47…e166", "chainId": 91342, "at": "2026-11-29T16:44:17.000Z",
                 "wallet": "0x194a…5547", "shortId": "qpanskaf", "source": "router",
                 "amount": { "asset": "eth", "symbol": "ETH", "decimals": 18,
                             "spent": "10000000000000", "commission": "100000000000" } }],
    "allCards": [{ "shortId": "qpanskaf", "title": "Tip the creator", "runs": 60, "createdAt": "2026-11-29T08:02:53.887Z" }]
  }
}
```

(All 61 runs above are team test transactions.) A creator's *claimable* balance is not in this API: read
it on chain with JebiRouter `claimable(account)` and `claimableToken(token, account)`, as `/points` does.

## Sponsored calls

When a stage summary has `sponsorable: true` (today only `jebi.nft.mint`), the JEBI relayer can pay
its gas:

1. `GET /api/sponsor/eligibility?account=&shortId=&stage=&{param}=` →
   `{ eligible, reason?, remaining, call?: { target, dataHash, salt } }`.
2. The wallet signs typed data **version 2**, bound to the deployment:

   ```
   domain        { name: "JEBI", version: "2", chainId: 91342,
                   verifyingContract: <JebiRouter of the deployment set>, salt }
   salt          = keccak256("JEBI sponsored call " + <site origin>)   (returned as call.salt)
   SponsoredCall { string card; uint256 stage; address account; address target;
                   bytes32 dataHash; uint256 nonce; uint256 deadline }
   ```

   `card` is the shortId, `dataHash = keccak256(calldata)`, `nonce` a random 64-bit single-use value,
   `deadline` at most one hour ahead.
3. `POST /api/sponsor { shortId, stage, account, nonce, deadline, signature, params? }` →
   `{ txHash, remaining }`. The server re-derives the call from the card, checks the signature and
   policy (Dojang-verified EOA or Simple7702 account, daily caps, relayer health), and sends the call
   directly (not through the router) with a fixed gas limit. Points are credited to the signer.

If anything fails before the signature, run the stage normally and pay the gas. Policy and limits:
[registry.md](./registry.md#sponsored-gas) and [operations.md](./operations.md). The ERC-4337 path
(`/api/paymaster`, ERC-7677) expects `context: { card: "<shortId>", stage: n }` from the wallet and
is described in [tech-roadmap.md](./tech-roadmap.md#current-status).

---

## Worked example: a three-stage chain call

Card `9zxn0emz` ("Get GIWA-ready"): `giwa.dojang.verify` → `giwa.upname.register` →
`giwa.faucet.test-token`, none routed.

```http
POST /api/calls/9zxn0emz?stage=0 HTTP/1.1
Content-Type: application/json

{ "account": "0x664bB672e306DC304ADAE5F0d0663844fEB74984" }
```

```json
{
  "transaction": { "to": "0x63CCe2b569A7bC35895ee24306c1512fefc06121", "data": "0xb19e5904",
                   "value": "1000000000000000", "chainId": 91342 },
  "message": "Getting DOJANG verified (0.001 ETH testnet fee)",
  "review": { "summary": "Call GIWA (0x63cc…6121) sending 0.001 ETH.", "approvals": [],
              "target": "0x63cce2b569a7bc35895ee24306c1512fefc06121", "targetName": "GIWA", "value": "0.001" },
  "next": { "href": "https://jebi-app.onrender.com/api/calls/9zxn0emz?stage=1" }
}
```

After the receipt, the renderer follows `next.href`:

```http
GET /api/calls/9zxn0emz?stage=1 HTTP/1.1
```

```json
{
  "label": "Stage 2/3 — Register your UP name",
  "links": { "calls": [{
    "href": "https://jebi-app.onrender.com/api/calls/9zxn0emz?stage=1&name={name}",
    "label": "Stage 2/3 — Register your UP name",
    "parameters": [{ "name": "name", "label": "Your name (a-z, 0-9, -)", "required": true,
      "pattern": "[a-z0-9-]{3,32}", "minLength": 3, "maxLength": 32,
      "hint": "Use lowercase letters, numbers and hyphens, 3–32 characters." }]
  }] },
  "stage": 1,
  "…": "title, description, icon, creator, stages, trust unchanged"
}
```

Posting `?stage=1&name=a` answers `400 {"error":"Your name: use lowercase letters, numbers and hyphens, 3–32 characters."}`; a valid
name returns the `register(name)` transaction with `next` pointing at `stage=2`, whose response has
no `next`.

---

## Building a compatible renderer: checklist

1. Extract the `shortId` from `/b/{shortId}` (or resolve it with `/.well-known/calls.json`).
2. `GET` the metadata. Show `title`, `description`, the picture, and a visible trust treatment from
   `trust` (creator Dojang and `blocksVerified`), including the warnings above.
3. Render `links.calls[0]`: one input per `parameter`, one button. Check a text input against its
   `pattern` / `minLength` / `maxLength` and show `hint` before `POST`. Show `commission` when present
   (with `inclusive: true`, say the commission is included in the typed amount).
4. On activation: connect, switch the wallet to the stage's `chainId` (add GIWA Sepolia with
   `wallet_addEthereumChain` on `4902`), then `POST` the substituted `href` with `{ account }`.
5. Show `review.summary` before the wallet opens (it names the quoted minimum a buy will accept; a
   renderer that draws its own line can use `review.receive[]`). A `409` whose `error` is
   `No minimum could be quoted…` means the trade was not built: show it and let the runner retry. Send each of `approvals` and wait for its receipt,
   then `transaction` (`value` converted to hex). Recommended (what JEBI's runners do): skip an
   approve the current allowance already covers; after an approve, wait until the allowance is
   visible through your own RPC (a GIWA Flashblocks receipt is a ~200 ms preconfirmation, and a
   wallet that estimates gas before its RPC has the new state can fall back to a gas limit the
   network refuses, "gas limit too high"); then estimate the call's gas yourself and pass it.
6. On a non-2xx, show `error` and offer a retry; treat wallet rejection as a return to idle.
7. After the receipt, optionally claim points; if `next.href` was returned, offer *Continue*, `GET`
   it and replace the card in place.

## Building a compatible server: checklist

1. Serve `GET`/`POST`/`OPTIONS` on one path with the headers above.
2. `404 {"error":"not found"}` for unknown ids, `400 invalid account` before anything else on `POST`.
3. Never let viewer input reach `to`: encode calldata from the stored card plus validated inputs.
4. Emit `value` as decimal wei and `chainId` as a number.
5. Compute trust per request and never fail the request because a trust lookup failed: degrade to
   `{ verified: false, source: null }` and, for registry status, to `unverifiable`.
6. Emit `next.href` on every stage but the last.
