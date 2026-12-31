# apps/web

One Next.js 16 application (App Router, React 19, Tailwind CSS v4) serving the JEBI site and every
server API. Data lives in PostgreSQL through Prisma; wallets connect through wagmi v2 with JEBI's
own wallet picker. Shared logic comes from `@jebi/core` and the card component from `@jebi/ui`,
both compiled from source.

```
apps/web/
├── prisma/
│   ├── schema.prisma                 PostgreSQL, 6 models (below)
│   └── migrations/                   init, sponsored_call, uploaded_image, security_hardening
├── public/
│   ├── .well-known/calls.json        protocol manifest (static)
│   ├── SKILL.md, references/, llms.txt  AI agent skill; SKILL.md and references/ are copies of the
│   │                                 repo root ones (test/skill.test.ts fails when they differ)
│   ├── img/cards/*.jpg               the six preset card pictures
│   └── jebi-extension.zip            the HEUNGBU build the site offers for download
├── scripts/                          seed-showcase.mjs, resign-showcase.mjs, sign-legacy-cards.mjs, card-signing.mjs,
│                                     test-runs.mjs (+ test-runs-lib.mjs: team test runs, never user traction)
├── test/                             vitest suites (+ regression/ for the audit findings)
└── src/
    ├── app/
    │   ├── layout.tsx, providers.tsx  fonts, metadata, wagmi + react-query + wallet UI + toasts
    │   ├── tokens.css, globals.css    design tokens ("Rail", copied from design/tokens.css) + Tailwind
    │   ├── page.tsx                   /             landing (interactive sections in _components/landing/)
    │   ├── b/[shortId]/               /b/{id}       standalone card page (own layout and top bar, server load + client runner)
    │   ├── compose/                   /compose      composer: BlockPicker, PicturePicker, crop
    │   ├── explore/                   /explore      card listing ("Cards" in the menu)
    │   ├── points/                    /points       creator earnings, leaderboard and wallet history
    │   ├── registry/                  /registry     block list + "List your contract"; performance/ and [id]/ dashboard
    │   ├── guide/                     /guide        setup guide ("Docs" in the menu); api/ = API reference, chat-apps/ = adding /mcp
    │   ├── mcp/                       /mcp          MCP server for chat apps (below)
    │   ├── dungji/                    /dungji       permanent redirect to /compose
    │   ├── _components/               BakCard wrappers, useCardRunner, wallet picker, landing, ui kit
    │   ├── _lib/                      client helpers: batch (EIP-5792), flashblocks, sponsor-client, open-in-wallet, stats-client, errors, site
    │   └── api/                       route handlers (below)
    └── lib/                           server modules (below)
```

## Pages

