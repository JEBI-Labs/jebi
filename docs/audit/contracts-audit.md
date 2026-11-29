# JEBI contracts — adversarial audit report

## Status after fixes (checked 2026-11-29 against the working tree and GIWA Sepolia)

The report below is unchanged and describes commit `21d0149`. Every contract it reviewed was
replaced on 2026-11-29 by a new set (`contracts/deployments/giwa-sepolia.json`): one `JebiRouter`
(+ `JebiFeeVault`) `0x7E05…6f65`, `JebiRegistry` `0x4668…7f12`, `JebiNames` `0x7775…e6cc`,
`JebiNFT` `0xf91D…9692`, `VerifyingPaymaster` `0x3bbd…144a`. The audited V1/V2 routers, V1 registry,
demo JebiNames, V1 JebiNFT and V1 paymaster are **legacy** (listed with their addresses in
[contracts.md](../contracts.md#legacy)). The PoCs now live as regression tests in
`contracts/test/regression/` (they must fail to exploit); `contracts/test/audit/` no longer exists.

| ID | Status | Evidence in the current code |
| --- | --- | --- |
| OPS-01 | **Fixed** | `owner()` of router, registry, names and paymaster reads the dedicated admin `0x3dac…a00d` on chain; treasury = admin; `Ownable2Step` on router and registry; `renounceOwnership` disabled. |
| V2-01 | **Fixed** | Per-target selector allowlist `allowedCall[target][selector]`; transfer/approve/redeem/withdraw-class selectors can never be allowed (`ForbiddenSelector`). |
| V2-02 | **Fixed** | Per-target watched token (`setWatchToken`, tETH on the SAE launchpad); a call leaving it below the snapshot reverts. |
| V2-03 | **Fixed** | `maxFeeBps` on every entry point (`FeeAboveMax`). |
| V2-04 | **Fixed** | On chain: events carry selector, token, spent and fee; zero `pay` refused. Server side: `apps/web/src/lib/points.ts` binds routed claims to card id, stage target and selector and does not weight by amount. |
| V2-05 | **Fixed** | Fee charged on what the target actually spent (ETH and tokens), unearned fee refunded. |
| V2-06 | **Fixed** | `JebiFeeVault.credit` measures what arrived and saturates. |
| V2-07 | **Fixed** | Token fee rounds up (`quoteToken`); ETH keeps the exact `quote`. |
| V2-08 | **Fixed** | `rescueERC20`, `rescueERC721`, `rescueETH` (surplus only). |
| V2-10 | **Accepted** | `forceApprove(target, 0)` is still used; tokens that refuse a zero approval make the route revert (fails safe) and are not routed. |
| REG-01 | **Fixed** | Proposals live under `keccak256(abi.encode(slug, registrant))`; owner `remove`. |
| REG-02 | **Fixed** | `MAX_OPEN_PROPOSALS = 5` per registrant; paginated `blocksPage`; the server reads only curated Verified/Revoked records, 100 per page. |
| REG-03 | **Fixed** | `verify` re-checks `controls()` for a proposal. |
| REG-04 | **Fixed** | A proposal must name a non-zero selector. |
| REG-05 | **Mitigated** | `controls()` is only as honest as the target; proposals are reviewed by hand and never feed a trust mark. |
| NAMES-01 | **Fixed** | `JebiNames.claim` checks `DojangScroll.isVerified(msg.sender, id)` for the accepted attester ids (Upbit and GIWA testnet) on chain; no EAS attestation path. |
| PM-01 | **Fixed (server policy)** | `apps/web/src/lib/userop.ts` caps: preVerificationGas 45k–100k, verification 150k, call 200k, postOp 0, fee window bound to basefee, worst-case cost per op bounded. |
| PM-02 | **Fixed (server policy)** | Caps reserved atomically before signing (`lib/reservation.ts`). |
| PM-03 | **Fixed (server policy)** | Sender code must be `0xef0100 ‖ Simple7702Account` (`0xe6Ca…555B`), read on the canonical RPC, fail closed. |
| Production readiness | **Mostly fixed** | Optimizer on (200 runs), solc pinned `0.8.28`, OpenZeppelin pinned `5.6.1`; test mocks and the vendored EntryPoint moved to `contracts/test-contracts/`; a deployments manifest exists; the router has a pause; demo scripts moved to `contracts/scripts/dev/`. Still open: the vendored `VerifyingPaymaster.sol` is GPL-3.0 while the JEBI contracts are MIT (`package.json` now says "SEE LICENSE IN README.md"), and there is no external audit, timelock or multisig. |

Live configuration read on 2026-11-29: router `feeBps = 100`, `creatorShareBps = 7000`, not paused;
registry `verifiedCount = 16`; paymaster EntryPoint deposit band `low` (`/api/health`).

---

| | |
|---|---|
| **Date** | 2026-11-29 |
| **Commit reviewed** | `21d0149` (branch `claude/jebi-html-docs-mplv7b`) |
| **Scope** | `contracts/contracts/JebiRouterV2.sol` (JebiRouterV2 + JebiFeeVault), `JebiRouter.sol` (V1), `JebiRegistry.sol`, the vendored ERC-4337 VerifyingPaymaster under `contracts/contracts/vendor/account-abstraction/` against EntryPoint v0.8, and a quick pass over `JebiNFT.sol` / `JebiNames.sol`. Deployed instances on GIWA Sepolia (chain 91342) were read and simulated with `eth_call` only. The off-chain signing policy and points verification were read where they decide how the contracts are used. |
| **PoC tests** | Every `AUDIT …` test in `contracts/test/audit/` **passes while the issue exists** (it asserts the loss). A fix should turn it red. The block "checked and sound" asserts safe behaviour. |

Review-only. No source file modified, nothing committed, no transaction sent. Added only `contracts/test/audit/` (untracked) and this file. Full suite still green: 118 passing (existing tests plus 23 audit tests).

Run: `cd contracts && npx hardhat test test/audit/*.ts`

PoC files:
- `contracts/test/audit/JebiRouterV2.audit.ts`
- `contracts/test/audit/JebiRegistry.audit.ts`
- `contracts/test/audit/JebiPaymaster.audit.ts`
- `contracts/test/audit/JebiNames.audit.ts`
- `contracts/test/audit/mocks/AuditMocks.sol` and `AuditMocks.json` (an OZ ERC-4626 vault and a slashable token; compiled out of band with the cached solc 0.8.28/cancun because Hardhat sources are off-limits)

## Threat model

- **V2 router at rest:** holds ETH fees only (`claimable`), no tokens, no allowances out. Live: 0 ETH.
- **Fee vault:** holds token fees. Live: 1e14 tETH and 1e12 WETH, `accounted` equals balance.
- **In flight:** one user's `amountIn` sits on the router for the duration of one target call, with an exact approval to the target.
- **V2 whitelist (live, read by eth_call):** SAE launchpad, Giwater earnUSD (ERC-4626), Ammora DXGT curve (EIP-1167 clone, not upgradable), JebiNFT. None of the four has an EIP-1967 implementation/admin/beacon slot set. SAE launchpad and tETH have an `owner()` (0x8aED…1554).
- **V1:** 1e12 wei of fees; whitelist is JebiNFT only.
- **Owner of V1, V2, Registry and Paymaster, and treasury of both routers:** `0x0a1301df…5A75`, whose private key is published in `docs/wallets.md`.
- **Paymaster:** 0.0019996 ETH deposit; signer `0x7b4e…4de1` (key not in the repo).

## Findings — confirmed

| ID | Severity (why) | Where | Scenario → outcome | PoC | Minimal fix |
|---|---|---|---|---|---|
| OPS-01 | **High** on testnet, Critical if carried forward (every trust gate is open to anyone; funds at stake are small) | Owner of V1, V2, Registry, Paymaster | Anyone holding the published key can: `withdrawTo` the paymaster deposit; withdraw treasury fees; `setTreasury`/`setFee(500,0)`; whitelist any target; register fake Verified blocks or revoke real ones; `transferOwnership` (one-step on routers and registry) and lock JEBI out for good. | `V2-09…`; live eth_call from the owner address succeeded for `PM.withdrawTo`, `V2.setTarget(mockUSDC,true)` and `transferOwnership` on V1/V2/Registry | Transfer all four ownerships and both treasuries to a fresh key or multisig now. Use Ownable2Step plus a timelock on `setFee`/`setTarget` for mainnet. |
| V2-01 | **Medium** (direct theft, but needs a share allowance to the router that no current flow creates) | `route`/`routeToken` + `_checkSelector`, with any whitelisted ERC-4626 | Victim has an allowance of vault shares to the router. Attacker calls `route(vault, redeem(shares, attacker, victim), 0, 0)`. The vault sees the router as `msg.sender` and spends the victim's allowance; the attacker receives the underlying. The selector guard is a denylist and does not cover `redeem`/`withdraw(…, owner)`, `burnFrom`, `permit`, `multicall`, DAI `pull`/`move`. | `V2-01…`; live: the same call with 0 shares through the deployed V2 succeeds, and with 1 share it reaches the vault's own `ERC4626ExceededMaxRedeem` check, so the path is open | Replace the target whitelist with a per-target selector allowlist (`allowedCall[target][selector]`). Do not whitelist contracts that are themselves tokens without it. |
| V2-03 | **Medium** (centralisation; user pays up to 5x the quoted fee or the recipient is shorted) | `routeToken`, `routeTokenPermit2`, `route`, `pay`, `setFee` | No `maxFee`/`minForwarded` in the call. Owner front-runs with `setFee(500,0)`. A user with a standing allowance pays 5% instead of 1% and the creator gets 0. With ETH, `msg.value` is fixed, so the recipient silently gets less than `amount`. | `V2-03…`, `V2-03b…` | Add a `maxFeeBps` (or `minForwarded`) argument; timelock `setFee`. |
| V2-04 | **Medium** for the points system (integrity only, no funds) | `route`, `routeToken` events | `route(target, noop, creator=self, cardId=victim)` with zero value emits `CallRouted` for any card at gas cost. `routeToken` with a self-minted token emits `TokenCallRouted` with `forwarded = 1e30`. `apps/web/src/lib/points.ts` credits on target + cardId only and dedups per txHash, so every new tx earns +10 (and +5 to the card creator). | `V2-04…` | Server side: require fee > 0 or a minimum value, match the inner selector/args to the stage, limit per account per card, never weight by `forwarded`. On chain: optionally a tokenIn allowlist. |
| PM-01 | **Medium** (drains the gas deposit; bounded by daily caps; deposit is 0.002 ETH) | Signing policy `apps/web/src/lib/userop.ts` `USEROP_CAPS` vs VerifyingPaymaster | Caps are preVerificationGas ≤ 500k and maxFeePerGas ≤ 0.1 gwei; the network price is about 0.001 gwei. A sponsored sender bundles its own op (`handleOps` is permissionless) and is paid the flat preVerificationGas plus the 10% unused-gas penalty. One free NFT mint moves more than 6e13 wei (3% of the deposit) at under 1% real cost. | `PM-01…` | Cap preVerificationGas at about 100k and maxFeePerGas at a small multiple of basefee; cap maxPriorityFeePerGas; bound the cost per op. |
| REG-01 | **Medium** (permanent griefing of curation; no funds) | `JebiRegistry.propose` / `_create` | Anyone deploys a contract with `owner() == self` and proposes any slug. `register` for that slug, and any `registerMany` batch containing it, then reverts `AlreadyExists`. The owner can only `reject`; target and selector are immutable and status cannot return to None, so the slug stays bound to the attacker's target forever. | `REG-01…` | Namespace proposals (id = keccak(slug, registrant) or a `proposed/` prefix), or let owner `register` overwrite non-Verified entries; add an owner `remove`. |
| NAMES-01 | **Medium** (the "verified only" gate is bypassable; demo contract) | `JebiNames.claim` | `claim` checks schema, recipient and revocation, but not `att.attester` or `expirationTime`. The live schema `0xbca9…3579` has resolver `0x0` (read on chain), so anyone can attest to themselves on EAS and claim any name. `docs/contracts.md` says only the deployer key can verify wallets; that is false on chain. | `NAMES-01…` | Require `att.attester == trustedAttester` and unexpired, or register the schema with a resolver. |
| V2-02 | **Low** (stray tokens only) | `routeToken` with a pull-without-allowance target (SAE/tETH class) | Tokens stranded on the router are meant for `rescue`. Attacker names a junk `tokenIn` so the stranded token is not watched, has the launchpad pull the stranded tETH from the router, and sweeps the bought tokens to himself. | `V2-02…` | Snapshot and check the payment token of pull-style targets (per-target "also watch" list); or accept and document it. |
| V2-05 | **Low** (user overpays; live with Ammora's fixed `allowPartialFill = true`) | `_execute` fee base | The fee is 1% of the declared `amountIn`, not of what the target spent. A 10% partial fill pays 10% on the amount used; the leftover is refunded, the fee is not. The same holds for ETH refunds in `route`. | `V2-05…` | Charge on `forwarded − leftover` (take the fee after the call), or refund pro rata. |
| V2-06 | **Low** (needs a shrinking-balance token) | `JebiFeeVault.credit` / `release` | If the vault's balance falls below `accounted`, `credit` underflows and `routeToken` in that token reverts while the shortfall exceeds the fee. After that, the shortfall is silently taken from the next creator's and treasury's credit, and the last withdrawer cannot withdraw. | `V2-06…` | Use `received = bal > accounted ? bal − accounted : 0`; document that rebasing tokens are unsupported. |
| REG-02 | **Low** (spam; off-chain DoS) | `propose`, `_ids` | One throwaway contract can add unlimited Proposed entries with 64-byte slugs and 256-byte URIs. `readAllRegistryBlocks` in `packages/core/src/onchain.ts` fetches all of them in parallel with no pagination, and the registry page lists attacker-chosen slugs and URIs. | `REG-02…` | Bond or per-registrant cap; paginate the reader; keep Proposed out of default listings. |
| V2-07 | Info | fee rounding | `amountIn < 100` units pays no fee. Negligible except for tokens with 2 or fewer decimals. | `V2-07…` | Round the fee up, or set a minimum. |
| V2-08 | Info | `rescue` | An ERC-721 sent to the router with plain `transferFrom` is locked for good: `rescue` is ERC-20 only and the selector guard blocks the rest. Surplus ETH sent during a `withdraw` is likewise unrecoverable. | `V2-08…` | Add `rescueERC721` and a rescue for ETH above the sum of `claimable`. |
| REG-03 | Info | `propose` / `verify` | Control of the target is checked once, at propose time. The record keeps naming a registrant who no longer controls the target, and `verify` does not re-check. | `REG-03…` | Re-check in `verify`, or document it. |
| REG-04 | Info | selector `0x00000000` | Accepted for a contract target; once verified, `isVerifiedCall(target, 0x00000000)` is true, colliding with the "plain ETH send" meaning. | `REG-04…` | Reject a zero selector when the target is non-zero in `propose`. |

## Findings — suspected, not reproduced (code reading only)

| ID | Severity | Where | Concern |
|---|---|---|---|
| PM-02 | Medium | `checkUserOp` then `record` in `apps/web/src/lib/erc7677.ts` | The daily counters are read before signing and written after. Parallel `pm_getPaymasterData` requests with different nonce keys can all pass the per-wallet cap of 3. Combined with PM-01, about 10 max-cap ops empty the deposit. |
| PM-03 | Low–Medium | `checkUserOpShape` | The sender is not required to be an EOA delegated to Simple7702Account. Any deployed account whose `execute` selector matches can burn the full capped gas, about 2.15e14 wei per op against PM-01's 6e13. |
| V2-10 | Low | `forceApprove(target, 0)` | Tokens that reject a zero approval (BNB style) make every `routeToken` revert. It fails safe. |
| REG-05 | Info | `controls()` | I found no way to pass `controls` for a third party's contract unless that contract itself reports the caller. Two cases a reviewer still has to check by hand: a contract deployed at the same address as a known one on another chain but with a different owner, and a contract whose fallback returns 1. A Verified target that is a proxy can change code with no registry event. |

## Deployed contracts — configuration or redeploy

| Finding | By configuration? | Safe interim setting |
|---|---|---|
| OPS-01 | Yes, and urgent | `transferOwnership` on V1, V2 and Registry (one step, so verify the address); `transferOwnership` + `acceptOwnership` on the paymaster; `setTreasury` on both routers; withdraw the current treasury balances first. If someone else moves first, redeploy is the only remedy. |
| V2-01 | Partly | Never ship a card that asks users to approve vault shares, or any max approval, to the router. Keep approvals exact, as `routeTokenTx` already does. The conservative option is `setTarget(earnUSD, false)` and sending the deposit card direct. The real fix needs a redeploy. |
| V2-02 | No (redeploy, or accept) | Always pass a sweep for outputs paid to `msg.sender`; rescue stray tokens promptly. |
| V2-03 | No (redeploy for `maxFee`) | Owner behind a multisig or timelock; keep exact approvals. |
| V2-04 | Server only | Tighten `verifyExecution` and `verifyBatchExecution` as described. |
| V2-05 | Partly | Set `allowPartialFill: false` in the Ammora seed block. The contract change needs a redeploy. |
| V2-06, V2-07, V2-08 | No | Do not route rebasing or low-decimal tokens. |
| REG-01, REG-02 | No (redeploy) | Register every slug you intend to use now, ahead of squatters. The server already composes only from the seed; keep it that way and paginate the reader. |
| PM-01, PM-02, PM-03 | Yes, in server policy | Lower the caps, reserve the counter row before signing, require the sender's code to be the 7702 designator for `0xe6Cae8…555B`, keep the deposit small. `verifyingSigner` is immutable, so rotating the signer key means redeploying. |
| NAMES-01 | No (immutable) | Treat `.jebi` names as ungated, or redeploy with an attester check or a resolver schema. |

## Checked and found sound

- **Other users' allowances:** a standing ERC-20 allowance to the router cannot be spent by another caller; the pull is always from `msg.sender`, and targets are called as the router, which holds no allowance from victims (ERC-4626 class excepted, V2-01). Test included.
- **Permit2:** the target cannot be Permit2; `permitTransferFrom` uses `owner = msg.sender` and `spender = router`, so a signature cannot be replayed or redirected by a relayer or front-runner. The missing witness is acceptable because only the signer can submit. The router has no AllowanceTransfer rights.
- **Sweep abuse:** naming tokenIn, a token the vault holds, duplicates, or stranded tokens returns only the caller's own delta. Test included. Target as tokenIn or sweep token, and the router, vault or Permit2 as target, are all rejected.
- **Accrued fees:** token fees are out of reach of targets (they sit in the vault, which obeys only the router); ETH fees cannot be pulled.
- **Reentrancy:** one `nonReentrant` lock covers every entry point including `rescue`. Malicious token, target, ETH recipient and creator are already tested; the vault is only reachable through the router. I found no read-only reentrancy that matters.
- **ETH accounting:** `quote(a).total` forwards exactly `a` (proved algebraically and tested across fee levels and awkward amounts); mixed ETH + token base accounting is correct; the router balance equals the sum of `claimable`.
- **Token quirks:** fee-on-transfer (measured on both hops), USDT-style no-return and approve race (`forceApprove` then reset to 0), zero-transfer reverts (guarded by `> 0`), and blacklists (pull payment isolates the blocked account) behave correctly.
- **Malicious or upgraded whitelisted target:** the blast radius is the in-flight amount of users who call it, plus stray tokens (V2-02). It cannot reach fees or other users.
- **V1:** same ETH logic; no token surface; whitelist is JebiNFT only.
- **Registry:** the `_verifiedCalls` counter cannot underflow; every status or spec change emits an event, so a Verified entry cannot be changed silently; target, selector and chainId are immutable; `propose` is bound to `block.chainid`; `controls` cannot be made to revert the caller (slither's return-bomb warning is bounded by the 50k gas limit and only hurts the proposer).
- **Paymaster provenance:** `VerifyingPaymaster.sol` differs from npm 0.7.0 by exactly the documented line (`getSender()` → `userOp.sender`). All vendored `core/`, `interfaces/`, `utils/` and `accounts/Simple7702Account.sol` are byte-identical to npm 0.8.0.
- **v0.7 sample on EntryPoint v0.8:**
  - Offsets 20/36/52 are unchanged.
  - `_packValidationData` has the same layout.
  - The paymaster hash is its own domain (chainid + paymaster address + nonce; the EntryPoint is bound by `_requireFromEntryPoint`), so the v0.8 EIP-712 userOpHash change does not matter.
  - The context is empty, so `postOp` is never called.
  - The v0.8 `BasePaymaster` adds Ownable2Step and the ERC-165 EntryPoint check.
  - One caveat: for 7702 ops the hash covers the raw `0x7702…` initCode, not the delegate, which is harmless because gas is bounded by the signed limits.
- **Slither 0.11.6** (pip, per-file with the cached solc): no high or medium results. Only divide-before-multiply on the fee split (intended), strict equality on `received == 0` (benign), calls in the sweep loop (capped at 8), benign reentrancy ordering, the return-bomb note, and a missing zero check on `verifyingSigner` (upstream).

## Production readiness

- **Compiler:** optimizer is off (deployed bytecode is unoptimised); pragmas float (`^0.8.28`); OpenZeppelin is `^5.6.1`. Pin all three and record the settings used for verification. `allowUnlimitedContractSize` exists only because the vendored EntryPoint is compiled as a source.
- **Sources that should not ship:** `contracts/contracts/test/*` mocks and `vendor/account-abstraction/core/EntryPoint.sol` + `accounts/Simple7702Account.sol` are test-only. Move them out of the production source set.
- **Licence:** `VerifyingPaymaster.sol` is GPL-3.0 (upstream 0.7.0) while the rest is MIT and `package.json` says ISC. Decide deliberately. `package.json` also has an empty description and a `main: index.js` that does not exist.
- **Stale NatSpec in V2:**
  - `route` and `_checkSelector` say "the router now holds token fees"; the vault does.
  - The `routeToken` doc says the target "must not be … a sweep token", which is enforced the other way round.
  - `TokenCallRouted.forwarded` is the approved amount, not the amount spent.
  - `docs/contracts.md` should not present `rescue` as the reliable path for stray tokens (V2-02), and its attester claim is wrong (NAMES-01).
- **Dead code:** in `JebiRegistry._transition`, the `fromProposedOrRevokedOnly && status == Verified` branch is unreachable because `b.status == to` already reverts. `SIGNATURE_OFFSET` is used only in `parsePaymasterAndData` (upstream).
- **Missing guards:**
  - A creator equal to the router or vault address accrues an unclaimable balance.
  - `rescue` has no ETH or NFT variant.
  - There is no pause.
  - `renounceOwnership` is left enabled on routers and registry.
  - Registry slugs are not canonicalised (case and homoglyph look-alikes).
- **Scripts:**
  - `deploy-router-v2.ts` hardcodes `DEFAULT_TARGETS`, and both router deploy scripts default owner and treasury to the deployer, which is how the demo key became owner of everything.
  - `smoke-router*.ts`, `sponsored-userop.ts` and `attest-demo.ts` are demo scripts with hardcoded addresses.
  - There is no deployments manifest; addresses live only in docs and seed.
  - `register-schemas.ts` registers the schema with no resolver (root cause of NAMES-01).
- **Self-declared demo contracts:** JebiNFT (open, uncapped mint) and JebiNames carry "DO NOT reuse in production"; exclude them from any handover as product contracts.
- **Docs:** `docs/wallets.md` publishes the owner key of four live contracts.

## Overall judgement

| Contract | Keep running on the public testnet demo as is? | Before mainnet |
|---|---|---|
| JebiRouterV2 + JebiFeeVault | Yes, after moving ownership and treasury off the published key. The core fund flow is sound; I found no way to steal in-flight funds or accrued fees. Keep approvals exact and add no share-approval cards. | Redeploy with a per-target selector allowlist (V2-01), `maxFeeBps` (V2-03), fee on the amount spent (V2-05), saturating vault credit (V2-06), Ownable2Step + timelock or multisig, a pause, the optimizer and pinned versions; then an external audit (the docs themselves say "Unaudited"). |
| JebiRouter V1 | Yes, same ownership caveat. | Retire in favour of the fixed V2; no reason to carry it. |
| JebiRegistry | Yes, as an informational record only. It must not gate anything automatically while REG-01 and REG-02 stand; pre-register intended slugs. | Redeploy with namespaced or bonded proposals, owner replace/remove, and pagination. |
| VerifyingPaymaster | Yes: the contract is sound against EntryPoint v0.8. Move ownership off the published key and tighten the signing caps, or expect the 0.002 ETH deposit to be bled. | Atomic rate limiting, a sender code check, per-op cost bounds, and a signer in a KMS with a rotation plan (the signer is immutable). |
| JebiNFT / JebiNames | Yes, as labelled demos; names are effectively ungated. | Do not ship. |
