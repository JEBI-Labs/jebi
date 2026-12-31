# Calls registry, chain cards, commission routing, MOI points

JEBI cards are built from **blocks**: whitelisted contract functions in a curated registry. Any
user composes one block (a single call) or up to five blocks in order (a **chain call**) into a
card and shares it. Trust is twofold: the creator's DOJANG status (unchanged) and whether every
block's project is verified.

| Piece | Where |
| --- | --- |
| Block types, validation, tx builder | [`packages/core/src/blocks.ts`](../packages/core/src/blocks.ts) |
| **Seed registry (the whitelist)** | [`packages/core/src/blocks.seed.ts`](../packages/core/src/blocks.seed.ts) |
| Registry lookup/search, chain-card validation | [`packages/core/src/registry.ts`](../packages/core/src/registry.ts) |
| Router ABI, fee math, routed tx | [`packages/core/src/router.ts`](../packages/core/src/router.ts) |
| Point values | [`packages/core/src/points.ts`](../packages/core/src/points.ts) |
| Card GET/POST logic | [`apps/web/src/lib/call-logic.ts`](../apps/web/src/lib/call-logic.ts) |
| Points verification | [`apps/web/src/lib/points.ts`](../apps/web/src/lib/points.ts) |

## The block format

A block is plain data (`BlockDef`):

```ts
{
  id: 'jebi.nft.mint',                 // permanent slug; stored cards reference it — never rename
  project: { id: 'jebi', name: 'JEBI', url?, icon?, verified: true },
  name: 'Mint GOURD NFT', description: '…',
  category: 'transfer' | 'mint' | 'swap' | 'bridge' | 'stake' | 'identity' | 'attest' | 'other',
  chainId: 91342,                      // or 11155111 for an L1-side call
  target: '0xf91D…9692',               // or { source: 'creator', param: 'recipient', label: '…' }
  abi: 'function mint(address to) returns (uint256)',   // ONE signature; '' = plain ETH send
  args: [{ source: 'account', name: 'to' }],            // ABI order
  value?: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
  approvals?: [{ token, spender, amountParam | amount }], // ERC-20 approve(s) sent before the call
  routable: true,                      // call does not depend on msg.sender
  tokenRoute?: { tokenIn, symbol, amountParam | amount, sweep?, onlyTargets?, pullsWithoutAllowance? }, // JebiRouter routeToken
  sponsorable?: true,                  // the JEBI relayer may pay its gas (see Sponsored gas)
  label: 'Mint NFT',                   // button text
  message?: 'Minting 1 GOURD',         // POST message; {param} placeholders allowed
  builtin?: 'stamp' | 'name',          // calldata built by a legacy builder (see below)
}
```

### Arg sources

| `source` | Value | Extra fields |
| --- | --- | --- |
| `fixed` | Baked into the block | `value` (string/number/bool, or an array for `T[]`) |
| `creator` | Filled once when the card is composed | `param`, `label`, `unit?`, `default?`, … |
| `user` | Typed on the card at execution | same as `creator` |
| `account` | The executing wallet | — |
| `creatorAddress` | The card creator (referral / fee recipient) | — |
| `deadline` | `now + seconds` (unix) at build time | `seconds` |
| `krwRate` | The signed won price of one ETH (`lib/krw-rate.ts`), read when the tx is built; `bytes`. No price, no build. Points compare everything but this argument. | — |
| `quoted` | A minimum received, quoted live when the tx is built: the target's own view (or a fixed quoter's) for the same amounts, less `QUOTE_SLIPPAGE_BPS` (1%). No quote, no build (409 `No minimum could be quoted…`), never a floor of 1. A top-level `uint` arg, or a `uint` anywhere inside an `encoded` arg (then with an explicit, unique `name`); never in a plain tuple or array. | `quote: { abi, args, output, outToken, to?, simulated? }` (see below) |
| `tuple` | A struct, from nested specs in component order | `components: ArgSpec[]` |
| `array` | An array `T[]` / `T[n]`, one spec per element | `items: ArgSpec[]` |
| `encoded` | A `bytes` arg that is itself `abi.encode(...)` of nested specs, e.g. a Universal Router command input. Nests (an `encoded` arg may hold arrays of `encoded` args), so a router program is written as data. | `types` (viem `parseAbiParameters` list, e.g. `'address currency, uint256 amount, bool payerIsUser'`), `args: ArgSpec[]` |
| `choice` | A fixed value picked by a closed-list param: `values[<the param's value>]`, coerced to the arg's ABI type. The param must be a creator/user param of the call with static `options` (no `optionsFrom`), and `values` must have exactly one entry per option. Used where one pick decides several fields (a pool's hook and parameters). | `param`, `values: { [option]: fixed value }` |

