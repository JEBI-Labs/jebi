# Operations: running JEBI with the registry, sponsored gas and the paymaster

Everything an operator needs to run the JEBI web service on Render (or anywhere), including the
optional pieces added in November 2026: the on-chain block registry, sponsored calls through a
JEBI relayer, the ERC-4337 paymaster with its ERC-7677 endpoint, the bundlers, and the block
performance dashboard. Each optional piece is **off when its variable is unset**. The step-by-step
production runbook (Korean) is in the developer handover package, `docs/handover/04-deployment.md`
(not part of the public repository).

## Hosts

| Host | Role |
| --- | --- |
| `https://jebi.app` | **Canonical.** The site and every card link. Build with `NEXT_PUBLIC_BASE_URL=https://jebi.app`. |
| `https://api.jebi.app` | Alias of the same service for API use (`https://api.jebi.app/api/...`), no redirect. DNS live and answering (checked 2026-11-29). Do not use it as `NEXT_PUBLIC_BASE_URL`. |
| `https://www.jebi.app` | `301` to `https://jebi.app` (path and query kept). Not an API base: CORS preflights do not follow redirects. |
| `https://jebi-app.onrender.com` | The Render service `jebi-app` itself. |

All four are accepted as JEBI picture origins and recognised by the extension. The production extension
build uses `WXT_API_BASE=https://jebi.app` and `WXT_EXTRA_HOSTS=www.jebi.app,api.jebi.app,jebi-app.onrender.com`.
The card links a build produces follow `NEXT_PUBLIC_BASE_URL`, so check one after every deploy
(`curl -s https://jebi.app/b/cqkd3ecv | grep -o 'og:url" content="[^"]*'` should show `https://jebi.app/b/…`).

## Contracts (GIWA Sepolia, chain 91342)

Source of truth: [`contracts/deployments/giwa-sepolia.json`](../contracts/deployments/giwa-sepolia.json)
(details and proofs in [contracts.md](contracts.md)).

| Contract | Address | Owner / control | Notes |
| --- | --- | --- | --- |
| JebiRouter | `0x7E05B723abf92141474b7cF6d54c4447828c6f65` | owner: **admin**; treasury: see roles below | The one commission router (ETH `route`/`pay`, tokens `routeToken`); fee vault `0xd70Dd6CBB043e447c429f8bb31F046dE6A3AEd58` |
| JebiRegistry | `0x4668a1dd990041Bc187ac50cb788B0882c3B7f12` | owner: **admin** | Curated blocks; verifies / rejects / removes proposals |
| JebiNames | `0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc` | owner: **admin** (attester ids only) | Dojang-gated on chain |
| JebiNFT | `0xf91DF55310F03943E5aE8737D0F68Fe137819692` | none (ownerless sample) | The sponsorable mint |
| JebiPaymaster (VerifyingPaymaster) | `0x3bbd9429295340fE252F9ceAD9aAFa4763da144a` | owner: **admin**; `verifyingSigner` `0x6a942A5a82b065Dd14010794BB5fd3F1b17Ca675` | Deposit lives in EntryPoint v0.8 |
| EntryPoint v0.8 (canonical) | `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108` | — | |
| Simple7702Account v0.8 (canonical) | `0xe6Cae83BdE06E4c305530e199D7217f42808555B` | — | What EOAs delegate to |

Signing keys are managed by the operator outside the repository:

| Key | Address | Where it is used |
| --- | --- | --- |
| `JEBI_ADMIN_KEY` | `0x33bE20bAb24296974b1632d4DFFA9F8d7435dC30` | Owner of router, registry, names, and paymaster. Used by `configure` and other owner operations. |
| Treasury wallet | `0x3dac4B67d30B75fbb60DE29e1512FD6e953Ca00d` | Receives the router treasury share. |
| `JEBI_PAYMASTER_SIGNER_KEY` | `0x6a942A5a82b065Dd14010794BB5fd3F1b17Ca675` | Web service secret (signs paymaster data). |
| `JEBI_RELAYER_KEY` | `0xe9C76924E9aD08Ea1d85c6bA6343F727bb8afF8D` | Web service secret (sponsored calls, private bundler). |

