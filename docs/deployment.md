# Deployment runbook

Taking JEBI from a development checkout to production. Three independent tracks — web, extension,
contracts — plus secrets handling and the tunnel technique used for live demos.

The contracts are **already deployed** to GIWA Sepolia and can be reused as-is; see
[the deployed instances table](./contracts.md#deployed-instances).

---

## Web

### 1. SQLite → Postgres

Development uses a SQLite file. Serverless and multi-instance hosts need a real database — a
SQLite file on an ephemeral filesystem loses every BAKSSI on redeploy, and concurrent instances do
not share it at all.

**Change the datasource:**

```prisma
// apps/web/prisma/schema.prisma
datasource db {
  provider = "postgresql"   // was: "sqlite"
  url      = env("DATABASE_URL")
}
```

The `Blink` model itself needs no changes. Every field maps cleanly: `String` → `text`,
`DateTime` → `timestamp(3)`, `@default(cuid())` and `@default(now())` are both Prisma-side.

**Regenerate the migration.** The existing migration under
`apps/web/prisma/migrations/20260726171140_init/` is SQLite DDL — quoted identifiers, `DATETIME`,
`TEXT NOT NULL PRIMARY KEY` — and Postgres will not accept it. `migration_lock.toml` also pins
`provider = "sqlite"` and will refuse a provider switch. There is nothing to preserve (no
production data yet), so replace them:

```bash
rm -rf apps/web/prisma/migrations
pnpm --filter web exec prisma migrate dev --name init
```

Run that against a scratch Postgres instance, with `DATABASE_URL` pointing at it. It writes a fresh
Postgres migration and a `migration_lock.toml` reading `provider = "postgresql"`. Commit both.

**Environment:**

```
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/jebi?schema=public
```

Managed Postgres behind a connection pooler (Neon, Supabase, PgBouncer) usually also wants
`?pgbouncer=true&connection_limit=1` on a serverless host, and some providers want `sslmode=require`.
Check your provider's Prisma guidance.

**Apply migrations on deploy** — never `migrate dev` in production, which can prompt and can reset:

```bash
pnpm --filter web exec prisma migrate deploy
```

### 2. Build and host

Any Node host that can run `next start` works, as does Vercel. There is no custom server, no
websocket, and no background job.

**Vercel:** set the project root to `apps/web`. Because this is a pnpm workspace with
`workspace:*` dependencies on `@jebi/core` and `@jebi/ui`, the install must run from the repo root
— configure the install command as `pnpm install --frozen-lockfile` at the root and the build as
`pnpm --filter web build`. Prisma also needs its client generated during the build; if the host
does not run `postinstall`, prepend it:

```
pnpm --filter web exec prisma generate && pnpm --filter web build
```

**Any Node host:**

```bash
pnpm install --frozen-lockfile
pnpm --filter web exec prisma generate
pnpm --filter web exec prisma migrate deploy
pnpm --filter web build
pnpm --filter web start          # serves on :3000 unless PORT is set
```

### 3. Environment for production

Full descriptions in [web.md](./web.md#environment-matrix). What changes for production:

| Variable | Production value |
| --- | --- |
| `DATABASE_URL` | The Postgres URL |
| `NEXT_PUBLIC_BASE_URL` | The real origin, e.g. `https://jebi.link` — **no trailing slash** |
| `GIWA_RPC` | `https://sepolia-rpc.giwa.io/`, or a private node |
| `NEXT_PUBLIC_GIWA_RPC` | Public by definition — never a keyed endpoint |
| `STAMP_SCHEMA_UID` | `0x3860d251444a5711833a5e2dd0529e2a925ca6b3e11953cbb470e42e3bcbefd7` |
| `DEMO_ATTESTATIONS_JSON` | `{}` (names are Dojang-gated on chain now; see operations.md) |
| `NEXT_PUBLIC_JEBI_NFT` | `0xf91DF55310F03943E5aE8737D0F68Fe137819692` |
| `NEXT_PUBLIC_JEBI_NAMES` | `0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc` |

Two traps:

- **`NEXT_PUBLIC_*` are inlined at build time.** They must be set when `next build` runs, not only
  at runtime. Changing one requires a rebuild, not a restart.
- **`NEXT_PUBLIC_BASE_URL` is the origin baked into every `href` the API emits.** Wrong here and
  cards render but nobody else can execute them, because `links.calls[].href` and `next.href` point
  at the wrong host. Set it before the first build.

`DEMO_ATTESTATIONS_JSON` is parsed at module load with no error handling — malformed JSON throws
during import and takes the route down. Validate it before deploying:

```bash
node -e "JSON.parse(process.env.DEMO_ATTESTATIONS_JSON); console.log('ok')"
```

### 4. Verify

```bash
curl -s https://YOUR_DOMAIN/.well-known/calls.json
curl -s https://YOUR_DOMAIN/api/calls/SOME_SHORT_ID | head -c 400
curl -s -i -X OPTIONS https://YOUR_DOMAIN/api/calls/SOME_SHORT_ID | grep -i access-control
```

Check that the `href` values in the `GET` response carry your production origin, and that
`creator.dojang` is populated rather than `{ verified: false, source: null }` for a wallet you know
is attested — a `false` there usually means `DEMO_ATTESTATIONS_JSON` or `GIWA_RPC` is wrong.

### 5. Open Graph images

`/b/{shortId}` sets `openGraph.images = [meta.icon]` — the creator-supplied absolute URL, used
unchanged. Consequences worth planning for:

- **The image is arbitrary remote content.** It is never fetched, validated, resized, or proxied by
  the server. Anyone who can create a BAKSSI controls what appears in the unfurl of a link bearing
  your domain. That is a reputational surface: consider validating the URL at creation, proxying
  through an image optimiser, or restricting `icon` to an upload endpoint you control.
- **No fallback exists.** A dead or slow `icon` URL yields a blank unfurl. A static default OG image
  for missing or unreachable icons is a cheap improvement.
- **Card size.** X and most unfurlers want a large image (1200×630 for `summary_large_image`). Small
  square icons render as a thumbnail. If you want a designed unfurl rather than the raw icon,
  generate one per BAKSSI with Next's `ImageResponse` at `/b/[shortId]/opengraph-image.tsx` — that
  route does not exist today.
- **Scale.** Nothing here is cached beyond Next's defaults, and every unfurl bot hitting
  `/b/{shortId}` triggers a database read plus a DOJANG RPC call. Cache the metadata response if
  links get popular.

---

## Extension release

### 1. Point it at production and rebuild

```
# apps/extension/.env
WXT_API_BASE=https://jebi.link
WXT_JEBI_NAMES=0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc
```

Both are baked in at build time. Then:

```bash
pnpm --filter extension test
pnpm --filter extension compile
pnpm --filter extension build
```

### 2. Review host permissions

Before a Chrome Web Store submission, edit `host_permissions` in
[`apps/extension/wxt.config.ts`](../apps/extension/wxt.config.ts). The development list is:

| Host | Keep for the store? |
| --- | --- |
| `https://x.com/*`, `https://twitter.com/*` | **Keep** — the timeline it runs in |
| `https://t.co/*` | **Keep** — required to unwrap X's link redirects |
| `https://jebi.link/*`, `https://*.jebi.link/*` | **Keep** — the production calls API |
| `https://sepolia-rpc.giwa.io/*` | **Keep** — receipt polling and MOI name resolution |
| `http://localhost:3000/*` | **Drop** — a plaintext localhost permission on a public listing is a review flag and serves no user |
| `https://*.trycloudflare.com/*` | **Drop** — a wildcard over a public tunnel provider means any tunnel could serve cards to your users; this is the riskiest entry in the list |

Keep a `wxt.config.ts` variant for development if you want both, but ship the narrow list. Reviewers
ask why each host is needed; every entry above has a one-sentence answer, which is the point.

Also worth stating in the listing: the extension requests **no** `permissions` beyond hosts, stores
nothing, and sends no telemetry. Its only network calls are the calls API, the GIWA RPC, and t.co.

### 3. Package

```bash
pnpm --filter extension zip
```

WXT writes a store-ready zip under `apps/extension/.output/`. Upload it at the
[Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole). You will
need: a one-time developer registration fee, a privacy policy URL, screenshots, a 128×128 icon
(already at `public/icon/128.png`), and a justification for each host permission.

Bump `version` in `apps/extension/package.json` for every submission — the store rejects a
re-upload of an existing version. It currently reads `1.0.0`.

### 4. After release

An update takes hours to days to propagate. Because `WXT_API_BASE` is compiled in, **the deployed
web app can never change origin without a new extension release**. Two mitigations if that matters:
serve the production origin permanently and treat it as immutable, or refactor `API_BASE` to read
from `chrome.storage` with an options page. The extension has no options page today.

---

## Contracts

Already deployed and reusable:

| Contract | Address |
| --- | --- |
| JebiNFT | `0xf91DF55310F03943E5aE8737D0F68Fe137819692` |
| JebiNames | `0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc` |

| Schema | UID |
| --- | --- |
| JebiDemo (`bool jebiDemoVerified`) | `0xbca94e5dee03ef282818b4fa108a73a961d71e2a4f9cf5b902dc741b46083579` |
| JebiStamp (`string eventId,uint64 stampedAt`) | `0x3860d251444a5711833a5e2dd0529e2a925ca6b3e11953cbb470e42e3bcbefd7` |

Nothing needs redeploying to run JEBI in production on GIWA Sepolia. Both contracts are ownerless,
so there is no admin key to rotate or hand over.

Redeploy only if you are starting fresh, moving to another chain, or shipping contract changes —
the full runbook (deploy, register schemas, attest, deploy the registrar, extract UIDs) is in
[contracts.md](./contracts.md#deployment-runbook).

**Before a mainnet deployment**, read [known limitations](./contracts.md#known-limitations) and act
on all three: `JebiNFT` is an uncapped open mint, `JebiNames.claim` is front-runnable, and the real
EAS's revert-on-unknown-UID behaviour differs from the mock the tests use.

---

## Secrets

**The private keys in [wallets.md](./wallets.md) are testnet-only demo keys, published
deliberately.** They must never be reused for production, and no real asset should ever be sent to
those addresses. Read that document's warning block before touching them.

For production:

| Secret | Where it belongs | Never |
| --- | --- | --- |
| `DEPLOYER_KEY` | A hardware wallet or a KMS-backed signer; `contracts/.env` locally only, and it is gitignored | In a doc, a commit, or a CI log |
| `DATABASE_URL` | The host's secret store (Vercel environment variables, Kubernetes secret, …) | In a `NEXT_PUBLIC_*` variable |
| A private RPC URL | `GIWA_RPC` (server-side only) | `NEXT_PUBLIC_GIWA_RPC`, which ships to every browser |

Notes specific to this repo:

- All three `.env` files (`apps/web/.env`, `apps/extension/.env`, `contracts/.env`) are gitignored;
  only the `.env.example` files are tracked. Keep it that way.
- `DEMO_ATTESTATIONS_JSON` is **not** a secret — every attestation UID in it is public on-chain. It
  is configuration.
- Generate fresh production wallets rather than rotating the demo ones. Because the contracts have
  no admin functions, "rotating" a key controls nothing on-chain: the only thing the deployer key
  confers is the ability to issue *new* JebiDemo attestations. A new attester wallet needs its own
  attestations issued and `DEMO_ATTESTATIONS_JSON` updated.
- There is no authentication on `POST /api/blinks`. Anyone who can reach a production deployment can
  create BAKSSI rows with any `creator` address. Add a signature check before opening it publicly —
  see [web.md](./web.md#post-apiblinks).

---

## Demoing with a tunnel

X rewrites links through `t.co` and unfurls them from its own servers, so `localhost` cannot be
demoed directly — X's crawler and the extension both need a publicly reachable origin. Any tunnel
works (Cloudflare quick tunnels, ngrok, localtunnel, tailscale funnel); the procedure is the same.

1. **Start the web app**, then start a tunnel pointing at its port and note the public HTTPS URL.

2. **Point the web app at the tunnel** — the origin must match, because it is baked into every
   emitted `href`:

   ```
   # apps/web/.env
   NEXT_PUBLIC_BASE_URL=https://YOUR-TUNNEL-HOST
   ```

   Restart the dev server. `NEXT_PUBLIC_*` is inlined at build time, and a dev server picks up
   `.env` changes only on restart.

3. **Point the extension at the same origin and rebuild:**

   ```
   # apps/extension/.env
   WXT_API_BASE=https://YOUR-TUNNEL-HOST
   ```

   ```bash
   pnpm --filter extension build
   ```

   The tunnel host is automatically added to the extension's detection host list, which is what lets
   it recognise `https://YOUR-TUNNEL-HOST/b/{shortId}` in a tweet.

4. **Grant a temporary host permission.** The content script fetches through the background worker,
   which needs a matching entry in `host_permissions`. `https://*.trycloudflare.com/*` is already
   present; for any other provider, add its wildcard to `wxt.config.ts` before building — and remove
   it again before a store submission.

5. **Reload the extension** at `chrome://extensions` — a rebuild does not reload an already-loaded
   unpacked extension.

6. **Verify** before going live: open `https://YOUR-TUNNEL-HOST/b/{shortId}` directly and confirm
   the card renders, then check the x.com page console for
   `[JEBI] HEUNGBU active { hosts: [...], apiBase: 'https://YOUR-TUNNEL-HOST', moi: true }`.

Gotchas:

- **Ephemeral hostnames.** Quick tunnels get a new host on every restart, which invalidates every
  previously posted link *and* requires another extension rebuild. Start the tunnel once and leave
  it running; a reserved/named tunnel is worth it for anything rehearsed.
- **Long hostnames get truncated by X.** This is precisely why the truncated-host prefix matcher
  exists — see [extension.md](./extension.md#step-2--truncated-host-prefix-match). Hosts whose
  visible prefix is shorter than 10 characters will not be detected.
- **Interstitial warning pages.** Some tunnel providers show a click-through interstitial on first
  visit, which breaks both the extension's fetch and X's unfurl. Prefer a provider that does not, or
  disable it.
- **Rebuild the same day you demo.** A stale extension build silently pointing at a dead tunnel is
  a common demo failure.
