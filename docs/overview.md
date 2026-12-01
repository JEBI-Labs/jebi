# JEBI overview

Start here. This page says what JEBI is, the words the code and docs use, how the pieces fit
together and where each one lives. Every statement was checked against the code and the public
live site (`https://jebi.app`; `https://api.jebi.app` is an alias of the same service for API use and
`www.jebi.app` redirects to `jebi.app`; the Render service is `https://jebi-app.onrender.com`) on 2026-11-29.

## What JEBI is

JEBI turns a link into a **card** that runs on-chain calls on GIWA Sepolia (chain 91342). A creator
composes a card from **blocks**, whitelisted contract functions from GIWA and partner projects, signs
it once ("Sign to publish. No gas.") and shares its link `/b/{shortId}`. Anyone who opens the link
on the site, or sees it in their X timeline with the HEUNGBU extension, can run it with their own
wallet without leaving the page.

Every card carries trust information read live on chain: whether the creator is verified by
**Dojang** (GIWA's EAS-based identity layer) and whether every block is verified in the on-chain
**JebiRegistry**. Unverified creators and blocks are shown with a warning; nothing is blocked.

Revenue comes from the **JEBI router**: routable steps go through `JebiRouter`. They carry a 1%
commission, included in the amount the runner enters; 70% of it goes to the card's creator, 30% to
the JEBI treasury. (On chain the router forwards the routed amount in full and charges its fee on
top of it; the server sizes the routed amount so that both fit in what was typed.) Creators see and withdraw what their cards earned on `/points`, and every block's usage is
public on the block performance dashboard. **MOI points** reward running cards and creating cards that
others run.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **block** | One contract function in the JEBI registry: target, ABI signature, where each argument comes from, optional approvals, routing and sponsorship flags. 18 seed blocks today ([registry.md](./registry.md)). |
| **call** | A card with one block. |
| **chain call** | A card with 2–5 blocks run in order on the same card; a stage may run on Ethereum Sepolia (the GIWA bridge deposit). |
| **card** | One stored, creator-signed definition (`template: "chain"`, 1–5 stages), opened as `/b/{shortId}`. |
| **stage** | One step of a card. |
| **creator** | The wallet that signed the card; receives the creator share of commissions and creator points. |

Names you will meet in the code:

| Name | What it is |
| --- | --- |
| `BakCard` | The card component in `packages/ui`, shared by the site and the extension (from 박, gourd). |
| **HEUNGBU** | The Chrome extension (흥부, from the folk tale of Heungbu and the swallow 제비, JEBI). |
| **Dojang** | 도장, seal: GIWA's identity attestation, read through DojangScroll. |
| **MOI** | 모이, bird feed: MOI points, and the extension's "Send MOI" tip to a tweet author. |
| `Blink`, `/api/blinks` | Historical names of the card database model and the publish endpoint. They are only names; the product says *card*. |
| Legacy templates | `transfer`, `mint`, `stamp`, `name`, `flow`: card types from the first version. Stored ones still read and run; new ones cannot be created. |

## What a card does when it runs

1. The renderer fetches `GET /api/calls/{shortId}`: title, picture, stages, trust (creator Dojang,
   every block's registry status), the commission of the current stage, and the inputs to collect.
2. The user presses the button. The wallet is connected and switched to the stage's chain.
3. The renderer fetches `POST /api/calls/{shortId}?stage=n&…`: the unsigned transaction, any ERC-20
   approvals, the commission, and a plain-words **review** of what the wallet will be asked.
4. The wallet sends the approvals, then the transaction. The runner skips an approval the allowance
   already covers, waits after an approval until its own RPC shows the new allowance, and passes its
   own gas estimate (+25%) for the call (`packages/core/src/txflow.ts`). GIWA Flashblocks (~200 ms
   preconfirmations) make the "confirmed" tick fast; it is display only.
5. The renderer claims MOI points (`POST /api/points/claim`); the server verifies the receipt on chain.
6. If there is a next stage, the same card advances.

The renderers never build transactions themselves: the server does, from the stored card and the
registry. The full wire format is [protocol.md](./protocol.md).

## Features (live on the test site)

| Feature | What it does | Where it lives |
| --- | --- | --- |
| Compose and publish | `/compose` (and the extension's Compose tab): pick 1–5 blocks, fill creator params, title, description and picture, preview, sign an EIP-712 `PublishCard` to publish. Only `chain` cards can be created. | `apps/web/src/app/compose/`, `apps/web/src/lib/cards.ts`, `packages/core/src/card-proof.ts` |
| Card page | `/b/{shortId}`: a standalone page with only the card (no site navigation; own minimal top bar with the wallet button), a trust line, a **Details** disclosure, Copy link / Share on X and "More cards on JEBI"; share image = the card picture. On a phone without a wallet the button becomes **Open in a wallet app** (MetaMask / OKX deep links, built and unit-tested, not yet checked on a real phone). `/explore` ("Cards") lists published cards. | `apps/web/src/app/b/[shortId]/`, `apps/web/src/app/_lib/open-in-wallet.ts`, `apps/web/src/app/explore/` |
| Block registry | 18 seed blocks (JEBI, GIWA, Ammora, SAE, Giwater, Quadrix), registered and verified in `JebiRegistry` with a spec hash (`ammora.tamm.buy` and `ammora.tamm.stake` once `ammora-configure` has run). `/registry` lists them and lets contract owners propose their own ("List your contract"). | `packages/core/src/blocks.seed.ts`, `blocks.ts`, `onchain.ts`, `apps/web/src/lib/onchain-registry.ts` |
| Dojang trust | Creator check on every render: Upbit attester, then the GIWA testnet attester, then an optional demo map. Unsigned legacy cards never show the mark. | `packages/core/src/dojang.ts` |
| Commission routing | ETH `route`/`pay` and token `routeToken` through `JebiRouter` + `JebiFeeVault`: 1% fee on the routed amount (included in a typed amount), 70/30 creator/treasury, `maxFeeBps` guard, fee on what the target actually spent. | `packages/core/src/router.ts`, `contracts/contracts/JebiRouter.sol` |
| Amount and text inputs | Large amount figure with unit, preset chips, Max and the wallet's balance; the typed amount is the total spent, commission included. Text inputs are checked as you type against the rule the server sends (`pattern`, length, `hint`). A blocked button points to the field to fix ("Enter an amount ↑"). | `packages/ui/src/amount.ts`, `BakCard.tsx` |
| Block performance dashboard | `/registry/performance` and `/registry/{blockId}`: runs, wallets, amounts routed and commission per block, 14-day trend, recent runs and cards per block. Measured from JebiRouter events, plus the verified-runs ledger for blocks not called through the router. Same data at `GET /api/stats*`. | `apps/web/src/lib/stats.ts`, `stats-source.ts`, `stats-api.ts`, `apps/web/src/app/registry/` |
| Creator earnings | `/points`: commission ready to withdraw (read from JebiRouter `claimable` / `claimableToken`), a Withdraw button per asset, lifetime share per card; `/points?account=0x…` read only. | `apps/web/src/app/points/Earnings.tsx`, `GET /api/stats/creators/{account}` |
| Landing and API reference | `/`: a playable link-to-card sequence, a mini composer (six example blocks and a link to all of them), an earnings calculator, live numbers, and a slim band of registry blocks fixed under the header. `/guide/api`: every endpoint with examples. | `apps/web/src/app/page.tsx`, `_components/landing/`, `apps/web/src/app/guide/api/` |
| Card pictures | Six house presets or a creator upload (cropped and re-encoded in the browser, wallet-signed image session, stored in PostgreSQL, operator takedown). | `apps/web/src/lib/images.ts`, `packages/ui/src/picture.ts`, [images.md](./images.md) |
| MOI points | +10 to the runner, +5 to the creator when someone else runs the card, +20 to the creator once per card on its first verified run by someone else; every claim verified against the receipt; daily caps. Publishing alone earns nothing. | `packages/core/src/points.ts`, `apps/web/src/lib/points.ts`, `points-ledger.ts` |
| Gas sponsorship (relayer) | Sponsorable blocks (today `jebi.nft.mint`) can run "Gas free · sponsored": the user signs an EIP-712 `SponsoredCall` (domain v2, salted per deployment) and the JEBI relayer sends it. Dojang-verified wallets, daily caps. | `apps/web/src/lib/sponsor.ts`, `relayer-tx.ts` |
| Gas sponsorship (paymaster) | ERC-7677 endpoint for an ERC-4337 VerifyingPaymaster on EntryPoint v0.8. On server-side; no wallet uses it yet ([tech-roadmap.md](./tech-roadmap.md#current-status)). | `apps/web/src/lib/userop.ts`, `erc7677.ts` |
| Wallets | Wallet picker over EIP-6963 discovery (MetaMask and OKX Wallet first, any other announced wallet listed), `window.ethereum` only as a fallback when nothing announces. One-confirmation chain calls over EIP-5792 when a wallet offers atomic batching. | `apps/web/src/app/_components/wallet.tsx`, `_lib/batch.ts`, `apps/extension/entrypoints/injected.ts` |
| HEUNGBU extension | Runs cards inside the X timeline, adds a JEBI menu to every tweet (Send MOI, Reply with a card, Compose a card, Mint this post, View profile) and a panel (Cards, Compose, Send, Me). | `apps/extension/`, [extension.md](./extension.md) |
| `.jebi` names | `JebiNames`: one soulbound name per wallet, claimable only by Dojang-verified wallets (checked by the contract on DojangScroll). Used to resolve X handles for Send MOI. | `contracts/contracts/JebiNames.sol` |
| Health | `GET /api/health`: feature flags, problems (names only), database, relayer and paymaster bands. | `apps/web/src/app/api/health/route.ts` |
| Security headers | Pages: HSTS, `nosniff`, referrer policy, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, permissions policy. API: its own CORS and `default-src 'none'` headers plus HSTS. | `apps/web/next.config.ts`, `apps/web/src/lib/cors.ts` |

## Architecture

```
  Browser                                        Next.js server (Render)          PostgreSQL
  ┌───────────────────────────────┐              ┌─────────────────────────────┐  ┌──────────────┐
  │ Site: /, /b/{id}, /compose,   │  /api/calls  │ route handlers  /api/*      │  │ Blink (card) │
  │ /explore, /points, /registry, │─────────────▶│ lib/call-logic.ts (GET/POST)│─▶│ PointEvent   │
  │ /registry/performance, /guide │  /api/blinks │ lib/cards.ts   (publish)    │  │ PointClaim   │
  ├───────────────────────────────┤  /api/points │ lib/points.ts  (verify)     │  │ SponsoredCall│
  │ HEUNGBU on x.com              │  /api/sponsor│ lib/sponsor.ts, relayer-tx  │  │ RelayerTx    │
  │  content script (Shadow DOM)  │  /api/images │ lib/userop.ts, erc7677      │  │ UploadedImage│
  │  page script (EIP-6963 bridge)│  /api/health │ lib/images.ts               │  └──────────────┘
  │  background worker (fetch/RPC)│  /api/stats  │ lib/stats*.ts (router logs) │
  │                               │─────────────▶│ uses @jebi/core             │
  └──────────────┬────────────────┘              └──────────────┬──────────────┘
                 │ wallet: MetaMask, OKX, other EIP-6963        │ eth_call, receipts, relayer sends
                 ▼                                              ▼
  ┌──────────────────────────────────────────────────────────────────────────────────────────────┐
  │ GIWA Sepolia (91342): JebiRouter + JebiFeeVault · JebiRegistry · JebiNames · JebiNFT ·      │
  │ VerifyingPaymaster + EntryPoint v0.8 · DojangScroll · EAS · partner contracts                │
  │ Ethereum Sepolia (11155111): GIWA OptimismPortal (bridge stage)                              │
  └──────────────────────────────────────────────────────────────────────────────────────────────┘
  Cloudflare sits in front of the public site. Flashblocks RPC is polled by browsers for display only.
```

Contract addresses are in [`contracts/deployments/giwa-sepolia.json`](../contracts/deployments/giwa-sepolia.json)
(generated into `packages/core/src/deployments.ts`); the current set was deployed on 2026-11-29 and
is owned by a dedicated admin key. Older addresses in that file's `legacy` section are retired.

## Monorepo layout

```
JEBI/
├── apps/
│   ├── web/                    Next.js 16: site pages and every /api/* route
│   │   ├── prisma/             schema.prisma (PostgreSQL, 6 models) + migrations
│   │   ├── public/             .well-known/calls.json, img/cards/* presets, jebi-extension.zip
│   │   ├── scripts/            operator scripts (showcase cards, re-signing legacy cards)
│   │   └── src/
│   │       ├── app/            pages (/, /b/[shortId], /compose, /explore, /points, /registry,
│   │       │                   /registry/performance, /registry/[id], /guide, /guide/api;
│   │       │                   /dungji redirects to /compose) and api/*
│   │       └── lib/            server logic: call-logic, cards, points, sponsor, relayer,
│   │                           userop/erc7677/bundler, images, stats, config, rate limits
│   └── extension/              HEUNGBU, Chrome MV3 (WXT + React)
├── packages/
│   ├── core/                   shared logic: chain constants, blocks + seed, builders, router,
│   │                           Dojang, registry reader, card signing, sponsor typed data, points
│   └── ui/                     BakCard + its CSS, amount logic, picture rules, embedded thumbnails
├── contracts/                  Hardhat: JebiRouter (+JebiFeeVault), JebiRegistry, JebiNames,
│                               JebiNFT, vendored ERC-4337 VerifyingPaymaster; deployments/
├── design/                     the "Rail" design system: tokens, logo, fonts, card photographs
└── docs/                       this handbook, audits, handover package
```

`packages/core` and `packages/ui` have no build step: the consuming app (Next.js, WXT) compiles
their `src/` directly.

## Docs index

| Document | What you'll find |
| --- | --- |
| [protocol.md](./protocol.md) | The calls protocol: GET/POST wire shapes, stages, commission, review, errors, signed publishing, sponsored-call typed data; the stats endpoints. The site's `/guide/api` has the same reference with examples. |
| [registry.md](./registry.md) | Block format, the seed blocks, adding a block, chain cards, commission routing, the on-chain registry, sponsored gas, MOI points. |
| [web.md](./web.md) | `apps/web`: pages, API routes, data model, server modules, the card runner, configuration. |
| [extension.md](./extension.md) | HEUNGBU: detection, mounting, wallet bridge, worker messages, runner, tweet menu, panel, environment. |
| [images.md](./images.md) | Card pictures: presets, uploads, validation, storage, takedown. |
| [contracts.md](./contracts.md) | The contracts, their functions, ownership, deployments and audit status. |
| [tech-roadmap.md](./tech-roadmap.md) | What is live, what is server-side only, what waits on wallets, and the roadmap. |
| [deployment.md](./deployment.md), [operations.md](./operations.md) | Hosting, environment, secrets, runbooks and limits. |
| [extending.md](./extending.md) | Adding blocks, routed and sponsorable blocks, pictures, renderers; styling. |
| [wallets.md](./wallets.md) | The test wallets. |
| [audit/web-audit.md](./audit/web-audit.md), [audit/contracts-audit.md](./audit/contracts-audit.md) | The 2026-11-29 audits, each with a status section. |

`docs/superpowers/**` is a historical design archive from the first build. It does **not** describe
the current system.