| Route | File | Purpose |
| --- | --- | --- |
| `/` | `app/page.tsx`, `_components/landing/*` | Landing page: a playable link-to-card sequence (`LinkToCard`), a mini composer (`MiniComposer`, six example blocks, one per project first, and an "Explore all N blocks" link to `/registry`; preview only; publishing is on `/compose`), an earnings calculator (`EarnCalculator`, fee values from the server config), live numbers (`LiveNumbers`, from `GET /api/stats` and `/api/registry`) and the registry blocks (`BlocksMarquee`: a slim marquee fixed directly under the header, 36 px, 34 px on phones; it pauses on pointer and focus). On `/` the header is fixed with the standard translucent surface; header height is 64 px (56 px on phones), set in `globals.css` (`--header-h`, `--rb-h`, `--chrome-h`). |
| `/b/{shortId}` | `app/b/[shortId]/page.tsx`, `layout.tsx`, `CardTopBar.tsx`, `BakClient.tsx`, `card-page.css` | The standalone card page: only the card, no site navigation or footer (`layout.tsx` replaces the site chrome with a mark and the wallet control; loading, 404 and error states share it). Under the card: a trust line (Dojang, registry, runs), a **Details** disclosure (creator, each step's project and chain, fees, dates, links), Copy link / Share on X and "More cards on JEBI". The server calls `toGetResponse()` directly (no HTTP hop), with a React `cache()` shared by `generateMetadata` and the page. Open Graph and Twitter images are the card's picture (preset, live upload, or the call-type photograph). Unknown id → `notFound()`. On a phone with no wallet the button reads "Open in a wallet app" (below). |
| `/compose` | `app/compose/ComposeClient.tsx`, `BlockPicker.tsx`, `PicturePicker.tsx`, `crop.ts` | Pick 1–5 blocks (compact picker: search, project chips, a short list with "Show all"; presets "Tip jar", "Free mint", "Bridge, wrap, buy" or "Mint, then tip"), fill creator params, title, description and picture, see a live preview, then sign and publish. |
| `/dungji` | `app/dungji/page.tsx` | `permanentRedirect("/compose")`. The old builder no longer exists. |
| `/dashboard` | `app/dashboard/page.tsx`, `DashboardClient.tsx` | Creator dashboard: the connected wallet's cards (or `?account=0x…`, read only): cards, runs, runners and creator MOI, runs per day over 14 days, a table per card (runs, 7 days, runners, earned, MOI, last run), the **Creator earnings** card from `/points` (withdraw only for your own wallet) and recent runs by other wallets (`GET /api/stats/creators/{account}/cards`, `GET /api/points/runs`). |
| `/explore` | `app/explore/` | Published cards, newest first, with stage summaries and run counts (`GET /api/cards`). |
| `/b/{shortId}/run` | `app/b/[shortId]/run/` | The signing page a chat app's card opens: the card at the step the run has reached, with the chat's amount filled in, and where the result goes. Not indexed. See [MCP server](#mcp-server) |
| `/points` | `app/points/page.tsx`, `PointsClient.tsx`, `Earnings.tsx` | **Creator earnings** (commission ready to withdraw, read from JebiRouter `claimable` / `claimableToken` in one multicall every 30 s; a Withdraw button per asset sending `withdraw()` / `withdrawToken(token)`; lifetime share per asset and per card from `GET /api/stats/creators/{account}`), the MOI leaderboard and a wallet's events. `?account=0x…` shows another wallet read only (no Withdraw). |
| `/registry` | `app/registry/page.tsx`, `ListContract.tsx`, `RegistryNav.tsx` | The seed blocks with their on-chain marks, proposals, and the self-registration form; tabs "Blocks" / "Performance". |
| `/registry/performance` | `app/registry/performance/page.tsx`, `PerformanceClient.tsx` | Block performance dashboard: totals (runs, wallets, cards, blocks with runs), amounts routed through JebiRouter per asset, a sortable table per block (runs, 7 days, wallets, amount, commission, last run, 14-day sparkline). Polls `GET /api/stats/blocks` every 25 s. |
| `/registry/{blockId}` | `app/registry/[id]/page.tsx`, `BlockLive.tsx` | One block: its fixed facts (project, target, function, selector, commission, Dojang requirement, on-chain record) and live figures, amounts, recent runs and the cards that use it (`GET /api/stats/blocks/{id}`). Only registry ids have a page. |
| `/guide` | `app/guide/page.tsx` | Wallet, network and faucet setup ("Docs" in the menu). |
| `/guide/chat-apps` | `app/guide/chat-apps/page.tsx` | How to add `https://jebi.app/mcp` to Claude, ChatGPT or Gemini. Each app's steps and limits come from its own help page; check them again before editing, and update the date on the page. |
| `/guide/api` | `app/guide/api/page.tsx`, `endpoints.ts`, `ApiBits.tsx` | API reference: every public endpoint with request and response examples (taken from a running server; `$BASE` becomes the site's origin), errors, EIP-712 types, the image-session message. |

**Security headers.** `next.config.ts` adds HSTS (`max-age=63072000; includeSubDomains`), `nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Content-Security-Policy:
frame-ancestors 'none'` and a restrictive `Permissions-Policy` to every page and static file, and only HSTS
to `/api/*`, whose own headers come from `lib/cors.ts` (see [protocol.md](./protocol.md#cors-and-headers)).
There is deliberately no full script CSP: Next's inline bootstrap would need a per-request nonce, and
browser wallets inject scripts into the page.

**Wallet availability** (`_lib/open-in-wallet.ts`, `_components/wallet.tsx`). After hydration the site
gives EIP-6963 wallets 700 ms to announce themselves. None on a desktop browser → the picker's install
links; none on a phone or tablet (including X's in-app browser) → "Open in a wallet app": MetaMask
(`https://link.metamask.io/dapp/{url without https://}`) and OKX. OKX has two apps, so the row
tries `okxwallet://wallet/dapp/url?dappUrl=…` (OKX Wallet) and, if the page is still there 1.5 s later,
`okx://…` (the exchange app); if neither opens, the sheet says so and points to Copy link. It never goes
through okx.com, which some networks block. Store and Copy links are always shown.
Pure functions, unit-tested (`test/open-in-wallet.test.ts`); not yet checked end to end on a real phone.

## API routes

Every route uses the shared plumbing in `lib/http.ts`: CORS and security headers, a capped JSON body
read (`JEBI_MAX_BODY_BYTES`, default 32 KB, `413` above), per-IP and per-wallet rate limits
(`429` with `Retry-After`), and generic `500 internal error` replies with the detail logged
server-side. The in-site API reference at `/guide/api` documents each request with examples; the protocol-level
contract is [protocol.md](./protocol.md).

| Method · path | Handler | Purpose | Off when |
| --- | --- | --- | --- |
| `GET`/`POST /api/calls/{shortId}` | `api/calls/[shortId]/route.ts` | Card metadata / unsigned transaction | — |
| `GET /api/cards?q=&creator=&cursor=&limit=` | `api/cards/route.ts` | Card listing with `executions` | — |
| `POST /api/blinks` | `api/blinks/route.ts` | Publish a signed card | — |
| `GET`/`POST /api/blinks/{shortId}/sign` | `api/blinks/[shortId]/sign/route.ts` | Sign a legacy card in place | — |
| `GET /api/registry?q=&category=&project=` | `api/registry/route.ts` | Blocks with creator/user params and `onchain` | — |
| `GET /api/registry/{slug}` | `api/registry/[id]/route.ts` | One block's canonical JSON and `specHash` | — |
| `POST /api/points/claim` | `api/points/claim/route.ts` | Verify a run, credit MOI | — |
| `POST /api/proofs` · `GET /api/proofs/{id}` | `api/proofs/**` | A KProof request for one wallet, and how it goes ([kproof.md](./kproof.md)) | `JEBI_KPROOF_SIGNER_KEY` unset (dKRW buys too: the same key signs their price, [demo-cards.md](./demo-cards.md)) |
| `POST /api/chat-runs` | `api/chat-runs/route.ts` | The signing page reports a finished step of a run started in a chat; written only after the chain check (below) | — |
| `GET /api/points?account=` · `GET /api/points/leaderboard` · `GET /api/points/runs?account=` | `api/points/**` | Points reads; `runs` lists verified runs of a creator's cards (HEUNGBU's run badge) | — |
| `GET /api/sponsor/eligibility` · `POST /api/sponsor` | `api/sponsor/**` | Relayer-sponsored calls | `JEBI_RELAYER_KEY` unset |
| `POST /api/paymaster` | `api/paymaster/route.ts` | ERC-7677 paymaster (JSON-RPC) | `JEBI_PAYMASTER` or `JEBI_PAYMASTER_SIGNER_KEY` unset |
| `POST /api/bundler` | `api/bundler/route.ts` | Restricted private bundler (JSON-RPC) | as above, or no relayer key, or `JEBI_BUNDLER=false` |
| `POST /api/images` · `GET /api/images/config` · `GET`/`DELETE /api/images/{id}` | `api/images/**` | Card picture upload, serving, takedown | `JEBI_IMAGE_UPLOADS=false` (upload), `JEBI_ADMIN_TOKEN` unset (takedown) |
| `GET /api/health` | `api/health/route.ts` | Flags, problems (names only), database, relayer and paymaster bands | — |
| `GET /api/stats` · `/api/stats/blocks` · `/api/stats/blocks/{id}` · `/api/stats/creators/{account}` | `api/stats/**` | Block performance and creator earnings (below) | router figures empty without `JEBI_ROUTER` |
| `GET /api/stats/creators/{account}/cards` | `api/stats/creators/[account]/cards/route.ts` | A creator's cards for `/dashboard`: per card and in total, runs (the unified count), runs in the last 7 days, runners (wallets other than the creator), last run, creator MOI (`creator_execute` + `card_create` from `PointEvent`) and commission share; a 14-day trend (`creatorCards` in `lib/stats.ts`) | router amounts empty without `JEBI_ROUTER` |

## MCP server

`https://jebi.app/mcp` lets people use JEBI from a chat app: find a card, see it in the chat, open it on jebi.app.
It is read only. No tool publishes, signs, sends or stores anything. Wallets do not work inside a chat app's
sandbox, so the card's Run button opens the signing page `/b/{shortId}/run` through the host, and the card in the
chat then shows how that run goes.

| Tool | What it does | Built on |
| --- | --- | --- |
| `find_blocks` | Search the registry: ids, limits, creator and runner inputs, verified or not | `blockRegistry`, `registryRecords` |
| `find_cards` | Published cards by words or creator, newest first | `lib/card-list.ts` (also `GET /api/cards`) |
| `show_card` | One card: steps, what the runner is asked, creator, warnings, runs. Shown as a card where the host can | `toGetResponse` for every stage |
| `prepare_card` | Check blocks and creator inputs, return a prefilled composer link, or every problem at once | `creatorParamProblems` (`@jebi/core`), `readComposePrefill` |
| `card_runs` | Runs in total and in 7 days, runners, last run | `stats-source.ts` |
| `run_result` | One run started from the card in the chat: each step, done, skipped or waiting, with its transaction. For the card itself (`visibility: ["app"]`) | `lib/chat-run.ts` |

**A run from the chat.** The view (`lib/mcp/view.ts`) makes a random 128-bit run id and opens
`/b/{shortId}/run?r={id}&amount={amount}`; the amount is what the person typed in the chat, when the first step takes
exactly one. The page (`app/b/[shortId]/run/`) shows the card with that amount filled in, still editable, and the
person signs as on any card page, or with a [passkey](#passkey-accounts) when that is on. After each step it calls
`POST /api/chat-runs` with the transaction hash. The server checks it like a points claim (`verifyExecution`: final
block, this card, this step) and also that it is not older than the run; a passkey run is checked by its EntryPoint
event. Only then is the step written (`ChatRun`, `ChatRunStep`; kept for a day, no wallet address). The view asks
`run_result` every 4 to 10 seconds while it is visible, and at once when the person comes back. When the last step is
done it tells the assistant with `ui/update-model-context`: fixed words and hashes, nothing the creator wrote. A
reopened link goes on at the step the run has reached. Without `serverTools` in the host there is no run id, and the
result stays on jebi.app.

- **Wallet test (trial)** (`lib/mcp/wallet-trial.ts`, `mcp-view/wallet-trial.ts`). Only while
  `JEBI_WALLETCONNECT_PROJECT_ID` is set: the tool `wallet_test` shows a page that tries to reach a wallet from inside
  the chat (an extension in that window, or a wallet app through WalletConnect) and asks for one test signature. It
  sends no transaction and the server records nothing. `scripts/build-mcp-view.mjs` bundles its script before
  `next build`.
- **Transport** (`app/mcp/route.ts`). Streamable HTTP with `@modelcontextprotocol/server`, one server per request, no
  sessions, no login. It answers protocol 2026-07-28 and the older `initialize` handshake. `GET` and `DELETE` are 405,
  except that a browser opening the address goes to `/guide/chat-apps`.
- **Limits.** The 32 KB body cap. Tool calls count against `JEBI_RATE_LIMIT_READ_PER_MIN` per IP address, all messages
  against five times that. `run_result` counts per run (30 a minute) instead. Chat apps call from their own servers, so many of their users share an address.
- **Origin and Host** (`lib/mcp/http.ts`). An unknown `Origin` or `Host` gets 403. To allow another chat app that calls
  from the page, add its origin there.
- **Creator text is untrusted.** It appears only in results, under `creatorText` with a notice, and in quotes in the
  text form. Tool descriptions are fixed strings.
- **The card in the chat** (`lib/mcp/view.ts`). One HTML document served as `ui://jebi/card-v2.html` (MCP Apps; `card-v1` gets the same document). It uses
  the stylesheet and thumbnails of `@jebi/ui`, loads only pictures from this site, and sets every value with
  `textContent`. Chat apps may cache it: change the version in the address when the document changes in a way that matters.

Tests: `test/mcp.test.ts`, `test/chat-run.test.tsx`, and the last case of `test/regression/e2e/passkey-browser.e2e.ts`.

## Data model

[`prisma/schema.prisma`](../apps/web/prisma/schema.prisma), provider `postgresql` (`DATABASE_URL`).
Apply migrations with `prisma migrate deploy`.

| Model | Purpose | Notes |
| --- | --- | --- |
| `Blink` | One card (historical name) | `shortId` (unique, 8 chars), `template` (`chain` for every new card; legacy values read only), `creator` (lowercase for new cards), `title`, `description`, `icon` (absolute URL), `params` (JSON string; `chain`: `{ stages: [{ blockId, params, label? }] }`), `contentHash` (unique), `signature`, `signedAt`, `legacy` (true = created before signatures were required: runs, but no creator trust mark). |
| `PointEvent` | MOI ledger, one row per credit | `reason` `execute` / `creator_execute` / `card_create`; unique `(txHash, account, reason)`; a partial unique index allows one `card_create` per card. |
| `PointClaim` | One row per credited transaction | Primary key `txHash`: one transaction credits exactly one card. `executions` in listings is the card's run count (`lib/card-runs.ts`): router events plus these rows when their transaction emitted no router event, the same number the card page and the dashboard show. |
| `SponsoredCall` | One sponsorship request | Unique `(account, nonce)`, `txHash`, `userOpHash`; `kind` `relay` or `userop`; failed attempts stay and count toward caps. |
| `RelayerTx` | The relayer key's transactions, one per nonce | Single-writer nonce manager, receipt reconciliation, fee bumps, `stuck` state. |
| `UploadedImage` | Uploaded card pictures | Bytes in the database (the host has no persistent disk); `bytes` cleared and `removedAt` set on takedown. See [images.md](./images.md). |

Cards are written once. There is no edit or delete API; the only update is the legacy sign-in-place
endpoint, which changes nothing but the signature fields.

## Server modules (`src/lib`)

| Module | Role |
| --- | --- |
| `call-logic.ts` | The protocol core, framework-free: `toGetResponse`, `toPostResponse`, `stageSummaries`, `reviewOf`, `stageTargets`. Resolves `chain` stages against the seed registry, wraps routable stages in JebiRouter calls, and still serves the legacy templates (`buildForKind`). Throws `CallError(status)`; the route maps `5xx` to "this card cannot be shown/built". |
| `cards.ts` | Publishing: `validateCreateCard` (strict body, `chain` only, lengths, closed options, icon rules via `normaliseIcon`), `verifyCardSignature` (window, EOA recovery, ERC-1271/EIP-7702 on chain), card listings. |
| `points.ts`, `points-ledger.ts`, `reservation.ts` | Receipt verification (routed events, re-derived calldata, batch logs), the locked ledger write and daily caps (Postgres advisory locks). |
| `sealed-receipt.ts` | Reads a receipt and whether its block is sealed (`eth_getBlockByHash` finds it). Used by the points claim, the relayer reconciliation and the bundler's receipt. |
| `onchain-registry.ts` | JebiRegistry reader: curated Verified/Revoked records, 60 s cache, last good copy for 10 min, then fail closed (`unverifiable`). |
| `sponsor.ts`, `sponsor-deps.ts`, `relayer.ts`, `relayer-runtime.ts`, `relayer-tx.ts` | Relayer sponsorship: eligibility, typed-data verification, policy, atomic reservation, fixed gas, nonce manager. |
| `userop.ts`, `erc7677.ts`, `bundler.ts`, `paymaster-deps.ts` | ERC-4337 policy, the ERC-7677 paymaster and the restricted bundler. |
| `images.ts`, `image-session.ts`, `image-store.ts`, `image-deps.ts` | Picture validation, wallet image sessions, capped storage, serving headers, takedown. |
| `config.ts`, `server-config.ts` | `loadConfig(env)` once at boot: a bad value turns off only its feature and is listed under `problems` in `/api/health` (no secret is ever logged). Builds the GIWA client (timeout, optional fallback RPC) and the Ethereum Sepolia client. Exception: the `JEBI_IMAGE_*` values are parsed by the image routes and a bad value makes those routes fail. |
| `stats.ts`, `stats-source.ts`, `stats-api.ts` | Block performance. `stats.ts` (pure, `test/stats.test.ts`): decodes JebiRouter `CallRouted` / `Paid` / `TokenCallRouted`, maps each run to its block (target + selector, card id), adds the verified-runs ledger (`PointClaim`) for runs with no router event, aggregates totals, amounts, 14-day trends and creator earnings. `stats-source.ts`: `eth_getLogs` in 10,000-block chunks from the router's deployment block (`ROUTER_DEPLOY_BLOCK` for the manifest router, else `JEBI_STATS_FROM_BLOCK`), then incrementally with a 64-block reorg window; one in-memory snapshot per instance, rebuilt at most every 30 s; on RPC failure the last events are served with `stale: true`. `stats-api.ts`: response shapes. |
| `http.ts`, `cors.ts`, `rate-limit.ts`, `log.ts`, `db.ts` | Route plumbing, headers, in-memory rate limiter, structured logs, the Prisma singleton. |

## The card runner

The card page, the Cards list and the composer preview render `BakCard` from `@jebi/ui` through
`_components/RunnableCard.tsx`; execution is `_components/useCardRunner.ts`.

`BakState` (`packages/ui/src/BakCard.tsx`): `idle`, `loading` (fetching the next stage),
`executing`, `pending` (has `txHash`), `success` (`hasNext` when another stage follows), `error`;
`steps` counts stages in a one-confirmation batch.

One press:

1. Not connected → the wallet picker connects (and the press stops there). The picker lists every
   wallet announced over EIP-6963 (wagmi's multi-injected discovery), MetaMask first, then OKX
   Wallet; a generic injected connector appears only when nothing announced but `window.ethereum`
   exists. The last choice is remembered in `localStorage` (`jebi.wallet`).
2. Wrong chain → `switchChainAsync` to the stage's chain (91342, or 11155111 for the bridge stage);
   GIWA Sepolia can be added with `wallet_addEthereumChain` (`AddNetworkButton.tsx`).
3. If the stage is sponsorable and the wallet eligible (`/api/sponsor/eligibility`), the button
   reads "Gas free · sponsored" and the press signs a `SponsoredCall` instead of sending
   (`_lib/sponsor-client.ts`); a wallet that cannot sign falls back to the paid path.
4. `POST` the filled `href` (on the site's own origin, `sameOrigin`, whatever host the href names)
   with `{ account }`; show `review.summary`.
5. Check the balance against approvals plus value; short → faucet help, nothing sent.
6. Send the step through `runStepSends` (`packages/core/src/txflow.ts`, shared with the extension):
   an approval the current allowance already covers is skipped; after each approval the runner waits
   for its receipt and then polls the allowance through its own RPC (up to 20 s), because a
   Flashblocks receipt is a preconfirmation and the wallet's RPC may not have the new state yet;
   then it estimates the transaction's gas through its own RPC, adds 25% and passes it as `gas`. An
   estimate that reverts stops the step with the reason (nothing more is sent); "gas limit too high"
   from the wallet becomes a plain retry message. With `NEXT_PUBLIC_FLASHBLOCKS_RPC` set, each
   receipt wait races the canonical RPC against Flashblocks polling (`_lib/flashblocks.ts`); display
   only.
7. `POST /api/points/claim`, retried on `409` (the server credits only once the block is sealed,
   about 1 s after the Flashblocks tick); show `+N MOI`.
8. With `next`, offer *Continue*; `onNext` loads the next stage into the same card, with the 1–3
   minute notice around a cross-chain stage.

**One confirmation.** When the wallet reports EIP-5792 `atomic` for the chain
(`_lib/batch.ts` `supportsAtomicBatch`), consecutive same-chain stages run as one
`wallet_sendCalls` ("Run all N steps", "One confirmation in {wallet}"); refusal codes turn batching
off for the card. With `NEXT_PUBLIC_PAYMASTER_SERVICE_URL` set and a wallet advertising
`paymasterService`, the batch carries the ERC-7677 URL (`paymasterServiceFor`). Keep `_lib/batch.ts`
in step with `apps/extension/utils/wallets.ts`.

**Rejections** (`4001`, or "user rejected/denied") return the card to idle silently. Other wallet
errors are classified in `_lib/errors.ts`.

## Passkey accounts

With `JEBI_PASSKEY=true` a card page offers "Continue with a passkey" to a visitor with no wallet
connected (`b/[shortId]/PasskeyOffer.tsx`). It runs cards of exactly one free block that JEBI may
sponsor and that takes no input (today the GOURD mint, `cardCall` in `_lib/passkey/operation.ts`);
under any other card one line says that it needs a wallet. The code loads on the press.

The account is an official GIWA smart account on EntryPoint v0.9 whose only owner is the passkey
(P-256, resident, user verification required). The first run creates it, so a new visitor sees two
prompts: create, run. A returning one sees one. On another device, or with storage cleared, one extra
prompt finds the account (two if it never ran).

**Finding the account again.** The address follows from the public key, and browsers hand the key over
only at creation. There is no server record: an ECDSA signature gives its key back (`_lib/passkey/keys.ts`).
One signature leaves two candidates. If one of them has an account on chain, that is the one (only the
key's holder can make an account: the factory runs inside a signed operation). Otherwise a second
signature leaves one. So no write has to be trusted, nothing must be saved before a run, and losing the
database or `localStorage` loses no account. `localStorage` keeps only the credential id, the public key
and a run without a result yet.

**Before the prompt** (`flow.ts`, `checkedHash`): the browser builds the call from its own block
registry, asks the server for fees, gas and the paymaster signature, decodes the finished operation
again (same account, same call, no ETH, this passkey as only owner, somebody else pays) and hashes it
itself. The passkey signs that hash. The answer is checked (challenge, site, user verified, key) before
it is sent through `POST /api/bundler/v09`.

**After it.** The run is written down before it is sent and is never sent twice. Without a result the
only choice is "Check again"; once the sponsorship is over, an unused nonce proves that it never ran.

**Points.** Runs through an ERC-4337 EntryPoint earn no points: the claim refuses them
(`assertNotUserOperation` in `lib/points.ts`), and they are not in the card's run count.

Tests: `test/passkey-*.test.ts(x)`, and `test/regression/e2e/passkey-browser.e2e.ts` (Chromium with a
virtual authenticator, the real routes and a local fork of GIWA Sepolia).

## Configuration

Every variable is listed with comments in [`apps/web/.env.example`](../apps/web/.env.example); the
operator view (defaults, secrets, live values) is [operations.md](./operations.md) and
[deployment.md](./deployment.md). The ones a developer meets first:

| Variable | Effect |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Required. |
| `NEXT_PUBLIC_BASE_URL` | Public origin, inlined at build time: every card link, API `href`, `next.href`, sponsor salt and the icon origin are built from it. Production: `https://jebi.app` (not `api.jebi.app` or `www.jebi.app`). |
| `GIWA_RPC`, `GIWA_RPC_FALLBACK`, `JEBI_RPC_TIMEOUT_MS` | Server GIWA RPC, optional fallback, timeout (default 8000 ms). |
| `NEXT_PUBLIC_GIWA_RPC`, `NEXT_PUBLIC_SEPOLIA_RPC`, `SEPOLIA_RPC` | Browser and server RPCs (Sepolia for the bridge stage). |
| `NEXT_PUBLIC_FLASHBLOCKS_RPC` | Fast "confirmed" tick, display only. Off when empty. |
| `JEBI_ROUTER`, `JEBI_FEE_BPS` | Commission router and its fee (must equal the router's on-chain `feeBps`). Off → every call direct. `JEBI_ROUTER_V2` is ignored and reported as a problem. |
| `JEBI_STATS_FROM_BLOCK` | Optional. First block the dashboard scans for router events when `JEBI_ROUTER` is not the manifest's router (a redeployed router). Unset for the manifest router. |
| `JEBI_REGISTRY` | On-chain registry marks. Off → seed flags only. |
| `AMMORA_REFRESH_MINUTES`, `AMMORA_TOP_N`, `AMMORA_MIN_NET_BUY_WETH`, `AMMORA_MAX_PROGRESS_PERCENT` | The live Ammora curve list (15 min, top 20, 0.01 WETH, 90%; `0` minutes = off, static list only). See [registry.md](registry.md#live-options-ammora-curves). |
| `JEBI_RELAYER_KEY`, `JEBI_SPONSOR_*`, `JEBI_RELAYER_*` | Relayer sponsorship and its policy. |
| `JEBI_PAYMASTER`, `JEBI_PAYMASTER_SIGNER_KEY`, `JEBI_PAYMASTER_*`, `JEBI_BUNDLER`, `NEXT_PUBLIC_PAYMASTER_SERVICE_URL` | ERC-7677 paymaster, private bundler, and the client hand-off. |
| `JEBI_PASSKEY`, `JEBI_PASSKEY_RP_ID` | Passkey accounts on card pages (above). Off when empty; needs the v0.9 paymaster and bundler. |
| `JEBI_IMAGE_*`, `JEBI_ADMIN_TOKEN` | Picture uploads and takedown. |
| `JEBI_POINTS_*`, `JEBI_RATE_LIMIT*`, `JEBI_MAX_BODY_BYTES` | Points caps, rate limits, body limit. |
| `STAMP_SCHEMA_UID`, `DEMO_ATTESTATIONS_JSON` | EAS stamp schema for `jebi.eas.stamp`; optional demo Dojang map (keep `{}`; names do not use it). |
| `NEXT_PUBLIC_GITHUB_URL` | Footer GitHub link; empty hides it. The organisation is `https://github.com/JEBI-Labs`; set the repository URL once it exists. |

`NEXT_PUBLIC_*` values are inlined into the client bundle at build time. Contract addresses for the
browser come from `packages/core/src/deployments.ts`, not from environment variables.

## Commands

From the repo root:

```bash
pnpm --filter web dev                          # dev server on :3000 (needs PostgreSQL)
pnpm --filter web build                        # production build
pnpm --filter web start                        # serve the build
pnpm --filter web test                         # vitest
pnpm --filter web lint                         # eslint
pnpm --filter web exec prisma migrate dev      # create/apply migrations (development)
pnpm --filter web exec prisma migrate deploy   # apply migrations (production)
pnpm --filter web exec prisma studio           # browse the tables
```

## Styling

The site uses the "Rail" design system: `src/app/tokens.css` is a verbatim copy of
`design/tokens.css` (dark by default, light opt-in with `data-theme="light"`), imported by
`globals.css` alongside Tailwind v4. Fonts are Geist and Geist Mono via `next/font`.

`BakCard` does not read the site's tokens: `packages/ui/src/styles.ts` is a self-contained CSS string
with Rail fallbacks, so the card renders the same in the extension's Shadow DOM. Hosts may override
`--jebi-card-*` custom properties (font, seal, seed, success, warning, danger, radius). See
[extending.md](./extending.md#styling).
