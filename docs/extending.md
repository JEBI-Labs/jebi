# Extending JEBI

Recipes for the changes most likely to come next. Cards have one creatable type, `chain` (1–5
registry blocks), so **new behaviour arrives as new blocks**, not new templates. The legacy
templates (`transfer`, `mint`, `stamp`, `name`, `flow`) are read-only and should not be extended.

Neither renderer needs to change for a new block: the site and the extension draw whatever the
`GET` response declares and send whatever the `POST` response returns ([protocol.md](./protocol.md)).

---

## Adding a block

The full block format, argument sources and units are in [registry.md](./registry.md#the-block-format).
The short version:

1. **Define it.** Append an object to `SEED_BLOCKS` in
   [`packages/core/src/blocks.seed.ts`](../packages/core/src/blocks.seed.ts): a new permanent `id`
   (stored cards reference it, so never rename one), the project, `chainId`, `target` (fixed, or a
   `creator` param, ideally with `options` so the creator picks from a closed list), exactly one ABI
   signature, an `args` spec per input (`fixed`, `creator`, `user`, `account`, `creatorAddress`,
   `deadline`, `quoted`, `tuple`, `array`, and for router programs `encoded` and `choice`; a
   string param may set `maxBytes` when the contract bounds `bytes(s).length`),
   optional `value` and `approvals`, `label` and `message`.
2. **Validate.** `pnpm --filter @jebi/core test`: `validateBlockDef` runs over the whole seed, so a
   mismatch between `args` and the ABI, a bad unit or a duplicate id fails here and in the build.
3. **Prove it on chain.** Build its approvals and transaction with `buildBlockApprovals` /
   `buildBlockTx` for a test wallet and simulate them, prerequisites first, with `eth_simulateV1`.
4. **Verify it.** Set `project.verified: true` only for a project JEBI has vetted.
5. **Register it on chain.** With the admin key, `pnpm --filter @jebi/contracts configure` registers
   seed blocks that have no curated record in `JebiRegistry` and updates spec hashes that changed
   (`setSpec`); `pnpm --filter @jebi/contracts check-registry` compares seed and chain. Until the
   block is Verified with a matching spec hash, cards using it show *This block is not in the JEBI
   registry* wherever `JEBI_REGISTRY` is set.
6. **Deploy the web app.** The server resolves blocks from the seed it was built with.

Editing an existing block changes its spec hash: run `configure` (or have the owner call
`setSpec`) in the same release, or the block shows as "definition differs" and counts as
unverified.

### Turning a "List your contract" proposal into a block

Proposals made on `/registry` are a review queue: they are never composable. To accept one, write
the block by hand in the seed (decide every argument's source, routing and approvals), deploy, and
register it under its curated id with `configure`. `verify` on the proposal itself only marks the
proposal; cards still read the seed.

## Making a block earn commission

Both halves are needed; with only one, the transaction reverts `CallNotAllowed` or runs direct with
no commission.

- **ETH call** (the function must not read `msg.sender`): `routable: true` in the seed. The call
  must spend exactly what the router forwards (it gets the typed amount less the commission): a
  swap program should pay with the contract's balance (e.g. Infinity `SETTLE(native,
  CONTRACT_BALANCE)`), not a fixed amount, and its quote must use the forwarded amount (the `user`
  amount param already is, after `applyFeeInclusive`). See `giwater.swap.eth-buy`.
- **ERC-20 spend**: a `tokenRoute` (`tokenIn`, `symbol`, `amountParam` or `amount`, optional `sweep`
  for outputs paid to `msg.sender`, `onlyTargets` for a creator-picked target, and
  `pullsWithoutAllowance` when the target pulls its payment token with no allowance). The block's
  `approvals` may only be of `tokenIn`; the server swaps them for one approval of the router.
- **On chain**: `configure` with the admin key sets the watched token (`setWatchToken`) where
  needed and then allows exactly the block's (target, selector) on `JebiRouter` (`setCalls`), in
  that order (`routerConfigPlan`), so a pair is never callable while its watched token is unset. Never allow a
  selector that can spend a third party's allowance on a token-like target.
- Prove it through the deployed router (approve router, then `routeToken`) with `eth_simulateV1`.

Details and the reasoning per seed block: [registry.md](./registry.md#token-commission-routing-routetoken).

## Making a block sponsorable

`sponsorable: true` lets the JEBI relayer pay the gas. `validateBlockDef` only allows it for a block
with a fixed target, an explicit `account` argument as the beneficiary, and no value, approvals,
`tokenRoute` or builtin, so the relayer being `msg.sender` is harmless. Today only `jebi.nft.mint`
qualifies. Check the gas: relayed calls use the fixed `JEBI_SPONSOR_GAS_LIMIT` (default 150k), and
the ERC-4337 policy in `apps/web/src/lib/userop.ts` has its own fixed caps. See
[registry.md](./registry.md#sponsored-gas).

## Earning points for a block in a one-confirmation batch

Routed blocks are evidenced in a batch by the router's event. A direct block is credited in a batch
only if `apps/web/src/lib/points.ts` knows the exact event it must emit for the executor (today
`jebi.nft.mint`, `giwa.weth.wrap`, `jebi.eas.stamp`, `jebi.names.claim`, `pabal.pusd.claim`,
`pabalrace.horse.enter`, `pabalrace.horse.spur`). Add an entry there, with tests, if a new direct
block should earn points when batched.

Several blocks on one shared (target, selector) that differ only in a fixed argument (the Pabal
agent buys: one `CurveMarketV5.buy` for every agent id) cannot be told apart by the router's event.
Fix every such argument in one block (agent id, quote args and sweep together, never separate
creator params that could disagree), and list the block in `routedCalldataChecked` and the batch
evidence in `apps/web/src/lib/points.ts` (see `curveBuyOf` / `matchCurveBuyLogs`). The same holds for
a token-routed block whose output token is a creator param on a shared target (`sae.launchpad.buy`:
one launchpad `buy(token, …)` for every token, and `TokenCallRouted` names no token): a token route
that sweeps a creator param is calldata-checked automatically, but its batch evidence (the market's
trade event for that token and the swept transfer to the executor) must be added to `curveBuyOf`.

A block whose target is a generic entry point (a router `execute`, a `multicall`-like function) must
be a **program block**: write its program with `encoded` args, so points compare the whole decoded
calldata (direct and routed), and add its receipt evidence to `programLogs` in
`apps/web/src/lib/points.ts` for batches (`giwater.swap.eth-buy` checks the pool's `Swap` and the
token `Transfer` to the executor). Without an entry there a program block earns nothing in a batch.

## Adding a card picture preset

1. Make the art in the same light as the house set (`design/README.md`), export it at 736×547
   progressive JPEG to `apps/web/public/img/cards/{name}.jpg`.
2. Add `{name}` to `PRESETS` in `packages/ui/src/picture.ts` and an embedded thumbnail to `THUMBS` in
   `packages/ui/src/thumbs.ts` (the extension cannot load remote images on x.com).
3. Add its label to `PRESET_NAMES` in `apps/web/src/app/compose/PicturePicker.tsx`.
4. `pnpm --filter @jebi/ui test`.

Preset names must match `[a-z0-9-]{1,40}` with a `.jpg`/`.jpeg`/`.png`/`.webp` extension, or
`normaliseIcon` refuses the URL. See [images.md](./images.md).

## Adding another renderer surface

A renderer needs **no server changes**: everything is in the `GET`/`POST` contract, CORS is `*` and
there is no authentication. Follow the
[renderer checklist](./protocol.md#building-a-compatible-renderer-checklist).

**Reuse `@jebi/ui`** if the surface is React. `BakCard` is self-contained (inline CSS with an
`all: initial` reset) and takes `{ meta, state, onExecute, onRetry, onNext? }` plus optional props
for trust, commission, batching, pictures, balances and points (see `BakCardProps` in
`packages/ui/src/BakCard.tsx`). Its amount logic (`amount.ts`) and picture rules (`picture.ts`) are
exported too.

**Reuse `@jebi/core`** for `giwaSepolia`, `CHAIN_ID`, explorer URLs, `checkDojang`,
`sponsoredCallTypedData`, `cardPublishTypedData` and the deployment addresses. None of it depends on
Next, WXT or a DOM.

The two reference runners: `apps/web/src/app/_components/useCardRunner.ts` (wagmi, Flashblocks race,
sponsored path, EIP-5792 batches) and `apps/extension/entrypoints/x.content/runner.tsx` (page-world
wallet bridge, worker RPC, receipt polling). Both send a step's transactions through
`runStepSends` in `packages/core/src/txflow.ts` (skip a covered approval, wait for the allowance on
their own RPC after an approval, pass their own gas estimate +25%); reuse it in a new runner. Keep `apps/web/src/app/_lib/batch.ts` and
`apps/extension/utils/wallets.ts` in step when either changes.

| Surface | Notes |
| --- | --- |
| A Discord or Telegram bot | Unfurl the link, render the card as an embed, hand off to a wallet deeplink for signing. |
| A Farcaster frame | The `GET`/`POST` shape maps onto frames; the work is the frame signature envelope. |
| A Firefox build of HEUNGBU | `dev:firefox` / `build:firefox` exist; expect MV3 and page-script differences. |
| Another site's embed | An `<iframe>` of `/b/{shortId}`, or a package wrapping `BakCard` + viem. |

## Styling

There are two style layers, on purpose.

- **The site** uses the "Rail" design system: `apps/web/src/app/tokens.css` is a verbatim copy of
  `design/tokens.css` (dark by default, light with `data-theme="light"` or `.jebi-light`), imported by
  `globals.css` with Tailwind v4. Change tokens in `design/tokens.css` and copy them over.
- **The card** (`packages/ui/src/styles.ts`) is a self-contained CSS string, because the same
  component renders inside the extension's Shadow DOM where no site CSS exists. It is always dark
  (its ground is a photograph) and reads optional host overrides: `--jebi-card-font`,
  `--jebi-card-display`, `--jebi-card-mono`, `--jebi-card-seal`, `--jebi-card-seal-contrast`,
  `--jebi-card-seed`, `--jebi-card-success`, `--jebi-card-warning-text`, `--jebi-card-danger`,
  `--jebi-card-amber-text`, `--jebi-card-radius`. The extension sets them in
  `apps/extension/entrypoints/x.content/theme.ts`.

Verify a card change in both renderers (the site and a real or fixture X timeline). The card tests
(`packages/ui/test/BakCard.test.tsx`) select by `data-testid` (`dojang-badge`, `dojang-warning`,
`bak-amount`, `bak-balance`, `bak-commission`, `bak-next`, …); keep those attributes.

---

## Roadmap seeds

Directions the current code leaves room for. The live/roadmap split is in
[tech-roadmap.md](./tech-roadmap.md#current-status).

| Thread | Where it starts |
| --- | --- |
| Composable community blocks | Load Verified proposals from `JebiRegistry` into the registry at runtime instead of a seed edit (`packages/core/src/registry.ts`, `apps/web/src/lib/onchain-registry.ts`). Needs a safe way to decide argument sources and routing. |
| Creator earnings | Built: `/points` shows `claimable` / `claimableToken` with Withdraw buttons and the lifetime share per card (`apps/web/src/app/points/Earnings.tsx`, `GET /api/stats/creators/{account}`). Next: withdrawals history (`Withdrawn` / `TokenWithdrawn` events) and earnings in the extension's Me tab. |
| Permit2 in cards | `routeTokenPermit2` is deployed and tested; the runner would ask for a signature instead of an approve transaction. |
| Extension composer parity | Picture presets and the `review` line on timeline cards are done; left: uploads (same-origin only today) and option pickers for closed-list params. |
| A server-side execution indexer | Credit points without relying on the client's claim, and power `mockOnchainStats` replacement stats. |
| Bridge arrival detection | Watch the L2 deposit instead of the 1–3 minute notice. |
| Commit-reveal names | `JebiNames.claim` is first-come, first-served and front-runnable; a commit/reveal pair becomes a two-stage chain call with no protocol change. |
| `tokenURI` on JebiNFT | Empty today, so the GOURD has no artwork. |
| A script CSP on HTML pages | Pages already carry HSTS, frame denial, `nosniff`, referrer and permissions policies (`next.config.ts`); a full `script-src` would need per-request nonces and must not break injected wallets. |
| Cache the calls `GET` | Every unfurl costs a database read plus Dojang and registry reads (the registry is cached for 60 s). |