`name` on an arg is informational. Param fields: `param` (`[A-Za-z_]\w{0,31}`; `stage` and
`account` are reserved), `label`, `unit`, `default` (makes the param optional), `allowZero`,
`minLength`/`maxLength` (strings, default 1/256, in UTF-16 code units), `maxBytes` (strings: the most
UTF-8 bytes, for a contract that checks `bytes(s).length`; the card and the server say "a Latin
letter, number or space is 1 byte, a Korean character 3"), `pattern` (full-match regex), `placeholder`.
The same `param` may feed several places (e.g. `amount` → `amountIn` and `value`) if source and
unit agree.

### Quoted minimums

A `quoted` arg names how to price the call it belongs to:

| Field | Meaning |
| --- | --- |
| `abi` | A `view` function on the block's target, human-readable ABI (e.g. `quoteExactInput`). |
| `args` | Its inputs in ABI order: `fixed`, or the block's **own** creator/user params (same source and unit). |
| `output` | The output that holds the amount received: a name, or a dotted path into a named tuple (`result.amountOut`). |
| `outToken` | The token received, for the card text: `{ param }` (one of the block's address params), `{ fn }` (a no-arg view on the target returning it, e.g. `baseToken`) or `{ address }` (a fixed token, for a block bound to one token such as a Pabal agent buy). |
| `to` | Optional: a fixed quoter contract to call instead of the block's target (e.g. a DEX's quoter lens). |
| `simulated` | Optional: `true` lets the quote function be `nonpayable` (a quoter that simulates the swap and reverts with the result, as Uniswap and PancakeSwap quoters do). Only with a fixed `to`; JEBI only ever `eth_call`s it. A `payable` quote function is never accepted. |

At `POST` the server (`quotePost` → `@jebi/core` `quoteBlock`) calls the view with the amounts the
transaction carries, **after** the fee-inclusive split when the stage is routed (the target receives
the typed amount less the commission, so it is quoted on that), takes 1% off (rounded down) and puts
it in the arg. The review then leads with `You receive at least N SYMBOL (quoted now, less 1%
slippage).` and `review.receive[]` carries the figures (see protocol.md). An RPC failure, a revert
(e.g. a graduated Ammora curve) or a zero quote stops the build with a 409; the card shows the text.

Seed blocks with a quoted minimum: `ammora.curve.buy` (`quoteExactInput(includedAmountIn, false)` →
`result.amountOut`, the very function the swap checks `minimumAmountOut` against) and
`sae.launchpad.buy` (`quoteBuy(token, amountIn)` → `tokensOut`, selector `0x0d7a94f6` from the
unverified bytecode, proven against `buy` by simulation), and `giwater.swap.eth-buy`
(PancakeSwap Infinity `CLQuoter.quoteExactInputSingle` at `0xf93c…3C0b`, `to` + `simulated`, for the
picked pool and the ETH that reaches the Universal Router, i.e. after the commission when routed →
`amountOut`; the minimum sits inside the encoded swap params as `amountOutMinimum`), and the
`pabal.agent.buy-*` blocks (CurveMarketV5 `quoteBuy(agentId, quoteIn)` → `tokensOut`, the function
`buy` prices with, on the PUSD the market receives: net of the commission when routed; `buy`
scales the minimum down by what it used near graduation). `allowPartialFill` stays `true` on the
Ammora buy: the curve compares the minimum with what it actually fills, and the quote already
prices a partial fill near graduation, so the floor holds either way. Changing a block this way
changes its spec hash: run `pnpm --filter @jebi/contracts configure` (`setSpec`) after deploying.

### Live options (Ammora curves)

A creator- or runner-picked param with `options` may also name a live catalog: `optionsFrom`. The
two Ammora buy blocks (`ammora.curve.buy`, `ammora.swap.buy`) use `optionsFrom: 'ammora-curves'`
(`AMMORA_LIVE_CURVES`); their static `options` (`AMMORA_CURVES`) stay as the fallback.

The web server keeps the catalog itself (`apps/web/src/lib/ammora-catalog.ts`, started from
`src/instrumentation.ts`):

- **Discovery.** It reads the Ammora factory `0x3535…68fA`'s `LaunchCreated` logs from its
  deployment block (36228313) in chunks of at most 9000 blocks (the RPC refuses more than 10k), four
  in parallel, each retried. A cursor in `KvState` (`ammora.cursor`) makes each refresh read only new
  blocks, and it never moves past a chunk that failed (or a curve whose quote token could not be
  read): the next refresh reads it again. Curves quoted in WETH are saved in `AmmoraCurve`; the
  others never count. The first backfill (about 2,450 curves, ~740 chunks) takes about a minute.
  Under throttling it slows down rather than giving up: each chunk gets 5 attempts with jittered
  backoff; a failed chunk ends its wave, halves the requests in flight (down to 1, raised again
  after each clean wave), and after a pause the scan goes on from the cursor. A refresh stops
  scanning after 4 waves in a row without progress (or 5 minutes); while the scan is incomplete the
  next refresh comes after 30 s, doubling while nothing moves, up to `AMMORA_REFRESH_MINUTES`.
- **Backfill first.** Until the scan has reached the head once, nothing is ranked, saved or
  loaded: `GET /api/ammora/curves` answers `source: 'static'` with `scan: { cursor, head,
  complete }` to watch the progress, and the static seed options stay in charge. The saved snapshot
  carries `backfilled: true`; one without it (saved by an earlier version after an incomplete
  backfill) is ignored. After the backfill, a refresh whose incremental scan is incomplete still
  ranks and publishes the curves up to the cursor (newer launches wait for the next refresh).
- **Ranking.** Every curve that has not left trading is read through Multicall3 (`status`,
  `quoteReserve`, `migrationQuoteThreshold`); status 2 (ready to migrate) and 3 (migrated) are
  final and not read again. The 7-day net buy is `quoteReserve` now minus `quoteReserve` 604,800
  blocks ago (an archive `eth_call`, made only for curves that could pass; 0 for a curve made inside
  the window). Offered: status 1, progress (`quoteReserve / migrationQuoteThreshold`) under 90%,
  net buy at least 0.01 WETH, ranked by net buy, top 20. Token name and symbol are read only for the
  offered curves, once, and kept in the database. Labels are cleaned (control characters dropped,
  lengths capped): anyone launching a token picks its name.
- **Routing.** For each offered curve it reads `JebiRouter.allowedCall(curve, swapExactInputWithReferral)`
  and sets `routed`. A curve the router does not allow yet is offered anyway and built direct (no
  commission) until the admin opens it (`configure`, below). `ammora.swap.buy` shows the router as
  its spender before the pick only while every offered curve is routed.
- **What creators see, what still resolves.** The offered curves are the picker (forms,
  `GET /api/registry`, the card's token picker). Every other WETH curve the factory made is still
  **accepted** (a card made earlier keeps validating, building and quoting; a graduated one explains
  itself through the pre-check), but is never listed in a field, a form or an API response. Static
  `AMMORA_CURVES` the catalog does not offer stay accepted too (and keep their router listing).
- **Not in the spec hash.** The catalog lives in server memory (`setLiveOptions`), not in the block
  definition: the spec hash registered on chain does not change when the list does. (Adding
  `optionsFrom` changed it once: run `configure` / `ammora-configure` for `setSpec`.)
- **Fail safe.** Every refresh saves its snapshot (`KvState` `ammora.snapshot`) and then loads it.
  A server start loads the saved snapshot first (waiting at most 3 s for the database), then
  refreshes in the background and every `AMMORA_REFRESH_MINUTES`; refreshes never overlap. A failed
  refresh is logged (`ammora_catalog_refresh`) and the loaded catalog stays. With no snapshot at all
  (a fresh database, the RPC down) the static seed options work exactly as before. A refresh that
  offers nothing leaves the static options offered.
- **Settings** (env, defaults): `AMMORA_REFRESH_MINUTES` 15 (0 = live catalog off),
  `AMMORA_TOP_N` 20, `AMMORA_MIN_NET_BUY_WETH` 0.01, `AMMORA_MAX_PROGRESS_PERCENT` 90,
  `AMMORA_WINDOW_BLOCKS` 604800, `AMMORA_SCAN_CHUNK_BLOCKS` 9000 (at most), `AMMORA_SCAN_PARALLEL` 4.

`GET /api/ammora/curves` returns the offered list: `{ source: 'live' | 'static', refreshedAt, head,
settings, curves: [{ curve, token, createdBlock, name, symbol, label, progress, netBuy7d,
quoteReserve, routed }] }` (`progress` in percent, amounts in wei of WETH; `source: 'static'` and
null figures before the first catalog load). `pnpm --filter @jebi/contracts configure` reads it
(`JEBI_SITE_URL`, default `JEBI_URI_BASE`) and opens the router (`setCalls`) for each offered
curve not allowed yet, after checking it on chain: the factory's `LaunchCreated` log at
`createdBlock`, an EIP-1167 clone of the curve implementation `0x0141…C031`, quoted in WETH, trading. The scheduled
[router audit](operations.md#ammora-router-monitoring) checks for pending approvals without a key.

### Units

`unit` defaults from the ABI type (`address` → `address`, `uintN` → `raw`, `string` → `string`,
`bytesN` → `hex`, `bool` → `bool`).

| Unit | Input | Encoded |
| --- | --- | --- |
| `ether` | `"0.05"` (≤ 18 decimals) | wei |
| `{ "decimals": n }` | `"1.5"` (≤ n decimals) | `1.5 × 10ⁿ` |
| `raw` | `"123"` | as-is |
| `address` | `0x…` (checksum-valid if mixed case) | address |
| `string` / `hex` / `bool` | text / `0x…` bytes / `true`·`false` | as-is |

Numeric creator/user params must be > 0 unless `allowZero`, and fit the `uintN` they feed. Every
failure is a `400` with a message such as `invalid amount: abc`, `amount must be positive`,
`missing recipient (Recipient address)`, `invalid eventId: must be 1-256 characters`.

### Approvals

`approvals` lists the ERC-20 `approve` transactions the executor sends (in order, each confirmed)
before the block's own call; POST returns them as `approvals[]` next to `transaction`.

| Field | Value |
| --- | --- |
| `token` | ERC-20 address |
| `spender` | a fixed address, or `'target'` = the block's own target (use it when the target is a creator param, e.g. a per-token Ammora curve) |
| `amountParam` | name of a numeric creator/user param whose value is the allowance, **or** |
| `amount` | a fixed allowance in raw token units (`"138863172000"`), for blocks whose call amounts are fixed |

Exactly one of `amountParam` / `amount` is required.

### Builtins

`stamp` (EAS attest with an inner ABI-encoded payload) and `name` (JebiNames `claim(name)`; the
registrar itself checks the caller's Dojang verification on chain, and the builtin keeps the
name-format check) use dedicated builders. A builtin block keeps
a fixed `target`, declares the params its builder consumes in `args` (explicit `unit`), and is
never routed. Transfer and mint are ordinary declarative blocks.

### Validation

`validateBlockDef` runs on every seed block at load (so a bad edit fails the tests and the build):
shape, category, chain id, address checksums, that `args` match the ABI's inputs in count and
type (recursively for tuples/arrays), that units fit types, that `value` is only set on `payable`
functions (or plain sends), that approvals reference numeric params, that a `quoted` arg is a
top-level `uint` (or a named `uint` inside an `encoded` arg) whose quote is a `view` (or a
`nonpayable` quoter declared `simulated` on a fixed `to`) reading only the block's own params into a
`uint` output, that an `encoded` arg feeds `bytes` and its `types` parse, that a `choice` covers
exactly the options of a static closed-list param of the call, and that ids are unique.

## Adding a partner block

1. Append an object to `SEED_BLOCKS` in `packages/core/src/blocks.seed.ts`. Copy the commented
   `exampledex.swap.eth-for-token` entry for a struct-arg swap, or a live partner block
   (e.g. `ammora.curve.buy` for a creator-picked target with an approval).
2. Prove it: build the approvals and tx with `buildBlockApprovals`/`buildBlockTx` for a test
   wallet and simulate them (with any prerequisite blocks first) via `eth_simulateV1`.
3. Set `project.verified: true` only for a project JEBI has vetted.
4. Set `routable: true` only if the function does not read `msg.sender` (approvals, recipients,
   claimants). If routed, the (target, selector) must also be allowed on JebiRouter: run
   `pnpm --filter @jebi/contracts configure` (admin key), which derives the allowlist from the seed.
5. `pnpm --filter @jebi/core test` — validation runs over the seed.

## Seed blocks

All projects but Pabal are `verified: true` (GIWA itself, or a vetted cohort partner). Pabal is
`verified: false`: no site could be tied to its contracts and one EOA owns PUSD and the market, so
its cards say "Includes a contract outside the registry" until JEBI vets it. Every block was
proven by building its approvals and tx with `buildBlockTx`/`buildBlockApprovals` and simulating
them on the live chain (`eth_simulateV1`, prerequisite blocks in sequence).

| id | Project | Target | Chain | Inputs (C = creator, U = user) | Approvals | Routable |
| --- | --- | --- | --- | --- | --- | --- |
| `jebi.eth.transfer` | JEBI | C `recipient` | 91342 | U `amount` ETH | – | yes |
| `jebi.nft.mint` | JEBI | JebiNFT `0xf91D…9692` | 91342 | – | – | yes |
| `jebi.eas.stamp` | JEBI | EAS (builtin) | 91342 | C `eventId` | – | no |
| `jebi.names.claim` | JEBI | JebiNames (builtin) | 91342 | U `name` | – | no |
| `giwa.bridge.deposit-eth` | GIWA | OptimismPortal `0x9569…C78A` `depositTransaction` | **11155111** | U `amount` ETH (= msg.value = `_value`) | – | no |
| `giwa.weth.wrap` | GIWA | WETH9 `0x4200…0006` `deposit()` | 91342 | U `amount` ETH | – | no |
| `giwa.dojang.verify` | GIWA | GIWAFaucetExtension `0x63CC…6121` `payAndIssueEAS()` | 91342 | fixed 0.001 ETH fee | – | no |
| `giwa.upname.register` | GIWA | UPNameRegistry `0x091D…9628` `register(name)` | 91342 | U `name` (a-z0-9-, 3–32) | – | no |
| `giwa.faucet.test-token` | GIWA | VerifiedTokenFaucet `0xfe4b…e83e` `claim()` | 91342 | – (10 TEST / day) | – | no |
| `ammora.curve.buy` | Ammora | C `curve` `swapExactInputWithReferral` (buy, quoted `minimumAmountOut`, referrer = card creator) | 91342 | C `curve` (the live Ammora list, else `AMMORA_CURVES`), U `amount` WETH | WETH → `target`, `amount` | no · **token: listed curves** |
| `ammora.tamm.buy` | Ammora | tAMM pool `0x1EF9…BCf8` `swapExactIn(WETH, amount, 1, account, deadline, creator)` | 91342 | U `amount` WETH | WETH → pool, `amount` | no · **token** |
| `ammora.tamm.stake` | Ammora | Season 2 staking `0x091d…3C27` `deposit(amount)` | 91342 | U `amount` tAMM (6 dp) | tAMM `0x10B3…8B06` → staking, `amount` | no |
| `sae.teth.claim` | SAE | tETH `0xb3Bd…d44a` `claim()` | 91342 | – (0.5 tETH) | – | no |
| `sae.launchpad.buy` | SAE | launchpad v2 `0xA238…9080` `buy(token, amountIn, quoted minTokensOut)` | 91342 | C `token`, U `amount` tETH | – (pulls tETH itself) | no · **token** |
| `giwater.earn.deposit` | Giwater Finance | earnUSD `0xBAC1…9f1A` ERC-4626 `deposit` | 91342 | U `amount` USDC (6 dp) | USDC → vault, `amount` | no · **token** |
| `giwater.sentusd.deposit` | Giwater Finance | Sentora USD (sentUSD) `0x245f…5FB6` ERC-4626 `deposit` | 91342 | U `amount` USDC (6 dp) | USDC → vault, `amount` | no · **token** |
| `giwater.yzsyrup.deposit` | Giwater Finance | Yuzu Syrup (yzSyrup) `0xc68E…3FD4` ERC-4626 `deposit` | 91342 | U `amount` USDC (6 dp) | USDC → vault, `amount` | no · **token** |
| `giwater.swap.eth-buy` | Giwater Finance | Universal Router `0xe958…9B19b5` `execute(0x10, [SETTLE, CL_SWAP_EXACT_IN_SINGLE, TAKE], now + 1200)` (PancakeSwap Infinity CL, quoted `amountOutMinimum`, recipient = runner) | 91342 | C `token` (USDC, tAMM, AAPL or BTC: picks the ETH pool), U `amount` ETH | – | **yes** (`route`) |
| `quadrix.qduo.faucet` | Quadrix Finance | qDUO faucet `0x4a8A…7add` `faucetAll()` | 91342 | – | – | no |
| `quadrix.qduo.create` | Quadrix Finance | qDUO vault `0xa4DB…3162` `create(amounts, receiver)` | 91342 | – (fixed one-faucet basket) | mBTC + mWC → vault, fixed amounts | no |
| `quadrix.qduo.redeem` | Quadrix Finance | qDUO vault `redeem(shares, receiver)` | 91342 | U `shares` (18 dp) | – | no |
| `pabal.pusd.claim` | Pabal | PUSD `0x7Fe4…D9Fb` `claim()` | 91342 | – (10 PUSD / 24 h per wallet) | – | no |
| `pabal.agent.buy-ibn` | Pabal | CurveMarketV5 `0xAAa4…df2C` `buy(261, quoteIn, quoted minTokensOut)` | 91342 | U `amount` PUSD | – (PUSD trusts the market) | no · **token** (sweep IBN) |
| `pabal.agent.buy-hblmp` | Pabal | CurveMarketV5 `buy(58050, quoteIn, quoted minTokensOut)` | 91342 | U `amount` PUSD | – | no · **token** (sweep HBLMP) |
| `pabalrace.horse.enter` | Pabal | PabalRace `0x37cD…fCbd` `enter(name, coat)` | 91342 | U `name` (1–20 bytes), C `coat` (Coat 1–4 = 0–3) | – | no |
| `pabalrace.horse.spur` | Pabal | PabalRace `spur()` | 91342 | – (needs a horse) | – | no |

Notes for card clients:

- **Cross-chain stage.** `giwa.bridge.deposit-eth` runs on Ethereum Sepolia (`transaction.chainId
  = 11155111`, `GET … chainId`). The wallet must switch chains, and the ETH appears on GIWA only
  after ~1–3 minutes; the next GIWA stage should wait (or tell the user to) before sending.
- **Approvals per stage:** `ammora.curve.buy` 1 (WETH), `ammora.tamm.buy` 1 (WETH), `ammora.tamm.stake` 1 (tAMM), `giwater.earn.deposit` /
  `giwater.sentusd.deposit` / `giwater.yzsyrup.deposit` 1 (USDC),
  `quadrix.qduo.create` 2 (mBTC, mWC); all others 0.
- **Creator-picked targets come from a closed list.** `ammora.curve.buy`'s `curve` param has
  `options` (`AMMORA_CURVES` in the seed) extended by the server's live list of Ammora factory
  curves ([Live options](#live-options-ammora-curves)): the composer shows a picker of the offered
  ones, and any address that is neither a listed curve nor a WETH curve made by the Ammora factory
  is refused at card creation and when a stored card is built (web audit C-2/C-3). Without a live
  catalog, seven static curves are
  offered, the one with the most room before graduation first (Oshi, Numencash, Static Cobalt,
  Onyx Orbit, Pabal 2.0, Golden Cobalt, Soul; each migrates at 0.05 WETH of quote reserve).
  NEXIUM, ZeCash on Moralume and DexGate have graduated and are kept as `retired: true`
  (accepted for cards already made, no longer offered). Every stage summary
  carries `target` (what the wallet calls) and `spenders` (whom it approves: the JebiRouter when
  token-routed, else the block's approval spender) for the card UI to display.
- **Live pre-checks (Ammora).** Before `POST /api/calls/{id}` hands out a transaction it reads the
  chain (`ammoraPrecheck` in `packages/core/src/ammora.ts`): a curve whose `status()` is not 1
  (trading) answers 409 "This token has left its launch curve…" (or "not open yet"), and
  `ammora.tamm.stake` checks Ammora's admission rules (`excluded`, `depositsPaused`, `periodEnd`,
  the identity contract's `revoked`/`eligible`) and says what is missing. If the chain cannot be read
  the check is skipped and the wallet's simulation stays the backstop.
- **Buy and stake tAMM.** `giwa.weth.wrap` → `ammora.tamm.buy` → `ammora.tamm.stake` is a working
  chain call with no address for the creator to type. tAMM has no launch curve: it trades on
  Ammora's WETH/tAMM pool (a clone of the verified ARLCompoundingPoolV4), the same pool ammora.org's
  own "Buy tAMM" uses. The runner types the stake amount (at most what they hold). The pre-check
  refuses the buy while the pool is not active (Ammora has said tAMM liquidity may move to a new
  pool; the block's pool address would then need an update).
- **Ammora staking admission.** `ammora.tamm.stake` only works for a wallet Ammora has admitted
  (Season 2 sign-up on ammora.org, recorded on chain in `0x95E4…B3B7`); others revert on chain
  (`0xb4fa3fb3`), which the pre-check turns into a message. Withdrawals stay on ammora.org.
- **Fixed amounts.** `giwa.dojang.verify` sends exactly the on-chain `fee()` at listing (0.001
  ETH; the contract forwards all of msg.value). `quadrix.qduo.create` deposits one `faucetAll()`
  allotment (proportional to the vault at listing, ~2,000 shares). If either contract changes,
  update the constants in the seed.
- **Pabal.** PUSD (`0x7Fe4…D9Fb`, "Pabal USD", 18 dp) is the test dollar Pabal's agent tokens
  trade in; its faucet `claim()` mints 10 PUSD per wallet every 24 hours and its EOA owner can pause
  it. CurveMarketV5 (`0xAAa4…df2C`, verified) runs one bonding curve per agent id, quoted in PUSD;
  a curve trades while `curves(id).status == 0` and sells out ("graduates") at 15,000 PUSD net.
  Anyone names an agent, so there is **one buy block per reviewed agent** with the agent id, the
  quote args and the swept token fixed together (two creator params could disagree and strand the
  bought tokens on the router). Listed on 2026-12-03 (`PABAL_AGENTS`): 261 Ibnthami (IBN, ~67% to
  graduation, 835 buys by 779 wallets in the previous 86,400 blocks) and 58050 Harbor Lamp
  (HBLMP, ~4%, 111 buys by 84 wallets). Passed over: 393 NIGHT (~90%, graduating within days) and
  199 Night Crow (NIGHTC, 3 wallets in that window). Before a buy the server checks the curve
  (`pabalPrecheck`): a curve that left trading answers 409 "This agent's Pabal curve isn't
  trading right now…"; the claim checks the faucet pause and the wallet's cooldown; enter checks the
  wallet has no horse yet. To list another agent, review its name and curve and add it to
  `PABAL_AGENTS`; to retire one that graduated, keep its block (its cards explain themselves).
- **Pabal Race.** PabalRace (`0x37cD…fCbd`, verified, immutable, no owner): one horse per wallet,
  `enter(name, coat)` with a name of 1–20 **bytes** (`bytes(name).length`; a Korean character is 3
  bytes, so 6 Korean characters fit) and a coat 0–3, then `spur()` moves it in the current
  ten-minute race (reverts `NoHorse` without a horse). Neither the contract nor its metadata names
  the coats (pabal.xyz is a parked domain), so the creator picks a neutral "Coat 1"–"Coat 4". Both
  calls act for `msg.sender`: direct only, no commission. Spur has no pre-check, so an enter → spur
  chain call can run as one batch.
- **Prerequisites (on-chain, not enforced by the registry):** UP name and TEST faucet need a
  DOJANG-verified wallet; SAE buy needs tETH; Giwater deposit needs test USDC (Giwater's faucet
  needs a server signature, so it is not a block); qDUO create needs the faucet basket; redeem
  needs qDUO shares; a Pabal buy needs PUSD (`pabal.pusd.claim` first); spur needs a horse.
- **ETH routing (`route` / `pay`)**: `jebi.eth.transfer` (`pay`, 1% on the ETH sent),
  `jebi.nft.mint` (`route`, zero value, so no fee) and one partner block, `giwater.swap.eth-buy`
  (`route`, 1% on the ETH sent, included in the typed amount). Every other partner block credits or
  pulls from `msg.sender`. "token" in the Routable column = routed through JebiRouter `routeToken`
  when `JEBI_ROUTER` is set; see [Token commission routing](#token-commission-routing-routetoken).
- **Giwater ETH buy.** Giwater's swap is an unmodified PancakeSwap Infinity CL deployment
  (UniversalRouter `0xe958…9B19b5`, Vault `0xC296…9Ac7`, CLPoolManager `0x1B24…6bDc`, CLQuoter
  `0xf93c…3C0b`). The creator picks the token (`token`: USDC, tAMM, AAPL or BTC); each names one ETH
  pool (fee 2011, tickSpacing 60; only ETH/BTC has a hook, DojangGateHook `0x8a2C…0a6F`, which gates
  adding liquidity only). The pool keys are `GIWATER_ETH_POOLS` in the seed, read back from the
  CLPoolManager (`poolIdToPoolKey`). The program is amount-free: `SETTLE(native,
  CONTRACT_BALANCE, payerIsUser=false)` pays with exactly the ETH that reached the Universal Router,
  `CL_SWAP_EXACT_IN_SINGLE` swaps the open delta (`amountIn = 0`) with the quoted minimum, and
  `TAKE(token, runner, 0)` pays it all to the runner. It never reads `msg.sender`, so through
  `JebiRouter.route` the commission is taken and the rest forwarded; nothing stays on the Universal
  Router (in simulation the fixed-amount form Giwater's site builds left ETH on the Universal Router,
  so it is not used). Simulated with `eth_simulateV1`, direct and routed, for all four pools
  (`apps/web/test/regression/e2e/giwater-eth-buy.e2e.ts`).

### Showcase cards

`CREATOR_KEY=0x… node apps/web/scripts/seed-showcase.mjs [baseUrl] [--check]` creates seven chain
cards over these blocks (bridge → wrap → Ammora buy, DOJANG → UP name → TEST faucet, SAE, Giwater,
Quadrix, tip, mint), each signed by the creator key, and prints their URLs; `--check` then GETs and
POSTs every stage. Cards created before signatures were required are `legacy` (no creator trust
mark); `DATABASE_URL=… CREATOR_KEY=0x… node apps/web/scripts/resign-showcase.mjs [--dry-run]`
re-signs that creator's legacy cards in place (same shortIds and links).

### Creating a card (signed)

`POST /api/blinks` accepts **only** `template: "chain"` cards (the legacy templates still read and
run, but can no longer be created). The body is checked strictly and must be signed by `creator`:

```json
{ "template": "chain", "creator": "0x…", "title": "≤ 80", "description": "≤ 280",
  "icon": "optional: this site's /img/cards/<name>.jpg or /api/images/<id>",
  "params": { "stages": [{ "blockId": "…", "params": { … }, "label": "≤ 40" }] },
  "issuedAt": 1764400000, "signature": "0x…" }
```

`signature` is an EIP-712 signature by `creator` of
`PublishCard { string notice; string title; address creator; bytes32 contentHash; uint256 issuedAt }`
in domain `{ name: "JEBI cards", version: "1", chainId: 91342 }`, where `notice` is
"Sign to publish. No gas." and `contentHash = keccak256(canonicalJson({ template, creator
(lowercase), title, description, icon ?? null, params, issuedAt }))` over the fields **as sent**
(`@jebi/core` `cardPublishTypedData`, `cardContentHash`). `issuedAt` must be within 15 minutes
before / 5 minutes after the server clock; the same signed body publishes once (409 after). Unknown
fields, non-strings, over-long text, control characters, a non-JEBI icon and bodies over
`JEBI_MAX_BODY_BYTES` (413) are refused. The response is `{ shortId, url, points: { awarded: 0,
onFirstRun: 20 } }`: publishing earns nothing until someone else runs the card. GET metadata says
`creator.signed`; an unsigned (legacy) card never shows the creator's Dojang mark.

## Chain cards

A card with `template: "chain"` stores `params: { stages: ChainStage[] }`, 1–5 stages:

```json
{ "stages": [
  { "blockId": "jebi.nft.mint", "params": {}, "label": "Mint a GOURD" },
  { "blockId": "jebi.eth.transfer", "params": { "recipient": "0x…" } }
] }
```

`params` holds exactly the block's creator params (`blockCreatorParams(block)`); unknown keys
are rejected. `POST /api/blinks` validates every stage (`stage N: unknown block x`,
`stage N: missing recipient …` → 400) and stores the normalised form.

Rendering reuses the flow mechanism: a single-stage card renders like a standalone template
(`label` = block label, href `…/api/calls/{id}?{param}={param}…`); a multi-stage card renders
`Stage i/n — label` with `?stage=i&…` and POST returns `next.href` on every stage but the last.
The five legacy templates (`transfer`, `mint`, `stamp`, `name`, `flow`) still read and run for cards
stored before `chain` existed, but cannot be created any more.

GET metadata adds optional fields (all templates):

```ts
stages: StageSummary[]   // { index, total, blockId|null, blockName, projectName, projectVerified, chainId, label, routed,
                         //   target?, spenders?, approve?[], onchain?, sponsorable? }
stage: number            // current stage index
chainId: number          // chain of the current stage
trust: { dojang, blocksVerified }   // blocksVerified = every stage's project verified
commission?: { bps, router, token?, symbol? }  // current stage goes through JebiRouter (token fields: routeToken)
```

Legacy stages map to a seed block only when they call the same contract (e.g. a `mint` card on
the JebiNFT address); otherwise `blockId: null, projectVerified: false`.

## Commission routing (JebiRouter)

With `JEBI_ROUTER` set, a chain-card stage whose block is `routable`, not a builtin, and on
chain 91342 is built as a router call:

- plain ETH send (`abi: ''`) → `router.pay(recipient, creator, cardId, maxFeeBps)`
- any other call → `router.route(target, data, creator, cardId, maxFeeBps)` — the (target, selector)
  must be allowed on the router (`configure`)

`cardId = keccak256(utf8(shortId))`. On chain the fee is on top of the routed amount, matching
`JebiRouter.quote`: `fee = floor(amount × feeBps / 10000)`, `value = amount + fee`, with `feeBps` from
`JEBI_FEE_BPS` (default 100 = 1%; must match the deployed router). `maxFeeBps` = that same value,
so if the on-chain fee were raised after the card was built the transaction reverts instead of
charging more. On chain the fee is charged on what the target kept; a refund carries its share of
the fee back.

**Fee-inclusive typed amounts.** For the card's runner the typed amount is the total they spend:
when the routed amount comes from a `user` param, the server builds the block with the largest
`amount` such that `amount + fee(amount) <= typed` (`amountBeforeFee`, `feeInclusiveParams`,
`applyFeeInclusive` in [`router.ts`](../packages/core/src/router.ts), the router's rounding). The
router still forwards `amount` in full to the target and charges its fee on it. A fixed or
creator-set price keeps the target's amount exact and carries the commission on top (no routed
block has one today). The POST response then carries
`commission: { bps, router, fee, amount, total, inclusive }` (wei strings) and the message says it
in words, e.g. `Sending 0.01 ETH to 0x…. Includes a 1% JEBI commission: 0.000099009900990099 ETH of
the 0.01 ETH you send (0.009900990099009901 ETH reaches the app).` Zero-value routed calls say there
is no commission. Legacy templates are
never routed. With `JEBI_ROUTER` unset everything is built directly, as before.

## Token commission routing (routeToken)

The same JebiRouter (`JEBI_ROUTER`, [contracts.md](contracts.md#jebirouter--jebifeevault)) builds
token-spending stages. `JEBI_ROUTER_V2` is no longer used (ignored with a warning if still set).
With `JEBI_ROUTER` unset, every block is built directly.

### The `tokenRoute` field

```ts
tokenRoute?: {
  tokenIn: '0x…',                // ERC-20 the call spends; the commission is taken in it
  symbol: 'tETH',                // for messages
  amountParam: 'amount',         // numeric creator/user param = amount spent  (or `amount: '123'` fixed raw)
  sweep?: ['0x…' | { param: 'token' }], // outputs the target pays to msg.sender (≤ 8): fixed or a creator address param
  onlyTargets?: ['0x…'],         // creator-picked target: route only these (each an allowed call)
  pullsWithoutAllowance?: true,  // the target pulls tokenIn from msg.sender with no allowance (SAE):
                                 // `configure` sets it as the target's watched token on the router
}
```

Validation (`validateBlockDef`): `tokenIn` an address, `symbol` non-empty, exactly one of
`amountParam`/`amount` (the param must be numeric), sweep params must be creator **address** params,
no builtins or plain ETH sends, and the block's `approvals` may only be of `tokenIn` (through the
router the user approves the router; an approval of anything else could not help). `routable`
(the V1 ETH flag) is independent and stays `false` for these blocks.

### What the POST returns

A chain-card stage is token-routed when its block has `tokenRoute`, runs on 91342, is not a
builtin, and (with `onlyTargets`) its target is listed (`isTokenRouted` in
[`router.ts`](../packages/core/src/router.ts)). Then POST returns:

- `transaction` = `JebiRouter.routeToken(target, data, tokenIn, amount, sweep, creator, cardId,
  maxFeeBps)` to the router, `value` = block value + the ETH fee (0 for every seed block);
- `approvals` = **one** `tokenIn.approve(router, amount + fee)` with the fee **rounded up**; for a
  typed amount, `amount` is chosen so that `amount + fee` is at most what was typed (as above)
  (`quoteTokenFee`, = `JebiRouter.quoteToken`) — replacing the block's approval to the target
  (Giwater, Ammora) or adding one where the target pulled without approval (SAE);
- `commission: { bps, router, fee, amount, total, token, symbol, decimals, inclusive }` (raw token units; `fee`
  is the most charged — on chain it is charged on what the target actually spent, the rest returns);
- a message such as (live, Giwater, `amount=1`) `Depositing 1 USDC into Giwater Earn. Includes a 1%
  JEBI commission: at most 0.009901 USDC of the 1 USDC you spend (the app gets up to 0.990099 USDC).
  You approve the JEBI router for 1 USDC instead of the app; the commission is charged only on what
  the app actually spends, the rest comes back.`

GET marks the stage `routed: true` and adds `commission: { bps, router, token, symbol, inclusive }`;
the card says "A 1% JEBI commission is included in the tETH amount, shared with the card creator."
`POST /api/points/claim` accepts the router as `to` for such a stage when the receipt holds the
router's `TokenCallRouted` event for this card's `cardId`, the stage's target and selector, the
block's `tokenIn` and `spent > 0` (single transaction or batch alike; see [MOI points](#moi-points)).

### Which blocks are token-routed, and why not the others

Each routed block was proven through the router; SAE and Ammora ran live through the current
JebiRouter on 2026-11-29 (txs in [contracts.md](contracts.md#on-chain-proof-of-the-router-2026-11-29-through-the-local-app-demo-wallet-as-user-wallet-2-as-card-creator)).

| Block | Token-routed | Reason |
| --- | --- | --- |
| `sae.launchpad.buy` | **yes** — tETH, sweep the creator's `token`, tETH watched | Launchpad pulls tETH from the router (no allowance needed), pays the bought token to the router; the sweep returns it. Live tx `0x232c38ec…f5e6`. |
| `ammora.curve.buy` | **yes, listed curves only** | Curve pulls WETH, pays `recipient` = user directly. The curve is picked from `AMMORA_CURVES`; each is an allowed call. `allowPartialFill` stays `true`: near graduation the fee is charged only on what the curve took. Live tx `0x49e927d3…914e`. |
| `giwater.earn.deposit`, `giwater.sentusd.deposit`, `giwater.yzsyrup.deposit` | **yes** — USDC | OZ ERC-4626 `deposit(assets, receiver)`; shares minted to the user. Only `deposit` is allowed on each vault (never `redeem`/`withdraw`, audit V2-01). The sentUSD and yzSyrup vaults share earnUSD's verified source and USDC; direct and routed deposits were simulated with `eth_simulateV1` (router allowlist overridden until `configure` runs). |
| `pabal.agent.buy-ibn`, `pabal.agent.buy-hblmp` | **yes** — PUSD, sweep the agent token, PUSD watched | CurveMarketV5 `buy` pulls PUSD from the router (PUSD trusts it, no allowance needed; the router approves it anyway) and pays the agent token, and near graduation a PUSD refund, to the router: the sweep returns the token, the refund comes back with its fee. Only `buy` (`0x40993b26`) is allowed on the market, never a sell. Simulated with `eth_simulateV1` through the live router, allowlist overridden until `configure` runs (`apps/web/test/regression/e2e/pabal.e2e.ts`). |
| `quadrix.qduo.create` | no | Two input tokens; `routeToken` takes one. |
| `quadrix.qduo.redeem` | no | Burns `msg.sender`'s shares: the router would need `tokenIn` = the vault = the target, which the router refuses by design; and a commission on exits is poor UX. |
| `ammora.tamm.buy` | **yes** — WETH | The pool pulls exactly `amountIn` from the router (`pullExact(msg.sender)`, verified source) and pays `recipient` = user directly; nothing to sweep. |
| `ammora.tamm.stake` | no | `deposit(amount)` credits the stake to `msg.sender`: through the router the router would be the staker (and is not admitted). Direct call, user approves tAMM to the staking contract. |
| `giwa.weth.wrap` | no | No token in; WETH credited to `msg.sender`. |
| `giwa.dojang.verify`, `giwa.upname.register`, `giwa.faucet.test-token`, `sae.teth.claim`, `quadrix.qduo.faucet`, `jebi.eas.stamp`, `jebi.names.claim`, `pabal.pusd.claim` | no | The attestation / name / faucet claim belongs to `msg.sender`; no token in. |
| `pabalrace.horse.enter`, `pabalrace.horse.spur` | no | The horse is `msg.sender`'s; through the router the router would own it. |
| `giwa.bridge.deposit-eth` | no | Ethereum Sepolia. |
| `jebi.eth.transfer`, `jebi.nft.mint` | no (`pay` / `route`) | No token in. |
| `giwater.swap.eth-buy` | no (`route`, ETH) | ETH in, through `route`: allowed call (UniversalRouter, `execute` `0x3593564c`). Safe to allow because `route` moves only ETH (no allowance is ever given to the Universal Router through it), Permit2 is never a router target (the router never approves Permit2, so no Universal Router command can pull the router's tokens), and the router holds no Infinity or V3 positions the position-manager commands could touch. The contract does not enforce that: if a position NFT ever lands on the router, the owner should rescue it at once (`rescueERC721`). Points check the whole program, not just (target, selector): see [MOI points](#moi-points). |

To add one: append `tokenRoute` to the block (set `pullsWithoutAllowance` if the target pulls its
payment token without an allowance), run `configure` with the admin key (it allows exactly the
block's (target, selector)), `check-registry`, and prove it with `eth_simulateV1` through the
deployed router (approve router → `routeToken`) before shipping. On a token-like target never allow
a selector that can spend a third party's allowance.

## On-chain registry (JebiRegistry)

Off unless `JEBI_REGISTRY` is set (JebiRegistry `0x4668a1dd990041Bc187ac50cb788B0882c3B7f12`,
[contracts.md](contracts.md#jebiregistry)). Every seed block is registered there as Verified, under
its curated id `keccak256(slug)`, with
`specHash = keccak256(canonical JSON of its definition)`; `GET /api/registry/{id}` serves the
definition, its canonical JSON and hash, so anyone can recompute it.

With the flag set:

- `GET /api/registry` adds `onchainRegistry` and, per block, `onchain: { registered, status,
  registrant, specHashMatches }`;
- every card stage summary (GET metadata, card listings) carries the same `onchain` field, and
  **`projectVerified` is true only if the seed says so AND the registry says Verified AND the spec
  hash matches** — so `trust.blocksVerified` and the card's "Verified block" mark now depend on the
  chain;
- `/registry` shows "Verified on chain" (or "On chain, definition differs" / "On chain: revoked" /
  "Not on chain") per block, linking to the registry's read-contract page.

Records are read once per 60 s (`apps/web/src/lib/onchain-registry.ts`), page by page
(`blocksPage`), Verified and Revoked only, curated ids only — proposals never feed a trust mark.
If the chain cannot be read, the last good copy is used for up to 10 minutes; after that, or with
no copy, the reader **fails closed**: every block reports `onchain.status: 'unverifiable'` and no
stage counts as verified (cards still build and run). Web audit R-1.

**Editing a seed block changes its hash.** After any edit to a block in `blocks.seed.ts`, run
`check-registry.ts` and have the registry owner call `setSpec(blockId, newHash, uri)`; until then
that block shows as "definition differs" and counts as unverified wherever the flag is on.

### Self-registration ("List your contract")

`/registry` has a form for contract owners (shown when `JEBI_REGISTRY` is set): connect a wallet,
paste a contract address, pick a function (from the explorer's verified ABI, or paste a signature),
name and describe it. The page builds the block definition (every input becomes a value the card's
user types; structs and arrays are refused — JEBI writes those by hand; `project.verified: false`),
shows its canonical JSON, spec hash and selector, checks `controls(target, wallet)` on the registry,
and sends `propose(...)` from the owner's wallet. The proposal is stored under its own id
`keccak256(abi.encode(slug, registrant))`, so it can never occupy a curated slug; each registrant may
have 5 open at once and may `cancel` its own. The proposal appears under "Proposed, awaiting
review", read from chain. JEBI's owner `verify`s (control is re-checked), `reject`s or `remove`s it. Logic: [`apps/web/src/app/_lib/listing.ts`](../apps/web/src/app/_lib/listing.ts).

**A proposed block is never composable.** Cards are built only from the seed. A proposal becomes a
block when JEBI reviews it, `verify`s it on chain and adds the definition (the same JSON, so the same
hash) to `blocks.seed.ts`. Loading verified community blocks into the composer automatically is the
next step and is not built.

(The 2026-11 demo proposal `jebi-router.withdraw-token` lives on the retired legacy registry (JebiRegistry V1)
`0x0Ba2…47ee` only.)

## Sponsored gas

Off unless `JEBI_RELAYER_KEY` is set (see [operations.md](operations.md)). A block marked
`sponsorable: true` can run with **JEBI paying the gas**: the card shows "Gas free · sponsored" in the
button's cost capsule when `GET /api/sponsor/eligibility?account=&shortId=&stage=` says the wallet
is eligible; pressing it asks the wallet for an **EIP-712 signature** (no transaction, no gas):

```
domain  { name: "JEBI", version: "2", chainId: 91342, verifyingContract: <JebiRouter of this deployment>, salt }
SponsoredCall { string card; uint256 stage; address account; address target; bytes32 dataHash; uint256 nonce; uint256 deadline }
```

`salt = keccak256("JEBI sponsored call " + <site origin>)` binds the signature to one deployment
(web audit S-4). The eligibility answer carries it: `call: { target, dataHash, salt }`; the card
runner (site and extension) signs exactly that domain.

`POST /api/sponsor { shortId, stage, account, nonce, deadline, signature, params? }` re-derives the
call from the card (client calldata is never used; `dataHash = keccak256(calldata)`), verifies the
signature, checks the policy (beneficiary is an EOA or an EOA delegated to Simple7702Account — any
other code is refused; DOJANG unless disabled; deadline ≤ 1 h; relayer balance floor and a healthy
relayer queue), **reserves** the per-wallet / global daily slot and the cool-down atomically (one
locked database transaction; failed attempts count), estimates the call (it must fit the fixed
`JEBI_SPONSOR_GAS_LIMIT`, default 150k) and sends the **direct** call (never through a router: a
zero-value call earns no commission) from the relayer with that fixed gas limit, through the
relayer's single-writer nonce manager. The card then follows the usual pending → success path. The points
claim credits the **signer** recorded for that transaction, not the relayer. A wallet that cannot
sign typed data falls back to the normal paid path; a declined signature cancels.

`sponsorable` is validated: fixed target, an explicit `account` argument (the beneficiary), no
value, no approvals, no `tokenRoute`, not a builtin — so the relayer being `msg.sender` is harmless.

| Block | Sponsorable | Why |
| --- | --- | --- |
| `jebi.nft.mint` | **yes** | Free, ownerless `mint(to)` with `to` = the user. Live: tx `0xc5b7b198…2f83` minted to a key with 0 ETH and no DOJANG (policy relaxed for the test), then credited +10 to that key. |
| `jebi.eth.transfer`, `giwa.bridge.deposit-eth`, `giwa.weth.wrap`, `giwa.dojang.verify`, `giwater.swap.eth-buy` | no | They spend the user's ETH. |
| `ammora.curve.buy`, `ammora.tamm.buy`, `ammora.tamm.stake`, `sae.launchpad.buy`, `giwater.earn.deposit`, `giwater.sentusd.deposit`, `giwater.yzsyrup.deposit`, `quadrix.qduo.create`, `quadrix.qduo.redeem`, `pabal.agent.buy-*` | no | They spend the user's tokens (or shares) from `msg.sender`. |
| `jebi.eas.stamp`, `jebi.names.claim` | no | Builtins: the attester / claimant is `msg.sender` — it would be the relayer. |
| `giwa.upname.register`, `giwa.faucet.test-token`, `sae.teth.claim`, `quadrix.qduo.faucet`, `pabal.pusd.claim`, `pabalrace.horse.enter`, `pabalrace.horse.spur` | no | Name, horse or tokens go to `msg.sender`; no explicit beneficiary argument (the relayer would receive them). |

The ERC-4337 path (EIP-5792 `paymasterService` → `/api/paymaster`, `/api/bundler`) sponsors the
same set, one call per operation: the sender's code must be exactly `0xef0100 ‖ Simple7702Account`,
`callData` exactly `execute(target, 0, data)` equal to the call the card derives for that sender,
and the ERC-7677 `context` must name the card step: `{ "card": "<shortId>", "stage": <n> }`. Batches
(`executeBatch`) and router entry points are not sponsored. Gas and fee caps:
[operations.md](operations.md#paymaster-and-bundler-policy).

## MOI points

| Event | Points | Reason | When |
| --- | --- | --- | --- |
| Card executed | +10 to the executor | `execute` | `POST /api/points/claim` |
| Card executed by someone else | +5 to creator | `creator_execute` | same claim, only if creator ≠ executor |
| First run of a card by someone else | +20 to creator, once per card | `card_create` | same claim (publishing alone earns nothing) |

Values live in `MOI_POINTS` (`@jebi/core`). Ledger: Prisma models `PointEvent` (one row per
credit) and `PointClaim` (one row per credited transaction, primary key `txHash`: **one transaction
credits exactly one card, once**). Claims are written in one locked transaction (`lib/points-ledger.ts`).

`POST /api/points/claim` `{ shortId, txHash, stage? }` fetches the receipt on the stage's chain and
requires `status: success` and that the block was mined **after the card was created**. The receipt
counts only when `eth_getBlockByHash` finds its block: a Flashblocks preconfirmed receipt has a
provisional block hash and can still change, so it is `409` (retry) until the block is sealed. Then:

- **routed stage** (`to` = JebiRouter): the router's own event must name this card's `cardId`, the
  stage's target and selector (`CallRouted`, or `TokenCallRouted` with the block's `tokenIn`), or be a
  `Paid` to the stage's recipient; its `sender` must be the executor, and where the stage moves value
  `spent` (`forwarded`) must be > 0. Nothing is weighted by an amount.
- **direct stage** (`to` = the stage's target): the transaction must be the card's own call for the
  sender — selector and every fixed, creator, account and creator-address argument re-derived and
  compared; user-typed amounts that move value must be > 0; ETH sends must carry value > 0. Builtins
  (stamp, name) need their event for the sender. Legacy ERC-20 transfer cards are not credited.
- **program blocks** (a block with an `encoded` arg, today `giwater.swap.eth-buy`): the target is a
  generic entry point (`execute`), so (target, selector) proves nothing. The calldata is decoded and
  compared in full, `encoded` args decoded level by level and required to be canonically encoded:
  command `0x10`, actions `0x0b060e`, the card's pool (token, hook, parameters, fee, pool manager),
  `TAKE` to the executor; only the deadline is free and the quoted minimum must be > 0. A routed run
  needs this too: the `data` inside `route(...)` must be the program (with the router event as above).
- **Pabal agent buys** (`pabal.agent.buy-*`): every agent is bought through the same
  `CurveMarketV5.buy`, so the router's `TokenCallRouted` (market, `buy`, PUSD) cannot tell agents
  apart. Routed, the `routeToken` calldata is checked too: PUSD in, exactly the block's sweep (the
  agent's token), the market as target, and inside it `buy(<the card's agent id>, amount > 0,
  minimum > 0)`. Direct, the same `buy` is re-derived as for any direct block. A run on another
  agent, a sweep of another token or a sell is refused.
- direct claims (`pabal.pusd.claim`, `pabalrace.horse.enter` with the card's coat, `spur`) are
  re-derived like every direct block; they move no value (free steps).
- a transaction sent by the relayer (sponsored) is credited to the signer recorded for it.

Without `stage`, any matching stage counts. Repeats return `alreadyClaimed: true`; the same
transaction against another card is `409`. Errors: `409` no sealed receipt yet (retry), `400`
reverted / mismatch / bad input, `404` unknown card, `429` rate limited, `502` RPC failure. The
response may list `capped` reasons when a daily limit reduced the credit. The card page and the
extension claim automatically after a confirmed tx and retry on 409.

**Daily limits** (rolling 24 h, `JEBI_POINTS_*`, see operations.md), counted in credited stages:
executor ≤ 20 overall, ≤ 2 on one card, ≤ 5 on free steps (steps that move no value: mints,
faucets, sponsored steps); creator ≤ 20 per card and ≤ 50 over all their cards. The creator earns
only for runs that earned their executor something. The free-step cap counts steps one by one: in a
batch that mixes a paid step with free ones, the paid steps are credited and each free step still
needs a free slot (`PointClaim.freePoints` records what free steps earned), so one dust payment
cannot lift the cap for the rest of the batch.

### Batched runs (one confirmation for a chain call)

A wallet with smart-account batching (EIP-5792 `wallet_sendCalls` over EIP-7702) runs several
same-chain stages in one transaction that the user sends **to their own address**. `receipt.to`
is then the user, so the claim carries the stages and is checked by logs:

`POST /api/points/claim` `{ shortId, txHash, stages: number[] }` (`stage` may be sent as well and
is only used for the fallback below). Requirements: `status: success`, `to == from`, mined after
the card was created, every claimed stage on one chain, and for each stage its own evidence log
(one log evidences one stage):

- routed stage: the JebiRouter event as above (card id, target, selector, sender, spent);
- direct stage: the exact event the block must emit for the executor — emitter, topic0 and indexed
  arguments: `jebi.nft.mint` → `Transfer(0, executor, id)` from JebiNFT; `giwa.weth.wrap` →
  `Deposit(executor, wad > 0)` from WETH; `jebi.eas.stamp` → `Attested(executor, executor, uid,
  STAMP_SCHEMA_UID)` from EAS; `jebi.names.claim` → `NameClaimed(executor, name)` from JebiNames;
- `pabal.pusd.claim` → `FaucetClaimed(executor, amount > 0)` from PUSD; `pabalrace.horse.enter` →
  `Entered(executor, name, coat)` from PabalRace with the card's coat; `pabalrace.horse.spur` →
  `Spur(executor, round)` from PabalRace;
- `giwater.swap.eth-buy`, routed or direct (the batch calldata is the wallet's, so the program
  cannot be compared): the receipt must show its effect for the executor, two logs: the
  CLPoolManager's `Swap(poolId, sender = UniversalRouter, …)` for the card's pool, and the card's
  token `Transfer(Vault, executor, value > 0)`. Routed, the router event is needed as well.
- `pabal.agent.buy-*`, routed or direct: the market's `Trade(<the card's agent id>, trader, isBuy =
  true, tokens > 0)` with trader = the router (routed) or the executor (direct), and the agent
  token's `Transfer` to the executor (from the router's sweep, or from the market) of at most what
  that Trade bought. Routed, the router event is needed as well. `Trade` is the same for `buy`,
  `buyWithMessage` and `buyETH`, so a direct batch cannot tell which one ran; each is a real buy of
  the card's agent by the runner (`buyETH` reverts on this market anyway: PUSD has no `deposit`), and
  through the router only `buy` is allowed.

Any other direct stage — and a plain, non-routed ETH send — cannot be evidenced that strictly and is
not credited in a batch (run it on its own to earn points). Response:

```json
{ "txHash": "0x…", "alreadyClaimed": false, "batch": true, "executor": "0x…", "chainId": 91342,
  "stages": [{ "stage": 0, "credited": true }, { "stage": 1, "credited": false, "reason": "…" }],
  "credited": [{ "account": "0x…", "reason": "execute", "points": 10 }], "capped": [] }
```

Points are the per-stage values times the number of evidenced stages. If no claimed stage is
evidenced the claim fails with `400`. If the transaction is an ordinary call (`to != from`), the
single-stage check above runs with `stage` (or the first of `stages`). Logic:
`verifyBatchExecution` in `apps/web/src/lib/points.ts`.

`GET /api/points?account=0x…&limit=` → `{ account, total, eventCount, events[] }`;
`GET /api/points/leaderboard?limit=` → `{ leaderboard: [{ rank, account, points }] }`.
`GET /api/points/runs?account=0x…&since=ISO&after=&limit=` → `{ account, now, next, items: [{ id, shortId, title, moi, bonus, createdAt }] }`:
verified runs of the account's cards by other wallets, ascending, 30 days at most, `limit` 1–50 per page (default 50)
(`apps/web/src/lib/creator-runs.ts`). Poll with `since` = the previous newest `createdAt` minus a
margin and dedupe by `id`, because claims can commit out of `createdAt` order.

Remaining limits (accepted): a creator can still earn bounded creator points by running their own
card from fresh wallets that spend real value (at most 20 runs per card per day), and a routed
zero-value stage (the mint) earns free-step points only within the free-step cap.
