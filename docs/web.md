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
│   ├── img/cards/*.jpg               the six preset card pictures
│   └── jebi-extension.zip            the HEUNGBU build the site offers for download
├── scripts/                          seed-showcase.mjs, resign-showcase.mjs, sign-legacy-cards.mjs, card-signing.mjs
├── test/                             vitest suites (+ regression/ for the audit findings)
└── src/
    ├── app/
    │   ├── layout.tsx, providers.tsx  fonts, metadata, wagmi + react-query + wallet UI + toasts
    │   ├── tokens.css, globals.css    design tokens ("Rail", copied from design/tokens.css) + Tailwind
    │   ├── page.tsx                   /             landing
    │   ├── b/[shortId]/               /b/{id}       card page (server load + client runner)
    │   ├── compose/                   /compose      composer: BlockPicker, PicturePicker, crop
    │   ├── explore/                   /explore      card listing ("Cards" in the menu)
    │   ├── points/                    /points       leaderboard and wallet history
    │   ├── registry/                  /registry     block list + "List your contract"
    │   ├── guide/                     /guide        setup guide ("Docs" in the menu)
    │   ├── dungji/                    /dungji       permanent redirect to /compose
    │   ├── _components/               BakCard wrappers, useCardRunner, wallet picker, landing, ui kit
    │   ├── _lib/                      client helpers: batch (EIP-5792), flashblocks, sponsor-client, errors, site
    │   └── api/                       route handlers (below)
    └── lib/                           server modules (below)
```

## Pages

| Route | File | Purpose |
| --- | --- | --- |
| `/` | `app/page.tsx` | Landing page. |
| `/b/{shortId}` | `app/b/[shortId]/page.tsx`, `BakClient.tsx` | The card page. The server calls `toGetResponse()` directly (no HTTP hop), with a React `cache()` shared by `generateMetadata` and the page. Open Graph and Twitter images are the card's picture (preset, live upload, or the call-type photograph). Unknown id → `notFound()`. |
| `/compose` | `app/compose/ComposeClient.tsx`, `BlockPicker.tsx`, `PicturePicker.tsx`, `crop.ts` | Pick 1–5 blocks (search, categories, presets "Tip jar", "Free mint", "Bridge, wrap, buy" or "Mint, then tip"), fill creator params, title, description and picture, see a live preview, then sign and publish. |
| `/dungji` | `app/dungji/page.tsx` | `permanentRedirect("/compose")`. The old builder no longer exists. |
| `/explore` | `app/explore/` | Published cards, newest first, with stage summaries and run counts (`GET /api/cards`). |
| `/points` | `app/points/` | MOI leaderboard and a wallet's events. |
| `/registry` | `app/registry/page.tsx`, `ListContract.tsx` | The seed blocks with their on-chain marks, proposals, and the self-registration form. |
| `/guide` | `app/guide/page.tsx` | Wallet, network and faucet setup. The in-site API reference is being added under `/guide`. |

HTML pages carry no security headers of their own (`next.config.ts` sets none); JSON API responses
do (see [protocol.md](./protocol.md#cors-and-headers)).

## API routes

Every route uses the shared plumbing in `lib/http.ts`: CORS and security headers, a capped JSON body
read (`JEBI_MAX_BODY_BYTES`, default 32 KB, `413` above), per-IP and per-wallet rate limits
(`429` with `Retry-After`), and generic `500 internal error` replies with the detail logged
server-side. The in-site API reference (being added under `/guide`) documents each request; the protocol-level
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
| `GET /api/points?account=` · `GET /api/points/leaderboard` | `api/points/**` | Points reads | — |
| `GET /api/sponsor/eligibility` · `POST /api/sponsor` | `api/sponsor/**` | Relayer-sponsored calls | `JEBI_RELAYER_KEY` unset |
| `POST /api/paymaster` | `api/paymaster/route.ts` | ERC-7677 paymaster (JSON-RPC) | `JEBI_PAYMASTER` or `JEBI_PAYMASTER_SIGNER_KEY` unset |
| `POST /api/bundler` | `api/bundler/route.ts` | Restricted private bundler (JSON-RPC) | as above, or no relayer key, or `JEBI_BUNDLER=false` |
| `POST /api/images` · `GET /api/images/config` · `GET`/`DELETE /api/images/{id}` | `api/images/**` | Card picture upload, serving, takedown | `JEBI_IMAGE_UPLOADS=false` (upload), `JEBI_ADMIN_TOKEN` unset (takedown) |
| `GET /api/health` | `api/health/route.ts` | Flags, problems (names only), database, relayer and paymaster bands | — |

## Data model

[`prisma/schema.prisma`](../apps/web/prisma/schema.prisma), provider `postgresql` (`DATABASE_URL`).
Apply migrations with `prisma migrate deploy`.

| Model | Purpose | Notes |
| --- | --- | --- |
| `Blink` | One card (historical name) | `shortId` (unique, 8 chars), `template` (`chain` for every new card; legacy values read only), `creator` (lowercase for new cards), `title`, `description`, `icon` (absolute URL), `params` (JSON string; `chain`: `{ stages: [{ blockId, params, label? }] }`), `contentHash` (unique), `signature`, `signedAt`, `legacy` (true = created before signatures were required: runs, but no creator trust mark). |
| `PointEvent` | MOI ledger, one row per credit | `reason` `execute` / `creator_execute` / `card_create`; unique `(txHash, account, reason)`; a partial unique index allows one `card_create` per card. |
| `PointClaim` | One row per credited transaction | Primary key `txHash`: one transaction credits exactly one card. `executions` in listings counts these rows. |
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
| `onchain-registry.ts` | JebiRegistry reader: curated Verified/Revoked records, 60 s cache, last good copy for 10 min, then fail closed (`unverifiable`). |
| `sponsor.ts`, `sponsor-deps.ts`, `relayer.ts`, `relayer-runtime.ts`, `relayer-tx.ts` | Relayer sponsorship: eligibility, typed-data verification, policy, atomic reservation, fixed gas, nonce manager. |
| `userop.ts`, `erc7677.ts`, `bundler.ts`, `paymaster-deps.ts` | ERC-4337 policy, the ERC-7677 paymaster and the restricted bundler. |
| `images.ts`, `image-session.ts`, `image-store.ts`, `image-deps.ts` | Picture validation, wallet image sessions, capped storage, serving headers, takedown. |
| `config.ts`, `server-config.ts` | `loadConfig(env)` once at boot: a bad value turns off only its feature and is listed under `problems` in `/api/health` (no secret is ever logged). Builds the GIWA client (timeout, optional fallback RPC) and the Ethereum Sepolia client. Exception: the `JEBI_IMAGE_*` values are parsed by the image routes and a bad value makes those routes fail. |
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
6. Send each approval and wait for it, then the transaction. With `NEXT_PUBLIC_FLASHBLOCKS_RPC` set,
   the receipt wait races the canonical RPC against Flashblocks polling (`_lib/flashblocks.ts`);
   display only.
7. `POST /api/points/claim`, retried on `409`; show `+N MOI`.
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

## Configuration

Every variable is listed with comments in [`apps/web/.env.example`](../apps/web/.env.example); the
operator view (defaults, secrets, live values) is [operations.md](./operations.md) and
[deployment.md](./deployment.md). The ones a developer meets first:

| Variable | Effect |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Required. |
| `NEXT_PUBLIC_BASE_URL` | Public origin, inlined at build time: every card link, API `href`, `next.href`, sponsor salt and the icon origin are built from it. |
| `GIWA_RPC`, `GIWA_RPC_FALLBACK`, `JEBI_RPC_TIMEOUT_MS` | Server GIWA RPC, optional fallback, timeout (default 8000 ms). |
| `NEXT_PUBLIC_GIWA_RPC`, `NEXT_PUBLIC_SEPOLIA_RPC`, `SEPOLIA_RPC` | Browser and server RPCs (Sepolia for the bridge stage). |
| `NEXT_PUBLIC_FLASHBLOCKS_RPC` | Fast "confirmed" tick, display only. Off when empty. |
| `JEBI_ROUTER`, `JEBI_FEE_BPS` | Commission router and its fee (must equal the router's on-chain `feeBps`). Off → every call direct. `JEBI_ROUTER_V2` is ignored and reported as a problem. |
| `JEBI_REGISTRY` | On-chain registry marks. Off → seed flags only. |
| `JEBI_RELAYER_KEY`, `JEBI_SPONSOR_*`, `JEBI_RELAYER_*` | Relayer sponsorship and its policy. |
| `JEBI_PAYMASTER`, `JEBI_PAYMASTER_SIGNER_KEY`, `JEBI_PAYMASTER_*`, `JEBI_BUNDLER`, `NEXT_PUBLIC_PAYMASTER_SERVICE_URL` | ERC-7677 paymaster, private bundler, and the client hand-off. |
| `JEBI_IMAGE_*`, `JEBI_ADMIN_TOKEN` | Picture uploads and takedown. |
| `JEBI_POINTS_*`, `JEBI_RATE_LIMIT*`, `JEBI_MAX_BODY_BYTES` | Points caps, rate limits, body limit. |
| `STAMP_SCHEMA_UID`, `DEMO_ATTESTATIONS_JSON` | EAS stamp schema for `jebi.eas.stamp`; optional demo Dojang map (keep `{}`; names do not use it). |
| `NEXT_PUBLIC_GITHUB_URL` | Footer GitHub link; empty hides it. |

`NEXT_PUBLIC_*` values are inlined into the client bundle at build time. Contract addresses for the
browser come from `packages/core/src/deployments.ts`, not from environment variables;
`NEXT_PUBLIC_JEBI_NFT` and `NEXT_PUBLIC_JEBI_NAMES` in `.env.example` are read by no code.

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
