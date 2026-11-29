# JEBI web server-side security audit

## Status after fixes (checked 2026-11-29 against the working tree and the test site)

The audit below is unchanged and describes the code at commit `21d0149`. This section maps each
finding to its current state. "Fixed" = the code no longer has the weakness and a regression test
asserts it (`apps/web/test/regression/`, `contracts/test/regression/`; the original PoCs were turned
into these, so `test/audit/` no longer exists). Live facts were read from
`https://jebi-app.onrender.com/api/health` and on-chain `owner()` calls.

| ID | Status | What changed (where) |
| --- | --- | --- |
| CFG-0 | **Fixed** | New contract set deployed 2026-11-29; `owner()` of JebiRouter, JebiRegistry, JebiNames and VerifyingPaymaster reads the dedicated admin `0x3dac…a00d`, not the published demo key. The old paymaster's deposit was withdrawn ([contracts.md](../contracts.md#legacy)). |
| P-1 / P-2 | **Fixed** | `lib/userop.ts`: sender code must be exactly `0xef0100 ‖ Simple7702Account`, `callData` exactly one `execute` equal to the card's call, gas caps (call 200k, verification 150k, preVerificationGas 45k–100k, postOp 0), `maxFeePerGas` between basefee and `min(2 × basefee + tip cap, ceiling)`, worst-case cost per op bounded. |
| P-3 | **Fixed** | Per-wallet and global caps reserved atomically before signing (`lib/reservation.ts`, advisory lock `sponsor:userop`). |
| P-4 | **Fixed** | `paymasterPostOpGasLimit` must be 0; priority fee capped. |
| P-5 | **Fixed** | Only a single `execute` of the card-derived call is sponsored; batches and router entry points are refused. |
| B-1 | **Fixed** | The bundler re-runs the signing policy at send time, including fees against the current basefee (`lib/bundler.ts`). |
| B-2 | **Fixed** | The signed row is claimed atomically with its `userOpHash` (unique); one operation in flight per sender; `handleOps` simulated before sending through the nonce manager. |
| B-3 | **Fixed** | `eth_estimateUserOperationGas` returns fixed limits (no `eth_estimateGas`) after a sender-code check; the route is rate limited. |
| S-1 | **Fixed** | JebiNFT uses `_mint`; relayed calls have a fixed gas limit (`JEBI_SPONSOR_GAS_LIMIT`, 150k); beneficiaries must be an EOA or an EOA delegated to Simple7702Account. |
| S-2 | **Fixed** | Atomic reservation before sending; failed attempts count; per-wallet cool-down. |
| S-4 | **Fixed** | `SponsoredCall` domain version 2 with `verifyingContract` (the JebiRouter) and a per-origin `salt`. |
| M-1 | **Fixed** | Publishing awards nothing; the creator's +20 is paid once per card on its first verified run by someone else (partial unique index). |
| M-2 | **Fixed** | Only transactions mined after the card was created; direct stages must match the calldata re-derived for the sender; value-moving stages need value > 0. |
| M-3 | **Fixed** | Batch evidence must be the router's event or one exact event per direct block (emitter, topic, indexed args); others are not credited in batches. |
| M-4 | **Fixed** | `PointClaim` with primary key `txHash`, written first inside the locked claim transaction. |
| C-2 / C-3 | **Fixed** | Cards must carry the creator's EIP-712 `PublishCard` signature; legacy unsigned cards show no Dojang mark; the Ammora curve is a closed list; target and spenders are in the metadata and the POST `review`. |
| C-4 | **Fixed** | Legacy ERC-20 transfer cards answer `410`; legacy templates can no longer be created. |
| C-1 | **Fixed** | Strict body validation (unknown fields, types, lengths, control characters), icon limited to JEBI presets/uploads/default, `JEBI_MAX_BODY_BYTES` (413). |
| R-1 | **Fixed** | Registry reader fails closed (`unverifiable`); stale copies expire after 10 minutes. |
| O-1 | **Mitigated** | Per-IP and per-wallet rate limits on every API route (`lib/rate-limit.ts`), in memory per instance; the hard bounds are the database caps. A Cloudflare rule is still advisable. |
| O-2 | **Fixed** | 500s answer `internal error` (calls: "this card cannot be shown/built"); details are logged server-side only. |
| Relayer nonce wedge (suspected) | **Fixed** | `lib/relayer-tx.ts`: single-writer nonce manager, rows written before broadcast, receipt reconciliation, fee-bump replacement, `stuck` pauses sponsorship. |
| Simulation vs mined (suspected) | **Mitigated** | Bounded by B-2 (one in-flight op per sender, no resend) and the gas caps. |
| Extension icon fetch (suspected) | **Open** | The worker still fetches any http(s) icon URL (image types, 512 KB). New cards can only carry JEBI pictures, but older cards keep external icons. |
| Free verified identity | **Mitigated** | Dojang now comes from DojangScroll; the published demo wallet is still GIWA-testnet verified and therefore sponsorship-eligible (live eligibility answered `eligible: true, remaining: 1`). The live per-wallet cap appears to be 1/day and the relayer balance floor bounds the loss. |