The demo wallet `0x0a1301df431cC9B855620149B865a3aC62d35A75` (public key, [wallets.md](wallets.md))
only paid deployment gas; it owns nothing current. It still owns the **retired** contracts
(legacy table in [contracts.md](contracts.md#legacy)), which the app no longer reads. The previous
relayer `0x445e725Faa4473605b717f537ed5f948fCEeDDE7` holds about 0.003 ETH that only the founder can
sweep (its key is not in this hand-off).

## Environment variables (web service)

"Secret" = never commit, set in Render as `sync: false`. "Unset" = what happens without it.

| Variable | Secret | Default | What it does | Unset |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | yes | — | PostgreSQL connection string | app does not start |
| `NEXT_PUBLIC_BASE_URL` | no | `http://localhost:3000` | Public origin in card links (build time); production `https://jebi.app` | links point at localhost |
| `GIWA_RPC`, `NEXT_PUBLIC_GIWA_RPC` | no | public RPC | Server / browser RPC for GIWA Sepolia | viem default |
| `GIWA_RPC_FALLBACK` | no | — | Second server RPC, used when `GIWA_RPC` fails or times out | single RPC |
| `JEBI_RPC_TIMEOUT_MS` | no | `8000` | Timeout of every server RPC call (one retry) | 8 s |
| `SEPOLIA_RPC`, `NEXT_PUBLIC_SEPOLIA_RPC` | no | public | Ethereum Sepolia (bridge stage) | viem default |
| `STAMP_SCHEMA_UID` | no | | The event stamp block's EAS schema | see [web.md](web.md) |
| `DEMO_ATTESTATIONS_JSON` | no | `{}` | Extra "demo" source for the creator's Dojang trust badge and sponsorship eligibility. **No longer used for names** (JebiNames checks Dojang on chain). Keep `{}` | real Dojang only |
| `JEBI_ROUTER` | no | — | **The** commission router: ETH `route`/`pay` and token `routeToken` | calls built directly |
| `JEBI_FEE_BPS` | no | `100` | Commission bps quoted and sent as `maxFeeBps` (must match on-chain `feeBps`, or routed transactions revert `FeeAboveMax`) | 1% |
| `AMMORA_REFRESH_MINUTES` | no | `15` | Minutes between refreshes of the live Ammora curve list (see [registry.md](registry.md#live-options-ammora-curves)); `0` turns it off | 15 min |
| `AMMORA_TOP_N`, `AMMORA_MIN_NET_BUY_WETH`, `AMMORA_MAX_PROGRESS_PERCENT` | no | `20`, `0.01`, `90` | How many Ammora curves are offered, the minimum 7-day net buy (WETH) and the progress cap toward graduation | 20, 0.01, 90% |
| `AMMORA_WINDOW_BLOCKS`, `AMMORA_SCAN_CHUNK_BLOCKS`, `AMMORA_SCAN_PARALLEL` | no | `604800`, `9000`, `4` | Net-buy window (blocks), `eth_getLogs` range (at most 9000) and requests in flight for the Ammora scan | 7 days, 9000, 4 |
| `JEBI_ROUTER_V2` | — | — | **Removed.** Ignored with a logged warning if still set | — |
| `JEBI_STATS_FROM_BLOCK` | no | — | First block the block performance dashboard (`/api/stats*`) scans for router events, used only when `JEBI_ROUTER` is not the router in `contracts/deployments/giwa-sepolia.json` (whose deployment block is built in). Set it to the deployment block of a redeployed router | manifest router: built-in block; other router: no router figures (`source.problem: "unscannable"`) |
| `NEXT_PUBLIC_GITHUB_URL` | no | — | Repository link in the site footer (build time). The organisation is `https://github.com/JEBI-Labs`; set the repository URL once it exists | no GitHub link shown |
| `NEXT_PUBLIC_FLASHBLOCKS_RPC` | no | — | ~200 ms "confirmed" ticks (build time) | canonical receipts only |
| `JEBI_REGISTRY` | no | — | On-chain registry: `onchain` facts, on-chain verification gate (fails closed to `unverifiable` when unreadable), "List your contract" form | seed file only |
| `JEBI_RELAYER_KEY` | **yes** | — | Relayer private key: turns on `/api/sponsor*` and the "Gas free · sponsored" path; sender of the private bundler | sponsorship off (cards unchanged) |
| `JEBI_SPONSOR_DAILY_PER_WALLET` | no | `3` | Relayer-sponsored calls per wallet per rolling 24 h (failed attempts count). The live test site runs `10` since 2026-11-30 (raised from 1 for recording day); choose the production value | 3 |
| `JEBI_SPONSOR_DAILY_GLOBAL` | no | `200` | Relayer-sponsored calls overall per rolling 24 h. The live test site runs `100` since 2026-11-30 (was 30) | 200 |
| `JEBI_SPONSOR_COOLDOWN_SECONDS` | no | `30` | Seconds between two sponsored calls of one wallet | 30 s |
| `JEBI_SPONSOR_GAS_LIMIT` | no | `150000` | Fixed gas limit of every relayed call; a call estimating more is refused | 150k |
| `JEBI_SPONSOR_REQUIRE_DOJANG` | no | `true` | Only DOJANG-verified wallets/accounts are sponsored (relayer and paymaster) | required |
| `JEBI_RELAYER_MIN_BALANCE_WEI` | no | `500000000000000` (0.0005 ETH) | Below this the relayer refuses: "sponsorship is paused" | 0.0005 ETH |
| `JEBI_RELAYER_MAX_FEE_WEI` | no | `20000000` (0.02 gwei) | Highest `maxFeePerGas` the relayer pays (replacements ≤ 2×) | 0.02 gwei |
| `JEBI_RELAYER_TIP_WEI` | no | `1000000` (0.001 gwei) | Priority fee of relayer transactions | 0.001 gwei |
| `JEBI_RELAYER_MAX_PENDING` | no | `4` | Unmined relayer transactions at which sponsorship pauses | 4 |
| `JEBI_RELAYER_STUCK_SECONDS` | no | `90` | Unmined for this long → replaced with +25% fees (3×), then "stuck" (pauses sponsorship) | 90 s |
| `JEBI_PAYMASTER` | no | — | Paymaster address for `/api/paymaster` and `/api/bundler` | both off |
| `JEBI_PAYMASTER_SIGNER_KEY` | **yes** | — | The paymaster's `verifyingSigner` key | both off |
| `JEBI_PAYMASTER_DAILY_PER_WALLET` | no | `2` | Signed UserOperations per sender per rolling 24 h | 2 |
| `JEBI_PAYMASTER_DAILY_GLOBAL` | no | `50` | Signed UserOperations overall per rolling 24 h | 50 |
| `JEBI_PAYMASTER_TIP_CAP_WEI` | no | `2000000` (0.002 gwei) | Highest `maxPriorityFeePerGas` signed; `maxFeePerGas` ≤ 2 × basefee + this | 0.002 gwei |
| `JEBI_PAYMASTER_MAX_FEE_WEI` | no | `20000000` (0.02 gwei) | Absolute ceiling on a signed `maxFeePerGas` | 0.02 gwei |
| `JEBI_PAYMASTER_MAX_OP_COST_WEI` | no | `10000000000000` (0.00001 ETH) | Worst-case charge of one op to the deposit (all gas limits × maxFeePerGas) | 0.00001 ETH |
| `JEBI_PAYMASTER_TTL_SECONDS` | no | `120` | Lifetime of a paymaster signature (≥ 30) | 2 min |
| `JEBI_PAYMASTER_MIN_DEPOSIT_WEI` | no | `500000000000000` (0.0005 ETH) | Below this EntryPoint deposit nothing is signed | 0.0005 ETH |
| `JEBI_BUNDLER` | no | `true` | `false` turns off `/api/bundler` while keeping `/api/paymaster` | on with both keys |
| `JEBI_POINTS_DAILY_PER_ACCOUNT` | no | `20` | Credited stages per executor per rolling 24 h | 20 |
| `JEBI_POINTS_DAILY_PER_ACCOUNT_PER_CARD` | no | `2` | Credited stages per executor on one card per 24 h | 2 |
| `JEBI_POINTS_FREE_DAILY_PER_ACCOUNT` | no | `5` | Credited free steps (no value moved) per executor per 24 h | 5 |
| `JEBI_POINTS_DAILY_PER_CARD` | no | `20` | Creator credits per card per 24 h | 20 |
| `JEBI_POINTS_DAILY_PER_CREATOR` | no | `50` | Creator credits per creator per 24 h, all cards | 50 |
| `JEBI_RATE_LIMIT` | no | `true` | `false` disables the in-memory per-IP / per-wallet limiter (not recommended) | on |
| `JEBI_RATE_LIMIT_WRITE_PER_MIN` | no | `20` | POST requests per IP per minute, per endpoint | 20 |
| `JEBI_RATE_LIMIT_READ_PER_MIN` | no | `120` | RPC-backed GETs per IP per minute, per endpoint | 120 |
| `JEBI_RATE_LIMIT_ACCOUNT_PER_MIN` | no | `10` | Writes per wallet per minute, per endpoint | 10 |
| `JEBI_MAX_BODY_BYTES` | no | `32768` | Hard request-body limit of JSON endpoints (413 above) | 32 KB |
| `NEXT_PUBLIC_PAYMASTER_SERVICE_URL` | no | — | ERC-7677 URL the card runner passes in `wallet_sendCalls` when a wallet advertises `paymasterService` for GIWA (build time). Set it only once `/api/paymaster` answers. | never passed |
| `JEBI_IMAGE_UPLOADS` | no | `true` | Creator picture uploads (`POST /api/images`); presets work either way ([images.md](images.md)) | uploads on |
| `JEBI_IMAGE_DAILY_PER_WALLET` | no | `10` | Uploads per wallet per UTC day | 10 |
| `JEBI_IMAGE_DAILY_GLOBAL` | no | `500` | Uploads overall per UTC day | 500 |
| `JEBI_IMAGE_COOLDOWN_SECONDS` | no | `3` | Seconds between two uploads from one wallet | 3 |
| `JEBI_ADMIN_TOKEN` | **yes** | — | Bearer token for the picture takedown `DELETE /api/images/{id}` (≥ 16 characters) | takedown off |
| `JEBI_FEATURED_CREATORS` | no | — | Official wallets whose cards the home page hero deals first, e.g. `0x18c9bC617aE03be5D877e49598c1485AE28EaC18` (comma-separated) | hero ranks all cards by runs |
| `JEBI_FEATURED_CARDS` | no | — | Card short ids dealt first in the hero, in this order, before the official wallets' other cards (comma-separated) | official wallets' cards newest first |
| `JEBI_FEATURED_EXCLUDE` | no | — | Card short ids never dealt in the hero (official or not) and never listed in the `/explore` spotlight; they stay in the `/explore` deck and at their link | nothing excluded |
| `JEBI_EMBED_PARTNERS` | no | — | Partner sites allowed to frame `/embed/<shortId>`: `<slug>=<origin>[ <origin>...]`, comma-separated. To enable the first partner: `ammora=https://ammora.org` ([Card embeds](#card-embeds)) | no site may frame a card |
| `JEBI_EMBED_SPONSOR` | no | — | Partner slugs whose frames may use sponsored gas (comma-separated) | frames always run paid |
| `JEBI_EMBED_EXCLUDE` | no | — | Card short ids and creator addresses that never render in a frame (comma-separated) | nothing excluded |
| `JEBI_EMBED_OPEN` | no | `false` | `true`: any https site may frame a card, in restricted mode; partner Referers keep partner mode ([Card embeds](#card-embeds)) | partner allowlist only |
| `JEBI_EMBED_ALLOW_LOOPBACK` | no | — | Local testing only: accept `http://localhost` / `http://127.0.0.1` frame origins under `next start`. Never on a deployed service | refused in production |

Every value is validated once at boot (`apps/web/src/lib/config.ts`). A malformed value turns **its
feature off** and is logged as an `{"event":"config_problem"}` line (and listed by name in
`GET /api/health` → `problems`); it never crashes card pages or unrelated routes.

### The home page hero

The hero fan (12 cards) comes from `GET /api/cards?featured=1` (`apps/web/src/lib/featured.ts`):
first `JEBI_FEATURED_CARDS` in the listed order, then the rest of the `JEBI_FEATURED_CREATORS`
wallets' cards newest first; the remaining slots go to other creators' cards by runs (the count
`/api/stats` uses: router events plus verified runs), most first, ties newest first, then to cards
without a run, newest first. `JEBI_FEATURED_EXCLUDE` keeps a card out of both groups without
deleting it. A card whose blocks no longer resolve is never dealt. With nothing set, every slot is
ranked by runs. `/explore` and the default `GET /api/cards` order are unchanged.

To change it: edit the variables in the Render dashboard (service `jebi-app` → Environment) and
save; the values are read once at start, so the change applies after the restart Render does on
save ("Save and deploy"; no rebuild needed). Each instance also caches the hero for a minute and
browsers for 30 s. A malformed entry is skipped and reported as a `featured` config problem.
Publishing the featured cards: `pnpm --filter @jebi/contracts publish-featured` (see
`contracts/scripts/publish-featured.ts`).

### Card embeds

Another site shows one card with an iframe of `/embed/<shortId>`; its visitors run the card there
with their own wallet. Site docs: `/guide/embed` ("Embed a card"). The proxy
(`apps/web/src/proxy.ts`, `apps/web/src/lib/embed-partners.ts`) runs on every path except build
assets: only a path that is exactly `/embed/<shortId>` (case-sensitive `^/embed/[0-9a-z]{4,16}$`;
no trailing slash, nested segment or encoded slash) may be framed. Every other path, `/EMBED/…` and
`/API/…` included, gets `X-Frame-Options: DENY` and `frame-ancestors 'none'` (`/api/*` routes keep
their own CSP from `lib/cors.ts`).

**Two modes.** `JEBI_EMBED_OPEN` decides which applies; it is off unless set to `true`.

| | Open off (default) | Open on (`JEBI_EMBED_OPEN=true`) |
| --- | --- | --- |
| Who may frame | the `JEBI_EMBED_PARTNERS` origins (all of them), or nobody when empty | a request whose `Referer` origin is a partner's: that partner's origins only (**partner mode**); any other request, the Referer missing or unknown: `frame-ancestors https:` (**restricted mode**; never `*`, `http:` or `data:`) |
| Cards | signed, Dojang-verified creator, registry blocks, steps resolve, not excluded | partner mode: the same; restricted mode: also **recipient-safe** (below) |
| Running | in the frame with the visitor's wallet, behind the visibility gate | partner mode: the same; restricted mode: **never in the frame**. The button reads "Run on jebi.app" and opens `https://jebi.app/b/<id>` in a new tab. The restricted render has no wallet layer at all: no wagmi, no EIP-6963 discovery, no read of `window.ethereum`, no inputs |
| Sponsored gas | partner slug in `JEBI_EMBED_SPONSOR` | partner mode: the same; restricted mode: never |
| On the card | block trust, the fee line when the card has a commission, and a footer `jebi.app · Dojang verified` with an icon link to the card page | restricted mode adds "Shown on another site. Check the amount and the wallet prompt." and `Site: <domain> <origin>` (the domain in bold, e.g. `verify-x.com`), or `Site: unknown site` |

The Referer is set by the browser: a page cannot forge another site's, only strip it (then the
request is restricted). `?partner=` is never trusted in open mode. Every `/embed/<id>` response has
`Cache-Control: private, no-store`, so no cache can serve one class's policy to another; the proxy
also sends `Vary: Referer`, but Next 16 replaces `Vary` on app pages with its own list
(`build/templates/app-page.js`), so `no-store` is what is relied on.

- **Partner origins:** `JEBI_EMBED_PARTNERS`, read at runtime by the proxy. The code default is
  empty. Each origin is exactly `https://host[:port]` (no path, no `*`); scheme and host are
  lowercased when parsed. List every origin a partner serves from (apex, `www.`, app subdomain,
  staging). One malformed entry turns partner framing off entirely and logs a `config_problem`
  line with `feature: "embed"`. The header shows the partner's origins to anyone. Plain
  `http://localhost` / `http://127.0.0.1` origins (and, in restricted mode, the same loopback hosts
  next to `https:`) are only accepted when `NODE_ENV` is not `production`, or with
  `JEBI_EMBED_ALLOW_LOOPBACK=true`, which is for a local `next start` only: never set it on a
  deployed service.
- **Value to set when enabling the first partner** (Render dashboard, service `jebi-app` →
  Environment; not in `render.yaml`):

  ```
  JEBI_EMBED_PARTNERS=ammora=https://ammora.org
  ```

  Add `https://www.ammora.org` or other origins after the slug, space-separated, if Ammora serves
  the page from them too. Opening embeds to every site is a separate decision:
  `JEBI_EMBED_OPEN=true`.
- **Which cards render:** signed, by a Dojang-verified creator, every block in the registry, steps
  that still resolve, and neither the short id nor the creator address in `JEBI_EMBED_EXCLUDE`. In
  restricted mode, also recipient-safe. Anything else renders "This card can't be embedded." with
  a link to jebi.app (HTTP 404); a database or network failure renders "This card did not load."
  instead. Sites should hard-code short ids and never build the iframe `src` from user input.
- **Recipient-safe** (`packages/core/src/recipient-safety.ts`, read from each block's definition,
  never its id): everything a step sends (ETH, tokens, approvals, NFTs) goes to the runner's own
  account or to a contract fixed in the seed. Refused: a creator-picked target, a target from a
  live catalog, a plain ETH send, a `creatorAddress` argument (a referrer or tip path), any
  creator- or runner-chosen address or bytes input without a static closed list, and any other
  free input (an amount, a number, a string) unless it is reviewed as payee-safe in
  `PAYEE_SAFE_INPUTS`. That opt-in is bound to the block's spec hash (the hash the on-chain registry
  pins), so any change to the block, or a deployment with other addresses, drops it and the block
  is refused until it is reviewed again; it lives beside the definitions so the pinned hashes stay
  as they are. Every approval in the seed is an exact amount (a numeric input or a fixed amount),
  never unlimited; the core tests assert it. JEBI router commission (a fixed router, a capped fee)
  is allowed and shown on the card as its fee line. The seed today:

  | Block | Restricted mode | Why refused |
  | --- | --- | --- |
  | `jebi.eth.transfer` | refused | creator-picked recipient; plain ETH send |
  | `ammora.curve.buy` | refused | creator-picked curve; pays the creator's address (referrer) |
  | `ammora.swap.buy` | refused | target from a live catalog; pays the creator's address (referrer) |
  | `ammora.tamm.buy` | refused | pays the creator's address (referrer) |
  | `sae.launchpad.buy` | refused | creator-chosen token address |
  | `jebi.nft.mint`, `jebi.eas.stamp`, `jebi.names.claim`, `giwa.bridge.deposit-eth`, `giwa.weth.wrap`, `giwa.dojang.verify`, `giwa.upname.register`, `giwa.faucet.test-token`, `ammora.tamm.stake`, `sae.teth.claim`, `giwater.earn.deposit`, `giwater.sentusd.deposit`, `giwater.yzsyrup.deposit`, `giwater.swap.eth-buy`, `quadrix.qduo.faucet`, `quadrix.qduo.create`, `quadrix.qduo.redeem` | allowed | |

- **No input from the parent page:** the embed reads only the `partner` slug from its URL (and only
  with open embeds off). Amounts, picks and steps are typed by the runner (in a partner frame, or on
  jebi.app); nothing in the query or hash reaches the card. The embed registers no `message`
  listener, and text or files dragged into the frame are dropped (typed paste still works).
- **Visibility gate (partner mode only):** the run button reads "Run on jebi.app" (a new tab)
  until the whole card surface (title, description, inputs, button, footer) is entirely in view
  (IntersectionObserver v1) **and** IntersectionObserver v2 reports it visible (not covered,
  faded, filtered, scaled down or rotated), and the frame is not zoomed below 0.75 of its size
  (`devicePixelRatio`). Without IntersectionObserver v2 (Firefox, Safari, iOS) it never opens:
  those visitors run the card on jebi.app. Presses in the 600 ms after it opens are ignored, and
  one wallet request runs at a time. Restricted mode needs no gate: it has nothing to run.
- **Sponsored gas:** off in every frame unless the partner's slug is in `JEBI_EMBED_SPONSOR`
  (decided in the server render), and never in restricted mode. Leave it empty until the wallet test
  matrix ([wallets.md](wallets.md)) shows the typed-data prompt naming jebi.app.
- **Logs:** each frame load logs `{"event":"embed_view","shortId","partner","mode","site",
  "embeddable","reason"}` (`mode` is `partner`, `restricted` or `closed`; `site` the Referer origin in
  restricted mode). With open embeds off, `partner` is the `?partner=` slug only when it is
  configured, the request has `Sec-Fetch-Dest: iframe` and the Referer's origin is one of that
  partner's origins; otherwise `null`. A run's claim carries a self-reported `via` (`embed` or
  `embed:<slug>`), logged as `via_self_reported` in the `points_claim` line. No points effect.
- **Kill switches** apply on the next frame load (frames already open keep running until
  reloaded): unset `JEBI_EMBED_OPEN` (unknown sites can no longer frame cards); empty
  `JEBI_EMBED_PARTNERS` (partner framing off; with open embeds on, partner sites fall back to
  restricted mode); remove a slug from `JEBI_EMBED_SPONSOR`; add short ids or creator addresses to
  `JEBI_EMBED_EXCLUDE` (those cards stop rendering in every mode). A Render env change restarts the
  service without a rebuild (see the hero section above); the time it takes has not been measured.

The snippet (the card page's **Copy embed code**, shown when the card can be embedded: with open
embeds on, only for a recipient-safe card; otherwise only while partners are configured). `SHORTID`
matches `^[0-9a-z]{4,16}$`, `TITLE` is the card title with `& " ' < >` HTML-escaped, and `?partner=SLUG`
is added only for a partner when open embeds are off:

```html
<iframe src="https://jebi.app/embed/SHORTID" title="JEBI card: TITLE" width="100%" height="472" style="max-width:500px;border:0;border-radius:24px;color-scheme:light" loading="lazy"></iframe>
```

472 px is the tallest content measured at 320 and 360 px wide, rounded up: 464 px for a two-step
card with an amount field in partner mode at 320 wide (restricted mode, risk line included: 458 px).
Notes that appear while a card runs in a partner frame may scroll inside it. `color-scheme:light` keeps the
iframe's colour scheme equal to the embed page's, so its canvas stays transparent around the card.
No `allow` attribute and no `sandbox`: a sandbox without `allow-popups` blocks "Run on jebi.app".

**Adversarial checks** (Playwright against a local production build, `next start` with
`JEBI_EMBED_OPEN=true`; partner `http://localhost:4173`, unknown site `http://127.0.0.1:4174`, a
stand-in wallet that records requests). The gate scenarios (1 to 4, 11) run in partner mode,
since a restricted frame has no wallet path. All passed on 2026-12-03 (44 of 44, plus 28 of 28 with
open embeds off):

| # | Scenario | Result |
| --- | --- | --- |
| 1 | Frame at `opacity:0` and `0.05` over a decoy button | Gate shut ("Run on jebi.app"); the decoy click opened a jebi.app tab, no wallet request |
| 2 | `transform: scale(0.3)`, `rotate(1deg)`, `zoom: 0.3` and `0.6`, offscreen | Gate shut. `scale(1.5)` (upscaled, nothing hidden) leaves it open, as intended |
| 3 | Cropped by the parent; the title area covered by a near-transparent overlay; `pointer-events:none` on the iframe | Gate shut; with `pointer-events:none` clicks never reach the card |
| 4 | `sandbox` `""`, `allow-scripts`, `+allow-same-origin`, `+allow-popups` | Renders in every case, no wallet request without a click; the jebi.app tab opens only with `allow-popups` |
| 5 | Unknown site frames a partner page that frames the embed; unknown site frames the embed directly | Refused by `frame-ancestors <partner>`; directly: restricted mode, "Run on jebi.app", no wallet request |
| 6 | Partner page with `referrerpolicy="no-referrer"`; `?partner=demo` / `?partner=ammora` from an unknown site | Restricted ("Site: unknown site"); the spoofed slug is ignored |
| 7 | Partner Referer, non-partner ancestor | Refused (same as 5) |
| 8 | `?amount=5&stage=1&recipient=…&curve=…` and `#amount=9&stage=1` | Ignored: empty amount, step 1 of 2, nothing shown or placed in an input or link |
| 9 | 500 `postMessage`s (strings, JSON-RPC, router-shaped, wallet-provider-shaped) | Nothing changes, no wallet request, no error |
| 10 | Restricted: send-ETH tip, Ammora swap, legacy, unverified creator, excluded creator, unknown id | "This card can't be embedded."; the tip card still renders on a partner site |
| 11 | 20 clicks every ~30 ms while the gate opens (partner) | No wallet request before the settle delay, exactly one in total |
| 12 | Links; Next router `push('/points')` inside the frame; `window.open` | All links `target=_blank` (jebi.app, wallet install pages, faucets); the push ends on a refused page; `window.open` opens a new tab |
| 13 | `/EMBED/…`, `/Embed/…`, `/embed/…/x`, `/embed%2F…`, `/API/x` from both sites | Refused |
| 14 | Dark page at 320 px, with and without `color-scheme:light` on the iframe | Canvas below the card transparent in both; footer one row |

**Review PoCs** (`pw-mask-tx.js`, `pw-nov2.js`, `pw-adv.js`, `pw-ref.js` and a provider probe that
counts every read of `window.ethereum`, every call on it and every EIP-6963 discovery request),
rerun against the same build:

| Attack | Restricted mode | Partner mode |
| --- | --- | --- |
| `mask-image` making the frame invisible, two blind clicks | Button opens jebi.app; 0 provider reads, 0 calls, 0 discovery | **Residual:** the gate stays open (IntersectionObserver v2 does not see masks), a click reaches the wallet's connect prompt |
| `opacity:0` without IntersectionObserver v2 (Firefox, Safari stand-in) | 0 provider reads | Gate shut, "Run on jebi.app" |
| Opaque box over the title and description (`coverTop230`, `coverTop214`) | 0 provider reads | Gate shut (the whole surface is watched) |
| `no-referrer`, plain page | 0 provider reads | n/a (no Referer = restricted) |
| A partner-origin redirect framed by a hostile page | Restricted (the Referer is the hostile page): the tip card is refused | n/a |
| A hostile opener navigating a partner popup's frame | Blocked by the browser | Blocked by the browser |

Manual checks that remain: real wallet extensions inside partner frames (injection, which origin
their prompt names, network switching), and a CSS filter or `mix-blend-mode` on a partner iframe
(IntersectionObserver v2 should report it; not run).

**Residual risks** (accepted, or for partners to handle):

- **The wallet prompt names jebi.app, not the host site.** In a partner frame the wallet shows the
  frame's origin (expected; not confirmed per wallet), so a runner cannot tell from the prompt which
  site embedded the card. Restricted mode avoids it by running on jebi.app only.
- **`mask-image` on a partner iframe** hides the card without closing the gate. Partners are
  trusted origins; the wallet prompt is still the control.
- **Social engineering.** A page can describe a card falsely around the frame ("free airdrop") or
  coach a runner through jebi.app; the card's own title, trust line, fee and the wallet prompt are
  what tell the truth.
- **Lookalike domains.** The risk line names the embedding domain, but `verify-x.com` and
  `verlfy-x.com` look alike; nothing checks for that.
- **Partners hosting user content.** A partner origin that lets users publish HTML or iframes lends
  its partner mode to them. Partners should embed only short ids they chose.
- **Partner vault and pool admins are trusted.** Recipient-safe means "fixed seed contract", not
  "contract that cannot change": an upgradeable vault, a pool owner or a token admin can still
  change what a step does.
- **Focus and blur timing.** A host page can watch focus leave it and come back (when the runner
  clicks into the frame or a wallet popup opens) and infer that a run started; no card content
  leaks.
- **Creator MOI from embeds.** Runs a host page brings in earn the card's creator MOI within the
  existing daily caps (`perCardDaily`, `perCreatorDaily`), as runs from anywhere do.

Smoke check after a deploy (`/embed/` lists the partners or says `https:`, the others say `'none'`):

```bash
for p in / /b/zgtf819e /EMBED/zgtf819e /embed/zgtf819e; do echo "== $p"; curl -sI -H "Referer: https://example.com/" "https://jebi.app$p" | grep -iE '^(x-frame-options|content-security-policy|cache-control):'; done
```

Feature switches, in short: registry = `JEBI_REGISTRY`; relayer sponsorship = `JEBI_RELAYER_KEY`;
paymaster endpoint = `JEBI_PAYMASTER` + `JEBI_PAYMASTER_SIGNER_KEY`; built-in private bundler = all
three; wallet paymaster capability = `NEXT_PUBLIC_PAYMASTER_SERVICE_URL`. `render.yaml` carries the
non-secret values and declares the two secrets with `sync: false`, so the sponsorship pieces stay
off until an operator pastes the secrets in the Render dashboard.

## Running the web service

Render (`render.yaml`, service `jebi-app`): build = `pnpm install … && prisma generate && prisma migrate
deploy && pnpm --filter web build`; start = `cd apps/web && NODE_OPTIONS=--max-old-space-size=320
./node_modules/.bin/next start` (see [deployment.md](./deployment.md#render-start-command)). The build applies the
migrations, all additive: `20261129150000_sponsored_call` (`SponsoredCall`),
`20261129180000_uploaded_image`, and `20261130100000_security_hardening` (web audit fixes: card
proof columns on `Blink` with every existing card marked `legacy`; `SponsoredCall.kind`; the
`PointClaim` table, back-filled from existing execute credits; a partial unique index making the
creation bonus once per card; the `RelayerTx` table). Locally:

```bash
pnpm install
cp apps/web/.env.example apps/web/.env      # fill DATABASE_URL etc.
pnpm --filter web exec prisma migrate deploy
pnpm --filter web dev                        # or: build && start
```

Endpoints added: `GET /api/health`, `GET /api/registry/{slug}`, `GET /api/sponsor/eligibility`, `POST /api/sponsor`,
`POST /api/paymaster` (JSON-RPC: `pm_getPaymasterStubData`, `pm_getPaymasterData`),
`POST /api/bundler` (JSON-RPC: `eth_chainId`, `eth_supportedEntryPoints`,
`eth_estimateUserOperationGas`, `eth_sendUserOperation`, `eth_getUserOperationReceipt`). Each
answers 404 (`… is not enabled`) when its variables are unset. Also: `GET /api/stats`,
`/api/stats/blocks`, `/api/stats/blocks/{id}`, `/api/stats/creators/{account}` (block performance and
creator earnings; [protocol.md](protocol.md#block-statistics-apistats)). They need no secret; without
`JEBI_ROUTER` they report only the verified-runs ledger. The first request after a start scans the router's
logs from its deployment block (a few seconds); the snapshot is then refreshed at most every 30 s per
instance, and an RPC failure serves the last events with `stale: true`.

### Security headers

`apps/web/next.config.ts` sets, for every page and static file: `Strict-Transport-Security:
max-age=63072000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy:
strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`
and `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()`.
`/api/*` gets only the HSTS header there; its own headers (open CORS, `nosniff`, no framing,
`default-src 'none'`) come from `apps/web/src/lib/cors.ts`. `apps/web/src/proxy.ts` repeats `X-Frame-Options: DENY`
(and `frame-ancestors 'none'` outside `/api/`) on every path whatever its letter case, since
config header sources match case-insensitively. `/embed/<shortId>` is the exception: it gets
the same headers without `X-Frame-Options` and CSP, and `apps/web/src/proxy.ts` adds its
`frame-ancestors` ([Card embeds](#card-embeds)). There is no full script CSP on pages on
purpose (Next's inline bootstrap would need per-request nonces; wallets inject scripts). Because HSTS
includes subdomains, every host under `jebi.app` must serve HTTPS. Checked on `https://jebi.app` on
2026-11-29.

## Bundler

Two options; JEBI itself needs neither for relayer sponsorship.

1. **Built in, restricted: `POST /api/bundler`.** On when `JEBI_RELAYER_KEY`, `JEBI_PAYMASTER` and
   `JEBI_PAYMASTER_SIGNER_KEY` are set (and `JEBI_BUNDLER` is not `false`). It is **not a general
   bundler**: it accepts only UserOperations this service signed (the `SponsoredCall` row written at
   signing) whose live JEBI paymaster signature covers exactly the op, re-runs the full policy (sender
   code, call re-derivation, fees ≥ the current basefee so the relayer is refunded), claims the row
   with its `userOpHash` atomically (no duplicates, one op in flight per sender), simulates
   `handleOps` with `eth_call`, and sends it from the relayer through the nonce manager with an
   explicit gas limit (the op's limits + 60k) and the op's own fees. `eth_estimateUserOperationGas`
   answers fixed limits for the sponsorable call (no `eth_estimateGas`). Proven on chain through the
   app before the hardening (see [contracts.md](contracts.md#jebipaymaster-verifyingpaymaster)).
2. **General: Pimlico Alto as its own Render service** — `render.bundler.yaml` (build Alto's
   Dockerfile from its repository; configure with `ALTO_*` variables: RPC, EntryPoint v0.8,
   `op-stack`, safe mode, executor and utility keys as secrets). What was and was not verified
   against Alto's sources is written at the top of that file; test it before pointing wallets at
   it. Wallets/SDKs then use its URL as their bundler and `/api/paymaster` as their paymaster.

## Funding and monitoring

`GET /api/health` (no secrets, no amounts, cached 15 s, 30/min per IP) is the monitoring endpoint:

```json
{ "ok": true, "features": { "router": true, "registry": true, "sponsorship": true, "paymaster": false, "bundler": false, "rateLimit": true, "rpcFallback": false },
  "problems": [], "database": "ok",
  "relayer": { "balance": "ok|low|paused|unknown|off", "queue": "ok|busy|stuck|unknown|off", "pending": 0, "oldestPendingSeconds": 0 },
  "paymaster": { "deposit": "ok|low|paused|unknown|off" }, "sponsorship": "on|paused|off" }
```

Bands: `ok` ≥ 4 × the floor, `low` ≥ the floor, `paused` below it (`JEBI_RELAYER_MIN_BALANCE_WEI`,
`JEBI_PAYMASTER_MIN_DEPOSIT_WEI`). Point an uptime monitor at it and alert when `ok` is false or a
band leaves `ok`. Reading it also reconciles up to ten pending relayer transactions.

| What | How to read it | Top up |
| --- | --- | --- |
| Relayer gas | The explorer page of `0xe9C7…aF8D`, or `eth_getBalance` on the RPC. Below `JEBI_RELAYER_MIN_BALANCE_WEI` the site says "sponsorship is paused" and cards fall back to paid. | Send ETH to the relayer address. Funded with 0.003 ETH at setup. |
| Paymaster deposit | `EntryPoint.balanceOf(0x3bbd…144a)` or `VerifyingPaymaster.getDeposit()`. When empty, `handleOps` fails with `AA31 paymaster deposit too low`. | `VerifyingPaymaster.deposit()` with value (anyone), or `PAYMASTER_DEPOSIT=0.01 … pnpm --filter @jebi/contracts deploy:all` (tops up to that amount). The admin can `withdrawTo`. |
| Usage | `SponsoredCall` (`kind` relay / userop; `status` pending → submitted → mined / reverted, or failed; userop rows signed → sending → submitted), `RelayerTx` (one row per relayer nonce: sent / mined / reverted / failed / stuck), `PointClaim` (one row per credited transaction). | — |

Costs on GIWA Sepolia today: a sponsored JebiNFT mint ≈ 0.0000002 ETH of relayer gas; a sponsored
UserOperation ≈ 0.0000002 ETH from the paymaster deposit plus the bundler's own gas.

## Sponsorship policy

Relayer calls (`apps/web/src/lib/sponsor.ts`) and paymaster signatures (`apps/web/src/lib/userop.ts`,
`erc7677.ts`) share the block set and the DOJANG rule; their caps are separate (`SponsoredCall.kind`).

- **What**: only `sponsorable` blocks (today the JebiNFT mint), re-derived server-side from the card.
- **Who**: DOJANG-verified wallets (`JEBI_SPONSOR_REQUIRE_DOJANG`); for the relayer, an EOA or an EOA
  delegated to Simple7702Account (any other code is refused); for the paymaster, an EOA delegated to
  Simple7702Account only.
- **How much**: per-wallet and global rolling-24 h caps and a per-wallet cool-down, **reserved
  atomically before any send or signature** (`lib/reservation.ts`: count → decide → insert under a
  PostgreSQL advisory lock); failed attempts count. Relayer balance floor; relayer queue health.
- **Relayer transactions**: fixed gas limit (`JEBI_SPONSOR_GAS_LIMIT`), fees 2 × basefee + tip capped
  by `JEBI_RELAYER_MAX_FEE_WEI`, explicit nonce from the single-writer manager (`lib/relayer-tx.ts`,
  table `RelayerTx`), receipts reconciled, a stuck transaction replaced (+25%, up to 3×) then marked
  `stuck`, which pauses sponsorship. EIP-712 signatures at most 1 hour, nonce single use, domain bound
  to this deployment (version 2, `verifyingContract` = JebiRouter, `salt` from the site origin).
- **Change**: edit the environment variables and redeploy (no code change).

### Paymaster and bundler policy

A UserOperation is signed only if it provably does one sponsorable JEBI call:

| Check | Rule |
| --- | --- |
| EntryPoint / chain | v0.8 `0x4337…f108`, chain 91342; no `factory`/`initCode`, no in-op 7702 authorization |
| Sender | on-chain code (canonical RPC, read now, fail closed) exactly `0xef0100 ‖ 0xe6Ca…555B` |
| Call | `callData` exactly `execute(target, value, data)` (no batch, no trailing bytes); equal to the call the card in the ERC-7677 `context` `{ card, stage }` derives for the sender |
| Gas limits | `callGasLimit` ≤ 200k, `verificationGasLimit` ≤ 150k, `preVerificationGas` 45k–100k, `paymasterVerificationGasLimit` ≤ 100k, `paymasterPostOpGasLimit` = 0 |
| Fees | `maxPriorityFeePerGas` ≤ tip cap; 1.25 × basefee < `maxFeePerGas` ≤ min(2 × basefee + tip cap, ceiling) |
| Cost | (all gas limits) × `maxFeePerGas` ≤ `JEBI_PAYMASTER_MAX_OP_COST_WEI`; deposit ≥ `JEBI_PAYMASTER_MIN_DEPOSIT_WEI` |
| Who / how many | DOJANG; per-sender and global daily caps reserved atomically before signing |
| Validity | `validUntil` = now + `JEBI_PAYMASTER_TTL_SECONDS` (120 s) |

At today's prices (basefee ≈ 323 wei, tip ≈ 0.001 gwei) one signed op can cost the deposit at most
550k × 2.0e6 wei ≈ 0.0000011 ETH; at the ceilings, 0.00001 ETH (0.5% of a 0.002 ETH deposit).
Batches (`executeBatch`) and router calls are not sponsored by the paymaster.

## Which features are safe to enable, and with what limits

| Feature | Safe to enable? | Settings |
| --- | --- | --- |
| Card creation | yes | defaults; set `JEBI_ADMIN_TOKEN` for picture takedowns |
| MOI points | yes, as a capped counter (still not a currency) | `JEBI_POINTS_*` defaults |
| Relayer sponsorship (`JEBI_RELAYER_KEY`) | yes | per wallet 1–3, global ≤ 100 (the test site runs 10 / 100 since 2026-11-30 for recording; a wallet past its cap sees "Gas only" on the mint card), `JEBI_RELAYER_MIN_BALANCE_WEI` = what you are prepared to lose subtracted from the funded balance, DOJANG on, `DEMO_ATTESTATIONS_JSON={}` |
| Paymaster (`JEBI_PAYMASTER_SIGNER_KEY`) | yes, on the test service, with a small deposit | per wallet 2, global ≤ 50, defaults for fees/cost/TTL, deposit ≤ 0.002 ETH; keep `NEXT_PUBLIC_PAYMASTER_SERVICE_URL` unset until a wallet sends `context` |
| Private bundler | yes, together with the paymaster | relayer funded ≥ 4 × its floor; `JEBI_BUNDLER=false` to keep only the ERC-7677 endpoint |

**Recommended production posture for the paymaster:** re-enabling `JEBI_PAYMASTER_SIGNER_KEY` on the
public test service is acceptable after these fixes: the worst case is bounded and small (≤ 50 ops/day
× ≤ 0.00001 ETH = 0.0005 ETH/day at the ceilings, ≈ 0.00006 ETH/day at today's prices), every signed
op performs the sponsored mint from a Simple7702 account, and the caps cannot be raced. Keep the
deposit small (the admin can `withdrawTo` at any time), keep DOJANG required and the demo addresses
out of `DEMO_ATTESTATIONS_JSON`. No known wallet sends the ERC-7677 `context` yet, so the endpoint
mainly serves JEBI's own scripts until then. For mainnet, still: an external audit, the admin on a
multisig, and an alert on the deposit band.

## What to watch, and how to respond to abuse

Every decision is a JSON log line: `sponsor_decision`, `paymaster_decision`, `bundler_decision`
(`decision` = sent / signed / refused / failed, with `reason`, account, card), `relayer_sent`,
`relayer_settled`, `relayer_replaced`, `relayer_stuck` (error), `points_claim` (with `capped`),
`card_created`, `card_refused`, `config_problem` (error), `error` (unexpected exceptions; clients get
only "internal error"). No key, signature or request body is ever logged.

| Symptom | Response |
| --- | --- |
| `/api/health` relayer `paused` / deposit `paused` | Top up, or leave it paused: the site falls back to paid steps. |
| `relayer.queue` = `stuck` | A relayer transaction could not be mined after 3 replacements. Check it on the explorer; once it is mined or its nonce is used, the next reconcile clears it. If it is truly dropped, set its `RelayerTx.status` to `failed` (SQL) to resume. |
| Many `refused` with `account`/`global` for few accounts | Expected cap hits; lower `JEBI_SPONSOR_DAILY_GLOBAL` / `JEBI_PAYMASTER_DAILY_GLOBAL` if the budget burns faster than planned. |
| A wallet or IP hammering endpoints | 429s are automatic; add a Cloudflare rule for that IP; for a wallet, lower the per-wallet caps or remove its DOJANG demo attestation. |
| Paymaster deposit falling faster than `signed` lines × cost | Unset `JEBI_PAYMASTER_SIGNER_KEY` (both endpoints go off), `withdrawTo` the deposit with the admin key, investigate. |
| Points farming suspicion | `PointClaim` shows executor, card and `free` per transaction; delete the offending `PointEvent` rows; tighten `JEBI_POINTS_*`. |

## Key rotation

- **Relayer** (`JEBI_RELAYER_KEY`): generate a new key, fund it, replace the secret, redeploy, then
  sweep the old relayer's ETH. Nothing on chain references the relayer.
- **Paymaster signer** (`JEBI_PAYMASTER_SIGNER_KEY`): `verifyingSigner` is immutable, so rotation =
  a new paymaster: remove `VerifyingPaymaster` from the manifest's `contracts`, run `deploy:all` with
  the new `PAYMASTER_SIGNER` (it is deployed from `JEBI_ADMIN_KEY`, so the admin owns it), set
  `JEBI_PAYMASTER` and the secret, redeploy the web service, and `withdrawTo` the old deposit with the
  admin key. Rotate immediately if the signer key may have leaked.
- **Admin** (`JEBI_ADMIN_KEY`): every owned contract is Ownable2Step. From the old admin call
  `transferOwnership(newAdmin)` on JebiRouter, JebiRegistry, JebiNames and the VerifyingPaymaster, then
  from the new admin `acceptOwnership()` on each; check `owner()`. Move the treasury with
  `JebiRouter.setTreasury(new)` and withdraw the old treasury's balances (`withdraw`, `withdrawToken`).
  Update `roles` in the manifest. `renounceOwnership` is disabled on JebiRouter, JebiRegistry and
  JebiNames, but **not on the VerifyingPaymaster** (the vendored eth-infinitism `BasePaymaster`, plain
  Ownable2Step): never call it there. Without an owner nobody can `withdrawTo` the EntryPoint deposit or
  `unlockStake`/`withdrawStake`, so the deposit would be locked for good.

The 2026-11-29 keys were generated for this setup and written only to the operator hand-off file
`secrets/jebi-ops-v2.env` (mode 600, outside the repository); no key is in any committed file, log or
document. The previous session's `jebi-ops.env` (old relayer and signer) is superseded.

## Pre-launch checklist

- [x] Ownership of router, registry, names and paymaster on a fresh key (the admin) from deployment;
      treasury = admin. Old routers retired, old paymaster deposit withdrawn.
- [x] Relayer key and paymaster signer rotated (new paymaster).
- [ ] Move the admin to a multisig (Safe) and put `setCall(s)` / `setFee` behind a timelock before
      mainnet; keep the admin key offline (it is never needed on the web service).
- [x] Server hardening (web audit, 2026-11-30): paymaster policy and atomic caps (PM-01/02/03,
      P-1…P-5), private bundler (B-1…B-3), relayer gas limit, code check, nonce manager (S-1/S-2/S-4),
      points bound to cards and router events (M-1…M-4, V2-04), signed card creation and strict
      validation (C-1/C-2/C-4), rate limits, body limits, generic errors, boot validation, RPC fallback,
      `/api/health` (O-1/O-2). Regression tests in `apps/web/test/regression/`.
- [x] Showcase cards signed by the demo wallet (all seven `creator.signed: true`, 2026-11-29).
- [x] Canonical hosts: `jebi.app` (site), `api.jebi.app` (API alias), `www.jebi.app` → apex; page
      security headers in `next.config.ts`. After every deploy, check that card links use `https://jebi.app`.
- [ ] Set `JEBI_SPONSOR_DAILY_PER_WALLET`, `JEBI_SPONSOR_DAILY_GLOBAL`, `JEBI_RELAYER_MIN_BALANCE_WEI`
      for the expected traffic; keep `JEBI_SPONSOR_REQUIRE_DOJANG=true`; keep `DEMO_ATTESTATIONS_JSON={}`.
- [ ] Fund the relayer and the paymaster deposit; point a monitor at `GET /api/health` and alert on
      `ok: false` and on any band other than `ok`.
- [ ] `GET /api/stats` answers with `source.problem: null`; after a router redeploy set
      `JEBI_STATS_FROM_BLOCK` (or update the manifest and `ROUTER_DEPLOY_BLOCK`).
- [ ] Set the secret `JEBI_ADMIN_TOKEN` so uploaded pictures can be taken down ([images.md](images.md)),
      and watch the size of the `UploadedImage` table.
- [ ] Run `pnpm --filter @jebi/contracts check-registry` after every seed change, then `configure`.
- [ ] Run `configure` now and then (e.g. daily) so the router allows the Ammora curves the site
      offers (`GET /api/ammora/curves`, `routed: false` ones are built without commission until then).
- [ ] Review pending proposals (`/registry` → "Proposed, awaiting review"); `verify`, `reject` or `remove`.
- [ ] Only then set `NEXT_PUBLIC_PAYMASTER_SERVICE_URL` and rebuild.
- [ ] External audit of JebiRouter, JebiRegistry and JebiNames (unaudited by a third party); the
      paymaster is the eth-infinitism sample.
