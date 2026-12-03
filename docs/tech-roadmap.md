# Tech roadmap: token commissions, gas sponsorship, faster confirmations

The founder asked (2026-11-29): *"Can token contracts also pay commission? Check the contracts and
add what can be added; gas sponsorship and other recent tech would be even better."*

This page answers that topic by topic. Every "supported today" claim was checked against GIWA Sepolia
(chain 91342) on 2026-11-29 by a call, a simulation or a real transaction. Probes are listed in
[Evidence](#evidence). Part B (what was built) is summarised at the end.

**Read [Current status](#current-status) first.** Sections 1–5 are the original analysis of
2026-11-29, kept as the design record. They were written before the contract set was replaced the
same day: where they name `JebiRouterV2`, `JebiRouterV2.sol` or `JEBI_ROUTER_V2`, read the single
`JebiRouter` (`contracts/contracts/JebiRouter.sol`, `0x7E05B723abf92141474b7cF6d54c4447828c6f65`) and
`JEBI_ROUTER`. The analysed V2 router (`0x752Ca93f6F5EfC7B9465322D5d167a4AEb96094b`) is **legacy,
retired**: no target is allowed on it any more ([contracts.md](contracts.md#legacy)).

## Current status

Verified on 2026-11-29 against the code and the live site
(`https://jebi.app/api/health`, same service as `https://jebi-app.onrender.com`, answered
`features { router: true, registry: true, sponsorship: true, paymaster: true, bundler: false }`,
`relayer.balance: low`, `paymaster.deposit: low`, `sponsorship: on`).

**Live and used by cards today**

| Piece | Switch | Notes |
| --- | --- | --- |
| Commission routing through the one `JebiRouter`: ETH `route`/`pay`, token `routeToken`; 1% fee on the routed amount (on the card, included in the typed amount since 2026-11-30), 70/30 creator/treasury, `maxFeeBps`, fee on what was spent | `JEBI_ROUTER`, `JEBI_FEE_BPS` | Routed blocks: `jebi.eth.transfer` (`pay`), `jebi.nft.mint` (`route`, no fee at zero value), `sae.launchpad.buy` (tETH), `ammora.curve.buy` on the DexGate curve (WETH), `giwater.earn.deposit` (USDC). |
| On-chain registry marks, fail closed to `unverifiable` | `JEBI_REGISTRY` | All 16 seed blocks Verified with matching spec hashes; "List your contract" proposals. |
| Signed card publishing (EIP-712 `PublishCard`) and strict validation; only `chain` cards creatable | always on | |
| MOI points bound to router events or re-derived calldata, one transaction → one card, daily caps; creation bonus on the first verified run by someone else | always on | |
| Relayer sponsorship (EIP-712 `SponsoredCall`, domain v2 with deployment salt), atomic caps, fixed gas, nonce manager | `JEBI_RELAYER_KEY` | Sponsorable: `jebi.nft.mint` only. The live per-wallet cap was 1 per day (global 30) until 2026-11-30, when the test site's Render env was raised to 10 per wallet and 100 overall for recording day; the production value is the next operator's call. |
| Flashblocks-fast "confirmed" tick (display only) | `NEXT_PUBLIC_FLASHBLOCKS_RPC` | |
| Card picture uploads and serving | `JEBI_IMAGE_UPLOADS` | `GET /api/images/config` answers `uploads: true`. |
| Monitoring | always on | `GET /api/health` (flags, bands, queue, no secrets). |
| Block performance dashboard and stats API: `/registry/performance`, `/registry/{id}`, `GET /api/stats`, `/api/stats/blocks`, `/api/stats/blocks/{id}`, `/api/stats/creators/{account}` | always on; router figures need `JEBI_ROUTER` (and `JEBI_STATS_FROM_BLOCK` for a router other than the manifest's) | Measured from JebiRouter events plus the verified-runs ledger for direct blocks. On 2026-11-29: 94 router runs from 4 wallets, all team test transactions. |
| Creator earnings on `/points`: claimable ETH and tokens read from JebiRouter, Withdraw per asset, lifetime share per card; `?account=` read only | `JEBI_ROUTER` | Live; a withdrawal from a real wallet has not been recorded since this deploy. |
| Standalone card page `/b/{id}` (card only, Details disclosure, "More cards on JEBI") | always on | |
| "Open in a wallet app" on phones without a wallet (MetaMask / OKX deep links) | always on | Built and unit-tested; not yet checked end to end on a real phone. |
| Landing interactions and the API reference `/guide/api` | always on | |
| Page security headers (HSTS, frame denial, nosniff, referrer and permissions policies) | always on (`next.config.ts`) | Checked in the `jebi.app` response headers. |

**On, server side only (no wallet uses it yet)**

| Piece | Switch | State |
| --- | --- | --- |
| ERC-7677 paymaster `POST /api/paymaster` with the hardened policy (Simple7702 sender, one card-bound `execute`, basefee-bound fees, atomic per-wallet and global caps) | `JEBI_PAYMASTER` + `JEBI_PAYMASTER_SIGNER_KEY` | **On** (`features.paymaster: true`; it answers JSON-RPC and requires `context: { card, stage }`). EntryPoint deposit band `low`. In practice only scripts reach it (`contracts/scripts/dev/sponsored-userop.ts`), because no wallet calls it. |
| Restricted private bundler `POST /api/bundler` | the two paymaster values + `JEBI_RELAYER_KEY`, and `JEBI_BUNDLER` not `false` | **Off** on the test site (`features.bundler: false`, the endpoint answers `bundler is not enabled`). The relayer key is set, so the live service is presumably running with `JEBI_BUNDLER=false`. |

**Built, waiting on wallets**

| Piece | Switch | Blocked by |
| --- | --- | --- |
| Wallet `paymasterService` hand-off in `wallet_sendCalls` | `NEXT_PUBLIC_PAYMASTER_SERVICE_URL` (site), `WXT_PAYMASTER_SERVICE_URL` (extension) | **Unset** on purpose: no wallet advertises EIP-5792 `paymasterService` on chain 91342, and none sends the ERC-7677 `context` the paymaster requires. |
| One-confirmation chain calls (EIP-5792 `atomic`) | none (follows wallet capabilities) | No wallet seen advertising `atomic` on 91342; every run is step by step. |
| Real-wallet end-to-end of the hardened paymaster path | — | The on-chain proof with a 7702 EOA predates the policy hardening. |
| Wallet-app deep links ("Open in a wallet app") | none (phone browsers without a wallet) | Formats from the wallets' docs, unit-tested; not yet opened on a real phone from X's in-app browser. |
| The extension on a real X account | — | Checked in Chromium against an X fixture (see [extension.md](extension.md#verification)); not yet end to end on x.com with a real login. |

**Roadmap (not built)**

Permit2 signatures in cards (contract path `routeTokenPermit2` exists and is tested; client not
wired), composing proposed community blocks without a seed edit, EIP-7702 authorization-based
sponsorship for arbitrary contracts, ERC-7715 session keys, passkeys, ERC-7683 bridge intents, EAS
card provenance, bridge arrival detection, a server-side reader that credits direct runs without the
client's claim (the dashboard already reads router events itself), team-wallet exclusion and Dojang
share in the published figures, picture uploads in the extension composer (presets are there), an
external audit and multisig admin before mainnet.

---

## 1. Commission on ERC-20 calls (router v2)

*Historical analysis. Built, then folded into the single `JebiRouter`; see [Current status](#current-status).*

**What it is.** JebiRouter V1 only charges a fee when a call sends ETH (`msg.value`). Every partner
block spends an ERC-20 (WETH, tETH, USDC, mBTC/mWC), so JEBI earned nothing on them. A token router
pulls the token from the user, keeps the fee in that token and makes the partner call itself.

**Supported today:** yes. This needs nothing beyond the EVM, and it is deployed and proven
(see [Part B](#part-b--what-was-built)).

**Design options and what we chose**

| Question | Options | Chosen |
| --- | --- | --- |
| How the router gets the tokens | (a) `transferFrom` after the user approves the router; (b) a Permit2 `PermitTransferFrom` signature | **Both.** `routeToken` uses (a). `routeTokenPermit2` uses (b): Permit2 checks the signature against `msg.sender`, so only the signer can use it, through this router, once. (b) is tested but not wired into the cards yet, because the user would still need a one-time `approve(Permit2)`. |
| Fee currency | input token / ETH / output token | **Input token**, on top: `fee = amountIn × feeBps / 10000`, so the user is pulled for `amountIn + fee`. This matches V1's on-top rule, so the target receives exactly `amountIn`. If the user also sends ETH, the ETH part pays the V1 fee on top as well. (This is the contract rule. Since 2026-11-30 the server treats an amount the runner types as the total and picks `amountIn` so that `amountIn + fee` fits within it; see `amountBeforeFee` in `packages/core/src/router.ts`.) |
| Approval to the target | unlimited / exact | **Exact.** The router approves the target for the forwarded amount only and resets the allowance to 0 after the call (`forceApprove`, so USDT-style tokens work). |
| Outputs sent to `msg.sender` | ignore / sweep | **Sweep by balance delta.** The router returns to the user whatever the tokens in `sweep[]` gained during the call, plus any leftover `tokenIn` and any ETH that came back. Calls whose output already goes to an explicit recipient need no sweep. |
| Fee custody | on the router / separate vault | **Separate `JebiFeeVault`.** We found that SAE's launchpad pulls tETH from `msg.sender` **without an allowance**. If fees were held on the router, a whitelisted target like that could spend them in a later routed call. So token fees move to a vault that only the router can credit or release. The router holds no token at rest, and any call that leaves a watched balance below its snapshot reverts. |
| Fee-on-transfer tokens | revert / measure | **Measure.** `forwarded = received − fee`, and the vault credits what actually reached it. |

Other safety measures: a `ReentrancyGuard` covers every entry point. All token moves use SafeERC20.
Only whitelisted contracts can be targets. A target may not be `tokenIn`, a sweep token, the router,
its vault or Permit2. A selector guard refuses calldata for ERC-20, ERC-677, ERC-777, ERC-721 and
ERC-1155 transfers and approvals on every routed path. Errors are custom errors. There is no
upgradeability. One owner-only `rescue` exists for stray tokens: since the router never holds fees,
it cannot touch them.

**Which partner blocks become routable.** Each was simulated through the deployed router from a
fresh address, with its prerequisite calls first (`eth_simulateV1`):

| Block | Through V2? | Why |
| --- | --- | --- |
| `sae.launchpad.buy` | **yes** | The launchpad pulls tETH from the router and pays the token to the router, which sweeps it to the user (creator-param sweep `token`). Simulated, then a live tx. |
| `ammora.curve.buy` | **yes, on whitelisted curves only** | The curve pulls WETH and pays an explicit `recipient` (the user). The curve address is a creator param, so a card is routed only if the curve is in `tokenRoute.onlyTargets` (DexGate DXGT today); any other curve is built directly, as before. Simulated, then a live tx. |
| `giwater.earn.deposit` | **yes** | A standard OZ ERC-4626 `deposit(assets, receiver)` pulls USDC and mints shares to `receiver`. Simulated with a storage-override USDC balance (Giwater's faucet needs a server signature). |
| `giwater.sentusd.deposit`, `giwater.yzsyrup.deposit` | **yes** | The same ERC-4626 source and USDC as earnUSD. Direct and routed deposits simulated with `eth_simulateV1` (router allowlist overridden; `configure` opens them). |
| `quadrix.qduo.create` | no | It spends **two** input tokens (mBTC and mWC), and `routeToken` takes one. A multi-input variant is possible but was not worth the risk today. |
| `quadrix.qduo.redeem` | no | It burns `msg.sender`'s qDUO shares, so the router would have to hold them with `tokenIn` set to the vault itself, which the router refuses on purpose (`target == tokenIn`). Charging a commission on an exit is also a poor product choice. |
| `giwa.weth.wrap` | no | No token goes in, and WETH is credited to `msg.sender`. Would need a sweep on the ETH path (V3), and a fee for wrapping is not useful. |
| `giwa.dojang.verify`, `giwa.upname.register`, `giwa.faucet.test-token`, `sae.teth.claim`, `quadrix.qduo.faucet`, `jebi.names.claim`, `jebi.eas.stamp` | no | Identity, faucet or attester is `msg.sender` by design (a DOJANG attestation, a name or a faucet claim for the router would be wrong). No token goes in. |
| `giwa.bridge.deposit-eth` | no | L1 (Ethereum Sepolia). |

**Effort / risk:** done (about one day including tests). Contract risk is medium: it holds user funds
during a call and is unaudited. This is mitigated by the vault split, exact approvals and the
delta checks, and covered by 51 new contract tests.
**Verdict: build now. Built.**

---

## 2. Gas sponsorship ("대납")

There is no official bundler or paymaster on GIWA Sepolia. The public RPC rejects
`eth_sendUserOperation`, `eth_supportedEntryPoints` and `pm_*` with "rpc method is not whitelisted".
Anything sponsored therefore needs JEBI-run infrastructure: a funded key, a server endpoint and
abuse limits.

### (a) ERC-4337: self-hosted bundler + verifying paymaster (ERC-7677)

*What:* the user's smart account signs a UserOperation. JEBI's paymaster signs "I pay for this"
under a policy, and a bundler submits it to the EntryPoint. ERC-7677 is the standard paymaster RPC
(`pm_getPaymasterStubData` / `pm_getPaymasterData`) that wallets call.
*Today:* EntryPoint v0.7 (`0x0000…a032`) and v0.8 (`0x4337…f108`) answer `getNonce`, so they are
live. `Simple7702Account` (v0.8, `0xe6Ca…555B`) has code, so a 7702 EOA can become a 4337 account.
There is no bundler: we would run one (Alto / Rundler / Skandha) against the public RPC.
*Fit:* this is the standard route for sponsoring partner calls generally. The policy keys on the
card's `cardId` / block id, and the routed targets are already allowed on the router.
*Needs:* a bundler process and its funded key, a deployed VerifyingPaymaster with a deposit in the
EntryPoint, a policy server (DOJANG-verified only, N ops per wallet per day, gas cap per op,
allow-listed targets), and a monitored deposit. The user also needs a 4337 account: most injected
wallets are EOAs and do not produce UserOperations unless they support 7702 → 4337.
*Effort:* 3–5 days to production quality. *Risk:* operational (a bundler on a young chain,
deposit draining) more than contract risk.
**Verdict at the time: roadmap.** Missing: bundler hosting, paymaster deploy plus policy server, and wallets
that emit UserOps on GIWA. (Since built server-side; see [Round 2](#round-2-built-after-this-analysis) and [Current status](#current-status).)

### (b) EIP-7702 sponsored execution through a JEBI relayer

*What:* the user signs (1) an EIP-7702 authorization that delegates their EOA to a minimal executor
and (2) an EIP-712 intent ("call X with data Y, nonce n, deadline d"). A JEBI relayer sends the
type-4 transaction and pays the gas. The executor checks the intent signature and runs the call
with the user's EOA as `msg.sender`. This is the only option that works for *arbitrary* partner
contracts without any change on their side.
*Today:* Prague is live. A type-4 `eth_estimateGas` with a fresh signed authorization succeeds
(46,382 gas), and a 7702-delegated EOA executes code (`eth_simulateV1` with a `0xef0100…`
designator).
*Fit:* exact for "first card is free". The JEBI GOURD mint was the B4 candidate.
*Blocker, and why it was not shipped:* the user has to **sign a 7702 authorization for a contract JEBI
chooses**. MetaMask and OKX do not expose authorization signing to dapps: there is no standard
`eth_signAuthorization`, and wallets refuse it on purpose because a delegation hands over the
account. MetaMask only delegates to its own audited DeleGator through its own smart-account flow,
and we found no MetaMask delegator code on GIWA Sepolia at the address we checked. So the relay can
only be demonstrated with a raw private key (a script), not with a real user's wallet. Shipping that
as a user feature would be a half version, which the brief rules out.
*Needs:* the executor contract, a funded `JEBI_RELAYER_KEY`, a `POST /api/sponsor` endpoint with a
policy (DOJANG-verified, a per-wallet daily cap on sponsored mints, target must be JebiNFT, global daily budget,
per-IP rate limit), and above all wallet support for authorization signing.
*Effort:* 1–2 days once a wallet signs authorizations. *Risk:* high if the executor is wrong
(delegation is account-wide), so use an audited pattern only.
**Verdict: roadmap.** Missing: dapp-facing 7702 authorization signing in the wallets judges use.
(Sponsorship shipped another way: an EIP-712 `SponsoredCall` sent by the JEBI relayer; see [Round 2](#round-2-built-after-this-analysis).)

### (c) Meta-transactions (ERC-2771)

*What:* a trusted forwarder relays a signed request and appends the real sender to the calldata.
The target must inherit `ERC2771Context` to read `_msgSender()`.
*Why it does not fit:* partner contracts (SAE, Ammora, Giwater, Quadrix, GIWA's faucets) do not
trust any forwarder, and JEBI cannot change them. For them `msg.sender` would be the forwarder. It
only works for JEBI's own contracts (JebiNFT and JebiNames could be redeployed with a forwarder),
and that would not generalise. **Verdict: no.**

### (d) Wallet-provided paymaster (`paymasterService` in EIP-5792)

*What:* `wallet_sendCalls` accepts `capabilities.paymasterService.url`, an ERC-7677 endpoint. A
wallet that supports it fetches sponsorship from that URL. The card runner already speaks
EIP-5792, so this adds one field.
*Today:* it depends on the wallet. It requires the wallet to advertise `paymasterService` for chain
`0x164ce` and the ERC-7677 server from (a). Neither is available on GIWA today.
*Fit:* the cleanest UX. The runner adds the capability only when `wallet_getCapabilities` shows it.
**Verdict: roadmap, after (a).** It is the client half of (a).

**What could be demonstrated on GIWA Sepolia within a day (at the time):** only (b) driven by a script with
raw keys. Nothing sponsored was shipped in that first build; relayer sponsorship and the paymaster
came in Round 2.

---

## 3. Flashblocks preconfirmations

*What:* GIWA's sequencer streams partial blocks every ~200 ms ("flashblocks"). The Flashblocks
RPC (`https://sepolia-rpc-flashblocks.giwa.io`) serves `pending` state and receipts from them, before
the 1 s block is sealed.
*Today:* yes. The endpoint answers chain id `0x164ce`, its `pending` block runs one ahead of
canonical `latest`, it serves receipts for our smoke transactions, and it sends
`Access-Control-Allow-Origin: *` (browser-usable).
*Fit:* the card's "confirmed" tick. **Built** behind `NEXT_PUBLIC_FLASHBLOCKS_RPC`: the runner polls
the Flashblocks endpoint (every 250 ms) alongside the canonical wait and takes the first receipt
from either. The points claim still verifies on the canonical RPC and already retries on 409.
*Safety trade-off:* a preconfirmation is the sequencer's promise, not a sealed block. With GIWA's
single sequencer, a preconfirmed transaction being dropped is rare (it would take a sequencer
crash or reorg before sealing), so it is fine for a UI tick and not for settlement. JEBI only uses
it for display. Points, balances and the next stage's server checks stay canonical. A known
cosmetic edge: the next stage can start before the canonical node has the block, and the server
then answers as before (409 retry for points).
**Verdict: build now. Built**, off by default.

---

## 4. EIP-7702 / EIP-5792 one-confirmation chain calls

*Already implemented:* the runner calls `wallet_getCapabilities`, and when the wallet reports
`atomic` `supported`/`ready` for GIWA it sends all same-chain stages, with their approvals, as one
`wallet_sendCalls`. It polls `wallet_getCallsStatus` and falls back to step-by-step if the wallet
declines. The points claim verifies a batch by the receipt's logs (`verifyBatchExecution`). With
`JEBI_ROUTER` on, token-routed stages batch the same way: `approve(router)` and `routeToken` are
two calls in the batch, and the `TokenCallRouted` log evidences the stage.
*Unverified:* no real wallet has been seen advertising `atomic` for chain 91342 in our testing. It
depends on the wallet whitelisting GIWA for its 7702 smart account and on its delegator being
deployed on GIWA (see 2b). Until then every judge runs step by step. This is safe, just more
confirmations. **Verdict: shipped; real-wallet verification is still open.**

---

## 5. Other current tech, briefly

- **Permit2 for approval-less first use.** Permit2 is deployed (`DOMAIN_SEPARATOR` answers), and
  `routeTokenPermit2` is in the deployed `JebiRouter` and tested. Wiring it into cards means the runner asks
  for an EIP-712 signature instead of an approve transaction for each run. The user still needs a
  single `approve(Permit2, max)` per token once. *Roadmap: about half a day of client work.*
- **Session keys / ERC-7715 permissions.** These would let a repeat runner pre-authorise "up to N
  WETH on Ammora via JEBI for 7 days". It needs wallet support for `wallet_grantPermissions`, which
  is MetaMask-only and not on GIWA. *Roadmap.*
- **Passkey accounts (P-256, RIP-7212).** These enable onboarding without a seed phrase. It needs
  the P-256 precompile on GIWA (not verified) plus a 4337 or 7702 account, so it depends on 2a.
  *Roadmap.*
- **ERC-7683 cross-chain intents for the bridge step.** These would replace the 1–3 minute L1 → L2
  deposit with a filler who fronts ETH on GIWA. No filler network serves GIWA Sepolia. *Roadmap.*
- **On-chain block registry (owner() self-registration).** This is the trust roadmap's second
  step: a contract whose `owner()` signs a registration becomes a block, pending curation. *Built
  in Round 2 (`JebiRegistry`, "List your contract"); composing proposed blocks without a seed edit
  is still roadmap.*
- **EAS attestations for card provenance.** EAS is a predeploy and JEBI already writes stamps. An
  attestation "card X created by Y with blocks Z" per card would make provenance portable. It is
  cheap, but it is a write per card. *Roadmap: about half a day.*
- **Creator revenue streaming.** Creators currently pull fees from `claimable` / `claimableToken`.
  A streaming split (e.g. Sablier-style, or a periodic `withdrawToken` batch) is product polish
  after there is revenue. *Later.*

---

## Ranking

Impact is how much a judge sees in a live demo, scored out of 5.

| Item | Impact | Effort | Risk | Decision |
| --- | --- | --- | --- | --- |
| Token commission router + wiring | 5 | M (done) | M | **Built**, now in the single `JebiRouter`, flag `JEBI_ROUTER` |
| Flashblocks "confirmed" tick | 3 | S (done) | L | **Built**, flag `NEXT_PUBLIC_FLASHBLOCKS_RPC` |
| Permit2 signature path in cards | 3 | S | L | Contract built and tested; client roadmap |
| 7702 sponsored first mint (relayer) | 5 | M | H | 7702 path roadmap; sponsored mint shipped via EIP-712 relayer (Round 2) |
| 4337 bundler + ERC-7677 paymaster | 4 | L | M | Built (Round 2); paymaster on, bundler off on the test site |
| EIP-5792 `paymasterService` | 4 | S (after 4337) | L | Built; waits on wallets (URL unset) |
| On-chain block registry | 3 | M | M | Built (Round 2) |
| EAS card provenance | 2 | S | L | Roadmap |
| ERC-7715 session keys, passkeys, ERC-7683 | 2–3 | L | M | Roadmap (no GIWA support) |
| ERC-2771 | — | — | — | Not a fit |

## Part B — what was built

*Historical. The V2 router and its source file were retired the same day; the token path now lives
in `contracts/contracts/JebiRouter.sol` behind `JEBI_ROUTER`.*

1. **`JebiRouterV2`** + **`JebiFeeVault`** (then `contracts/contracts/JebiRouterV2.sol`, legacy
   address `0x752Ca93f6F5EfC7B9465322D5d167a4AEb96094b`): V1 parity on ETH, plus `routeToken`,
   `routeTokenPermit2`, `withdrawToken` and `claimableToken`. Deployed and verified on GIWA Sepolia,
   with live smoke transactions. Current contract: [contracts.md](contracts.md#jebirouter--jebifeevault).
2. **Protocol wiring behind `JEBI_ROUTER_V2`** (now `JEBI_ROUTER`): the block format gains
   `tokenRoute`, and the seed marks SAE buy, Ammora buy (DXGT curve) and Giwater deposit. The card
   POST builds `routeToken` with `approve(router, amount + fee)`. GET metadata, the commission
   message and the points claim understand it. See [registry.md](registry.md#token-commission-routing-routetoken).
3. **Flashblocks-fast confirmation behind `NEXT_PUBLIC_FLASHBLOCKS_RPC`**
   (`apps/web/src/app/_lib/flashblocks.ts`, unit-tested race helper).
4. **Not built (B4):** sponsored 7702 relay. The design and the blocker are in section 2b.

With neither variable set, the app behaves exactly as before. The existing test suites pass
unmodified apart from one refactor: `contracts/test/JebiRouter.ts` now exports its suite so it can
also run against V2.

## Round 2 (built after this analysis)

The founder chose to build the on-chain registry and gas sponsorship. What changed against the
verdicts above:

- **On-chain block registry: built.** `JebiRegistry` holds every seed block with a spec hash, and
  contract owners can self-register through `owner()` or AccessControl proof. Behind
  `JEBI_REGISTRY`; see [contracts.md](contracts.md#jebiregistry) and
  [registry.md](registry.md#on-chain-registry-jebiregistry).
- **2b → shipped another way.** Wallets still will not sign 7702 authorizations for dapps. Instead
  the user signs an **EIP-712 `SponsoredCall`**, which every EOA wallet can do, and the JEBI relayer
  sends the call. This only works for blocks whose beneficiary is an explicit argument (today the
  JebiNFT mint). Behind `JEBI_RELAYER_KEY`; tested live.
- **2a + 2d: built and proven on chain, waiting on wallets.** A verifying paymaster (eth-infinitism)
  was deployed for **EntryPoint v0.8**, because Simple7702Account on GIWA is bound to v0.8. Also
  built: the ERC-7677 endpoint, a restricted private bundler, and the EIP-5792 `paymasterService`
  hand-off in the runner. A 7702-delegated EOA with 0 ETH minted through it, both by script and
  through the app's endpoints. No wallet is known to offer `paymasterService` on chain 91342 yet.
  See [contracts.md](contracts.md#jebipaymaster-verifyingpaymaster) and [operations.md](operations.md).
  The paymaster's signing policy was hardened afterwards (Simple7702 sender, card-bound call,
  basefee-bound fees, atomic caps); the 0-ETH proof predates that hardening.

## The contract set replacement (2026-11-29)

The router, registry and contract set were replaced on 2026-11-29: ONE `JebiRouter` (ETH `route` /
`pay` and token `routeToken`, `maxFeeBps`, fee on what was spent), a new JebiRegistry, JebiNames
(Dojang checked on chain), JebiNFT (`_mint`) and VerifyingPaymaster, all owned by a dedicated admin
key. The addresses are in `contracts/deployments/giwa-sepolia.json`. `JebiRouterV2` and the V1
contracts are retired (legacy, read-only history, [contracts.md](contracts.md#legacy)). What runs on
the test service today is in [Current status](#current-status).

## Evidence

| Probe | Result |
| --- | --- |
| `eth_estimateGas` type-4 tx, fresh EOA, signed authorization → Multicall3 | `0xb52e` (46,382 gas): EIP-7702 accepted |
| `eth_simulateV1`, EOA with `0xef0100…` code calls Multicall3 | status 1: delegated execution works |
| `eth_sendUserOperation` / `eth_supportedEntryPoints` / `pm_getPaymasterStubData` on the public RPC | `-32601 rpc method is not whitelisted`: no bundler or paymaster |
| EntryPoint v0.7 / v0.8 `getNonce` | answer `0`: deployed |
| `Simple7702Account` v0.8 `0xe6Cae83BdE06E4c305530e199D7217f42808555B` | 3,639 bytes of code |
| Permit2 `DOMAIN_SEPARATOR()` | answers: deployed |
| Flashblocks RPC: chain id, `pending` vs `latest`, receipt, CORS | `0x164ce`, one block ahead, receipt served, `ACAO: *` |
| SAE / Ammora / Giwater through the then-deployed V2, now legacy (`eth_simulateV1`, fresh address, prerequisites first) | all succeed; user receives output or shares; router balance 0; fee in vault |
| SAE live smoke `0x2bb797cb…0438`, Ammora live smoke `0x451576e2…c5b9` (through the legacy V2) | the same flows through the current router: [contracts.md](contracts.md#on-chain-proof-of-the-router-2026-11-29-through-the-local-app-demo-wallet-as-user-wallet-2-as-card-creator) |