Production-readiness gaps: rate limits, body limits and API security headers are in place (HTML
pages still have none); configuration is validated once at boot and a bad value turns off only its
feature (except `JEBI_IMAGE_*`, which fail the image routes); the server RPC has a timeout and an
optional fallback (`GIWA_RPC_FALLBACK`, not set on the test site: `rpcFallback: false`); structured
decision logs exist, but there are still no alert hooks on relayer balance or paymaster deposit
(both bands read `low` on 2026-11-29). Not re-checked here: the `tsc --noEmit` failures in tests.

Feature state on the test site now: relayer sponsorship **on**, ERC-7677 paymaster **on**, private
bundler **off**, wallet `paymasterService` hand-off **off** (no wallet uses it). See
[tech-roadmap.md](../tech-roadmap.md#current-status).

---

- **Date:** 2026-11-29
- **Commit reviewed:** `21d0149` (branch `claude/jebi-html-docs-mplv7b`, plus the uncommitted working tree at that time)
- **Scope:** the server side of `apps/web` (Next.js route handlers and `src/lib`), with the parts of `packages/core` they call: sponsored calls through the relayer (`/api/sponsor*`), the ERC-7677 paymaster and the private bundler (`/api/paymaster`, `/api/bundler`), MOI points (`/api/points*`), card creation and reading (`/api/blinks`, `/api/calls`, `/api/cards`, `/api/registry`), the on-chain registry reader, CORS, rate limiting, error handling and configuration. Client-side trust boundaries were reviewed where they affect users' funds. Contracts were read only as far as the findings needed.
- **Method:** code reading end to end, then proof-of-concept tests. Review only: no existing source file was changed.
- **About the PoC tests:** every proof-of-concept test **passes while the weakness exists**. A PoC that starts failing means the weakness it demonstrates has been fixed (the tests marked `SOUND` are the opposite: they assert protections that hold).

**Bottom line:** the paymaster deposit and the points ledger are not safe as deployed. The relayer can be griefed but its loss can be bounded with one env setting. Relayer sponsorship, the paymaster and the bundler are all live on the test service, and the published demo wallet is sponsorship-eligible there.

## Live state (read-only checks)

- `GET /api/sponsor/eligibility` on the live site: sponsorship is on, DOJANG is required, and the demo wallet `0x0a13…5A75` is `eligible: true, remaining: 3`. Its private key is published in `docs/wallets.md`.
- One harmless `eth_chainId` POST each: `/api/paymaster` and `/api/bundler` are both enabled.
- Chain reads: gas price ≈ 0.001 gwei, block gas limit 60M, relayer balance 0.002999 ETH, paymaster deposit 0.0020 ETH.
- `owner()` of the paymaster, JebiRegistry and JebiRouterV2 is the demo wallet (router V1 per the docs, not re-read).

## PoCs (all new files, all passing)

| File | Run with | Covers |
| --- | --- | --- |
| `apps/web/test/audit/sponsor-audit.test.ts` | `cd apps/web && npx vitest run test/audit` | S-1, S-2, S-4, sound checks |
| `apps/web/test/audit/paymaster-audit.test.ts` | same | P-1 to P-5, B-1 to B-3 |
| `apps/web/test/audit/points-cards-audit.test.ts` | same | M-1 to M-4, C-1 to C-4 |
| `apps/web/test/audit/evm/gas-drain.hardhat.cjs` | `cd contracts && npx hardhat test --no-compile ../apps/web/test/audit/evm/gas-drain.hardhat.cjs` | P-1/P-2 and S-1 on a local EVM with the vendored EntryPoint v0.8 |
| `apps/web/test/audit/e2e/local-db.e2e.ts` (config `vitest.e2e.config.mts` beside it) | header of the file; needs a throwaway `*audit*` database | M-1, M-2, M-4, C-1 through the real route handlers, Postgres and real GIWA receipts |

The 23 vitest PoCs run inside the normal `vitest run` (12 files, 139 tests pass). They pass when the weakness is present, so they will fail once fixed. The e2e and Hardhat files are not picked up by the default suite.

## Confirmed findings

| ID | Severity | Where | Attack → outcome | PoC | Minimal fix |
| --- | --- | --- | --- | --- | --- |
| CFG-0 | **Critical**: anyone can take the deposit; known in the pre-launch checklist | On-chain ownership | The paymaster's owner key is public. Anyone calls `withdrawTo` and takes the 0.002 ETH. The same key controls the registry (verify/revoke/setSpec, so the on-chain trust mark) and the routers (whitelist, treasury, fee). | `owner()` read on chain; no exploit run | Transfer ownership before funding anything. |
| P-1 / P-2 | **Critical**: attacker-profitable theft of the whole deposit | `lib/userop.ts`, `lib/erc7677.ts` | The policy only checks that `callData` decodes as `execute(JebiNFT.mint)`. It never checks that `sender` runs Simple7702Account. Caps are ~100× market (`maxFeePerGas` 0.1 gwei, `preVerificationGas` 500k, verification 500k, call 1M). The attacker gets signatures for an account that ignores callData, then bundles the ops himself with himself as beneficiary. | Hardhat: 10 ops move 0.00156 of 0.002 ETH; attacker nets over 99% of it; 0 NFTs minted. Vitest `P-1`, `P-2`. | Require sender code to be `0xef0100‖SIMPLE_7702_ACCOUNT`. Cap fees near current basefee, `preVerificationGas` ≈ 60k, verification ≈ 150k, call ≈ 200k. |
| P-3 | **High**: removes the per-wallet and global caps from P-1 | `erc7677.ts`, `paymaster-deps.ts` | Caps are counted, then the row is written after signing. Concurrent requests with distinct nonce keys all pass. | Vitest `P-3`: 30 signatures at cap 3 / global 5 | Reserve the row in a serialisable transaction or advisory lock before signing. |
| S-1 | **High**: relayer drain or grief, no attacker profit | `lib/sponsor.ts`, `sponsor-deps.ts`, JebiNFT | `JebiNFT.mint` uses `_safeMint`, and the relayer sends with no gas limit. A verified account with code burns gas in `onERC721Received`. Roughly 0.00002–0.00006 ETH per call, so 0.0025 ETH spendable is about 40–150 calls. | Hardhat `S-1`: 10.5M gas against 95k (109×). Vitest `S-1`. | Fixed `gas` of about 150k on relayed calls; refuse accounts with code, or use `_mint`. |
| S-2 | **Medium**: logic proven, real yield limited | `sponsor.ts` `checkEligibility` → `reserveNonce` | Same check-then-insert race; the DOJANG RPC calls sit inside the window. Failed rows are not counted, so retries are free. | Vitest `S-2`: 40 sends at cap 3; `S-2b` | Same atomic reservation; count failed rows for a cool-down. |
| B-1 | **Medium** | `lib/bundler.ts` | No lower bound on fees. An op with `maxFeePerGas = 0` is relayed, the relayer pays up to ~1.6M gas and is refunded nothing. | Vitest `B-1` | Require the op's fee ≥ current basefee + tip. |
| B-2 | **Medium** | `lib/bundler.ts` | No de-duplication or in-flight lock on `eth_sendUserOperation`; the same signed op is sent as often as simulation passes. No ERC-7562 tracing. | Vitest `B-2`: 25 sends of one op | Unique `userOpHash` row before sending; one in-flight op per sender. |
| P-5 | **Low** | `userop.ts` | Any call to a router with an entry-point selector is sponsored: no card, no argument check, any ETH value, five per op. | Vitest `P-5` | Decode the arguments; require a whitelisted target and an existing card id. |
| P-4 | **Low** | `userop.ts`, `core/paymaster.ts` | `paymasterPostOpGasLimit` and `maxPriorityFeePerGas` are uncapped. Not chargeable today because the paymaster returns empty context; it only inflates the prefund. | Vitest `P-4` | Force `postOpGasLimit = 0`; cap priority fee. |
| B-3 | **Low** | `bundler.ts` | `eth_estimateUserOperationGas` runs an uncapped `eth_estimateGas` against any sender plus DOJANG reads per request. | Vitest `B-3` | Rate limit. |
| M-1 | **High** for ledger integrity; documented as a known limit | `POST /api/blinks` | +20 points per unauthenticated POST, for any address. | e2e `M-1`: 50 POSTs → 1,000 points | Award on first verified execution, or require a creator signature. |
| M-2 | **High** | `lib/points.ts` `verifyExecution` | Create a card whose recipient is a busy contract such as WETH. Every successful transaction anyone ever sent there is claimable for +5 to the attacker. No gas, no wallet. | e2e `M-2` with a stranger's real WETH transaction; vitest `M-2` | Only credit transactions after card creation; require value > 0 for transfers; bind direct claims to the card. |
| M-3 | **Medium** | `verifyBatchExecution` | Any log from the stage target counts as evidence. Five transfer stages to five tokens plus one self-call doing `approve(x, 0)` yields 50 + 25 points. | Vitest `M-3` | Match the expected event and arguments, or credit only routed stages in batches. |
| M-4 | **Medium** | `api/points/claim/route.ts` | The "claimed once" check is a read before the write. One transaction claimed concurrently against N cards pays N creators. | e2e `M-4`: 8 creator rows for one transaction | Unique index on `(txHash)` for a claim row, written first. |
| C-2 / C-3 | **High** for users | `lib/cards.ts`, `call-logic.ts`, card UI | `creator` is unauthenticated, so the "Dojang verified" mark can be borrowed. An `ammora.curve.buy` card on an attacker contract shows as a verified Ammora block; the curve address appears nowhere in the metadata or message; the wallet is asked to approve WETH to it. Loss is the amount the user types. | Vitest `C-2`, `C-3` | Whitelist curves (reuse `onlyTargets`) or mark the stage unverified. Put the spender and target in the response and UI. Sign the card at creation. |
| C-4 | **Medium** | legacy `transfer` template | ERC-20 transfer cards ask for "Amount (ETH)" and always scale by 1e18. "0.000001" is 1,000,000 units of a 6-decimals token. | Vitest `C-4` | Read the token's decimals and symbol, or drop ERC-20 legacy transfers. |
| C-1 | **Medium**: storage and availability | `POST /api/blinks` | No length, type or URL validation. 2 MB titles, an icon of `javascript:alert(1)` and arbitrary `params` on legacy templates are stored. | e2e `C-1`: `GET /api/cards?limit=1` returns 4 MB | Length caps, https-only icon, validate legacy params, body size limit. |
| R-1 | **Low/Medium** | `lib/onchain-registry.ts` | Fail-open. With the RPC unreadable and no cache, verification falls back to the seed file, so a block revoked on chain shows as verified. Stale copies never expire. This is the wrong default for a trust mark. | By code reading | Report "unverifiable" when the registry cannot be read; expire stale copies. |
| O-1 | **Medium** | every route | No rate limiting anywhere. No middleware exists. | Observed | Per-IP and per-account limits on writes and RPC-backed reads. |
| O-2 | **Low** | `api/calls`, `api/points/claim`, `api/sponsor/eligibility` | 500 responses return the raw exception message, which can include Prisma or RPC internals. No secrets were reachable. | By code reading | Return a generic message; log server-side. |
| S-4 | **Info** | `core/sponsor.ts` | The EIP-712 domain has no `verifyingContract` or salt; a second deployment with the same card id would accept the same signature. | Vitest `S-4` | Add a deployment salt. |

Every sponsorship attack needs only one DOJANG-verified identity. Two are free: both demo wallets are in `DEMO_ATTESTATIONS_JSON` with published keys. Otherwise it costs 0.001 ETH self-serve.

## Suspected, not reproduced

- **Relayer nonce wedge (Medium).** There is no nonce manager, no receipt tracking and no replacement logic, and the sponsor path and bundler share one key. Concurrent sends will collide, and a stuck transaction would queue everything behind it. "submitted" rows are never reconciled with receipts.
- **Simulation-versus-mined divergence (Medium).** With B-2, an account whose validation passes in `eth_call` and reverts when mined would cost the relayer up to ~500k gas per hit, with no new paymaster signature. Not run on a chain.
- **Extension icon fetch (Low).** The background worker fetches any http(s) icon URL from the viewer's browser (image types only, 512 KB cap). It works as a tracking pixel, and `http://localhost/*` is in host permissions. Read only; I did not test it.

## Immediate mitigation by environment setting

| Finding | Env lever today | Recommendation for the demo |
| --- | --- | --- |
| CFG-0 | None | Withdraw the paymaster deposit with the owner key now, or accept it as lost. Transfer ownerships. |
| P-1 to P-5, B-1 to B-3 | Unset `JEBI_PAYMASTER_SIGNER_KEY`; this turns off both `/api/paymaster` and `/api/bundler`. The gas caps are code constants. | **Off until fixed.** No wallet uses it on GIWA yet. |
| S-1, S-2, nonce wedge | `JEBI_RELAYER_MIN_BALANCE_WEI=2500000000000000`, `JEBI_SPONSOR_DAILY_GLOBAL=30`, `JEBI_SPONSOR_DAILY_PER_WALLET=1` | The balance floor is the only hard bound. With 0.003 ETH on the relayer it caps total loss at about 0.0005 ETH (≈2,500 honest mints). Alert on balance. |
| Free verified identity | Remove the two demo addresses from `DEMO_ATTESTATIONS_JSON` | This also changes the "Dojang verified" mark on the showcase cards and JebiNames gating. Optional if the floor is set. |
| M-1 to M-4, C-1 to C-4, R-1, O-1, O-2 | None | Code changes. Do not attach value to MOI points meanwhile. A Cloudflare rate rule on `/api/blinks`, `/api/points/claim` and `/api/sponsor*` helps, since the service is already behind it. |

## Checked and found sound

- The sponsored call is re-derived from the stored card. Client params cannot change target, calldata or value. Creator-target, value, approval and builtin blocks and all legacy templates are refused, including on attacker-made cards.
- `sponsorableProblem` validation is correct. Only `jebi.nft.mint` is sponsorable.
- The signature binds card, stage, account, calldata hash, nonce and deadline. Replay is blocked by the `(account, nonce)` unique key, which also makes malleability irrelevant. Deadline is at most one hour. Any verification error is treated as invalid.
- DOJANG lookups fail closed for sponsorship.
- The paymaster hash matches `VerifyingPaymaster.getHash`; the bundler requires a live JEBI signature over the exact op. Factory deployment is refused.
- Points: the batch path does check the emitting address, routed claims are bound to the card id, and sponsored transactions are credited to the recorded signer for that card and stage only.
- No raw SQL. Search and cursor go through Prisma parameters, and list limits are clamped.
- No stored XSS found. React escapes title and description, OG images are fixed paths, the site never renders `icon`, and the extension only shows it after a typed image fetch.
- CORS is `*`, but no endpoint relies on cookies or origin.
- Keys are never logged or returned.

## Production-readiness gaps

- No rate limiting, request size limits or security headers.
- No structured logging or audit trail of sponsorship decisions; no alert hooks on relayer balance, paymaster deposit, cap usage or send failures.
- Config is parsed at module load. A malformed `JEBI_RELAYER_KEY`, `JEBI_SPONSOR_*`, `DEMO_ATTESTATIONS_JSON` or router address throws on import, which breaks card pages and the calls and points routes, not just the feature. Validate once at boot and disable the feature loudly.
- Security decisions depend on one unauthenticated public RPC, with no fallback or timeout, and attacker-driven endpoints share it.
- The relayer has no transaction lifecycle: no nonce management, receipt reconciliation or stuck-transaction replacement.
- Should not ship: the 0.1 gwei / 500k `preVerificationGas` caps; public demo keys in `DEMO_ATTESTATIONS_JSON` while sponsorship is on; the open-mint `_safeMint` JebiNFT as the sponsored target; contracts owned by the public key.
- `tsc --noEmit` already fails on two existing tests (`test/paymaster.test.ts`, `test/sponsor.test.ts`).

## Judgement per feature

| Feature | Verdict |
| --- | --- |
| Sponsored calls (relayer) | **Leave on with settings**: balance floor 0.0025 ETH, global 30/day, per wallet 1. Expect grief up to the floor budget. Fix S-1 and S-2 before funding more. |
| Paymaster (`/api/paymaster`) | **Turn off until fixed**, and move the deposit out or transfer ownership (CFG-0, P-1 to P-3). |
| Bundler (`/api/bundler`) | **Turn off until fixed**; it goes off with the paymaster signer key (B-1, B-2). |
| MOI points | **Leave on only as a cosmetic counter.** Forgeable without limit; attach no value until M-1 to M-4 are fixed. |
| Card creation | **Leave on with a rate rule**, but fix C-2/C-3 before real users bring funds, and add size limits (C-1). |
