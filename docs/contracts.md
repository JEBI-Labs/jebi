# Contracts

The JEBI contracts on GIWA Sepolia (chain 91342): what each one does, how its money flows, what its
owner can do, and the proof that it works. Build, test and deploy instructions are in
[contracts/README.md](../contracts/README.md). The source of truth for addresses is
[`contracts/deployments/giwa-sepolia.json`](../contracts/deployments/giwa-sepolia.json);
`packages/core` reads it (generated `src/deployments.ts`), so the app and scripts never hard-code them.

> **Unaudited by a third party.** The internal review ([audit/contracts-audit.md](audit/contracts-audit.md))
> is fully addressed below; an external audit is required before mainnet.

## Deployed set (2026-11-29)

All compiled with solc 0.8.28, `evmVersion: cancun`, optimizer on (200 runs), no viaIR,
OpenZeppelin 5.6.1. Ownership of JebiRouter, JebiRegistry, JebiNames, and VerifyingPaymaster
was transferred to `0x33bE20bAb24296974b1632d4DFFA9F8d7435dC30` on 2026-12-01 and to
`0x5e0a8dd83080334553769f4CD6fBD67FD736C1d9` on 2026-12-09 (KST). The router treasury is
`0x3dac4B67d30B75fbb60DE29e1512FD6e953Ca00d`.

| Contract | Address | Deploy tx | Source |
| --- | --- | --- | --- |
| **JebiRouter** | `0x7E05B723abf92141474b7cF6d54c4447828c6f65` | `0xfdd8eb8e3e8e0470c67d3b9e4e144f455e6e53e0fbebf5eb82b1c47798aeaae6` | [verified](https://sepolia-explorer.giwa.io/address/0x7E05B723abf92141474b7cF6d54c4447828c6f65#code) |
| **JebiFeeVault** (created by the router) | `0xd70Dd6CBB043e447c429f8bb31F046dE6A3AEd58` | same | [verified](https://sepolia-explorer.giwa.io/address/0xd70Dd6CBB043e447c429f8bb31F046dE6A3AEd58#code) |
| **JebiRegistry** | `0x4668a1dd990041Bc187ac50cb788B0882c3B7f12` | `0xac585c121f7f1e86238100310d76393a636c7152a2898035c153aa3b5fe566b7` | [verified](https://sepolia-explorer.giwa.io/address/0x4668a1dd990041Bc187ac50cb788B0882c3B7f12#code) |
| **JebiNames** | `0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc` | `0x9d79da5211a4d765259ce43511644b653f75f0e17d06b86f13601d6f030e8494` | [verified](https://sepolia-explorer.giwa.io/address/0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc#code) |
| **JebiNFT** (sample collection) | `0xf91DF55310F03943E5aE8737D0F68Fe137819692` | `0x8e5468e56fff198b9adefca2848e86607f220035ffa3af43ebdb0d6d3eff6166` | [verified](https://sepolia-explorer.giwa.io/address/0xf91DF55310F03943E5aE8737D0F68Fe137819692#code) |
| **JebiPaymaster** (VerifyingPaymaster) | `0x3bbd9429295340fE252F9ceAD9aAFa4763da144a` | `0x3c2b5e69dff1c3b9bce3f3364e3b69da2058c68496ab16bfd9523e01bf028ee2` (from the admin key) | [verified](https://sepolia-explorer.giwa.io/address/0x3bbd9429295340fE252F9ceAD9aAFa4763da144a#code) |

External: EntryPoint v0.8 `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108`, Simple7702Account
`0xe6Cae83BdE06E4c305530e199D7217f42808555B`, Permit2 `0x000000000022D473030F116dDEE9F6B43aC78BA3`,
DojangScroll `0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9` (attester ids: Upbit Korea
`0xd99b42e7…3034`, GIWA testnet faucet `0xaa92f8c1…d678`), EAS predeploy
`0x4200000000000000000000000000000000000021`.

**Source verification.** Every live contract is source-verified on the explorer, JebiNFT and the
VerifyingPaymaster included (their first API submissions were refused by the explorer's WAF because
OpenZeppelin 5.6.1's `utils/Bytes.sol` contains the text `concat(`; they were verified afterwards).

### Roles

| Role | Address | Key |
| --- | --- | --- |
| Admin (owner of router, registry, names, paymaster) | `0x5e0a8dd83080334553769f4CD6fBD67FD736C1d9` | `JEBI_ADMIN_KEY`, provided by the operator for owner actions |
| Router treasury | `0x3dac4B67d30B75fbb60DE29e1512FD6e953Ca00d` | Wallet that receives the treasury share |
| Paymaster `verifyingSigner` | `0x6a942A5a82b065Dd14010794BB5fd3F1b17Ca675` | `JEBI_PAYMASTER_SIGNER_KEY` (web service secret) |
| Relayer (sponsored calls, private bundler) | `0xe9C76924E9aD08Ea1d85c6bA6343F727bb8afF8D` | `JEBI_RELAYER_KEY` (web service secret) |
| Deployer (paid gas only, owns nothing) | `0x0a1301df431cC9B855620149B865a3aC62d35A75` | public demo key ([wallets.md](wallets.md)) |

## JebiRouter (+ JebiFeeVault)

One router for every routed card. It replaces JebiRouter (V1) and JebiRouterV2, which are retired.

| Entry point | Use |
| --- | --- |
| `route(target, data, creator, cardId, maxFeeBps)` payable | ETH or zero-value call to an allowed `(target, selector of data)`. Empty calldata is refused. |
| `pay(recipient, creator, cardId, maxFeeBps)` payable | Plain ETH send to anyone (not 0, the router or its vault); value must be > 0. |
| `routeToken(target, data, tokenIn, amountIn, sweep, creator, cardId, maxFeeBps)` payable | A call that spends up to `amountIn` of an ERC-20; the user approves the router for `quoteToken(amountIn).total`. |
| `routeTokenPermit2(target, data, amountIn, permit, signature, sweep, creator, cardId, maxFeeBps)` payable | Same, funded by a Permit2 SignatureTransfer (spender = router; only the signer can use it). |
| `withdraw()`, `withdrawToken(token)` | Creators and the treasury pull their balances. Never paused. |
| `quote(amount)` / `quoteToken(amount)` | ETH: total to send so the target gets `amount` (fee rounded down). Tokens: total to approve (fee rounded up). Both are worst cases — the fee is charged on what is spent. |

**Fee on what was spent.** `feeBps` = 100 (1%, cap 500), `creatorShareBps` = 7000.
- ETH: msg.value `V` is split into `forwarded = V - floor(V·bps/(10000+bps))` and the most fee it can
  carry. After the call, `spent = forwarded - ETH the target sent back`, `fee = min(maxFee,
  ceil(spent·bps/10000))`, and everything else is returned to the caller. A target that keeps all of
  `forwarded` pays exactly the quoted fee, so `quote(amount).total` still forwards exactly `amount`.
- Tokens: the router pulls `amountIn + ceil(amountIn·bps/10000)`, approves the target for what arrived
  minus that fee (fee-on-transfer tokens measured), calls it, resets the approval, measures `spent`,
  sends `ceil(spent·bps/10000)` to the vault and returns the rest (leftover plus unearned fee).
- Every entry point reverts `FeeAboveMax` if `feeBps > maxFeeBps`; the app passes the fee it quoted.

**Allowlist.** `allowedCall[target][selector]`, set by the owner with `setCall` / `setCalls`.
Refused at configuration: the router, its vault and Permit2 as targets, EOAs, selector 0, and the
token-moving family (`approve`, `transfer`, `transferFrom`, `increaseAllowance`, EIP-2612 `permit`,
`burnFrom`, ERC-677/777 sends, `setApprovalForAll`, ERC-721/1155 safe transfers, ERC-4626
`withdraw`/`redeem` with an owner, `multicall`). Refused per call: `tokenIn` or a sweep token equal to
the target. **On a token-like target only ever allow selectors that cannot spend third-party
allowances.** Current allowlist (from the seed, `configure`): JebiNFT `mint`, SAE launchpad `buy`,
Giwater earnUSD, sentUSD and yzSyrup `deposit`, Ammora curves `swapExactInputWithReferral`, the
Ammora tAMM pool `swapExactIn`, Giwater's PancakeSwap Infinity
UniversalRouter `0xe958…9B19b5` `execute` (`0x3593564c`) for `giwater.swap.eth-buy`, and (pending
`configure`) Pabal's CurveMarketV5 `0xAAa4…df2C` `buy` (`0x40993b26`) for the `pabal.agent.buy-*`
blocks; never its `sell`, `sellWithMessage`, `sellForETH` or `buybackBuy`. The Giwater pair is
safe on the router because `route` moves only ETH (the Universal Router is never approved for a
token through it; `routeToken` approvals are reset to 0 after each call and the Universal Router
pulls payments only through Permit2), Permit2 is refused as a target so the router never approves
it, and the router holds no liquidity positions the position-manager commands could act on.
The contract does not enforce that last point: if a position NFT ever lands on the router, the owner
should rescue it at once with `rescueERC721` (a routed `execute` could otherwise act on it as its holder).
`execute` is generic, so the app checks the whole program when crediting points
([registry.md](registry.md#moi-points)).

**Watched token.** `watchToken[target]`: a token whose router balance a call to that target may
never reduce. Set for the SAE launchpad (tETH), which pulls tETH from msg.sender without an
allowance, so nobody can make it spend tETH stranded on the router (audit V2-02). Set (pending
`configure`) for Pabal's CurveMarketV5 (PUSD): PUSD lets the market pull without an allowance
(`trustedSpenders`), so PUSD stranded on the router must never be spendable through it.

**Events** (`cardId` is always the first data word, so log scans bind a run to a card):

| Event | Fields |
| --- | --- |
| `CallRouted(sender↑, target↑, creator↑, cardId, selector, spent, fee, creatorCut)` | `spent` = ETH the target kept; `fee` = ETH fee on it. A zero-value call has `spent = fee = 0`. |
| `Paid(sender↑, recipient↑, creator↑, cardId, forwarded, fee, creatorCut)` | Unchanged from V1/V2. |
| `TokenCallRouted(sender↑, target↑, creator↑, cardId, selector, tokenIn, spent, fee, creatorCut, ethSpent, ethFee)` | `spent` = tokenIn the target took; `fee` = token fee on it; `creatorCut` as credited at the vault. |
| `Swept(sender↑, token↑, amount)` | Leftover tokenIn (with the unearned fee) or a swept output returned. |
| `CallAllowed`, `WatchTokenSet`, `FeeUpdated`, `TreasuryUpdated`, `Paused`/`Unpaused`, `Withdrawn`, `TokenWithdrawn`, `Rescued`, `RescuedERC721`, `RescuedETH`, `OwnershipTransferStarted`/`OwnershipTransferred` | Every state change emits. |

↑ = indexed. No event weights by an attacker-chosen number without the matching fee: amounts are
what was actually spent. A server crediting points must still check the selector, the token and a
minimum `spent`/`fee` against the card's stage (server hardening).

**Safety shape.** No upgradeability. One `nonReentrant` lock on every entry point. ETH accepted only
mid-call. The router never holds token fees (the vault does) and keeps `totalClaimable` = ETH it owes;
`rescueETH` sends only the surplus. Snapshots of tokenIn, sweep tokens and the watched token are
taken after the pull; a call leaving any below its snapshot reverts. The vault credits each fee by
measuring its own balance around that transfer (saturating), so a shrinking balance neither blocks
routing nor is charged to later creators. Rebasing tokens are unsupported.

## JebiRegistry

The on-chain record of JEBI blocks. Each entry pins a block definition by `specHash` =
keccak256 of its canonical JSON (`packages/core/src/onchain.ts`).

- **Curated** entries: `register` / `registerMany` (owner) → Verified, id `keccak256(bytes(slug))`. A
  Revoked curated entry can be replaced; a Verified one only revoked or `setSpec`'d.
- **Proposals**: `propose(slug, target, selector, chainId, specHash, uri)` by the target's `owner()` or
  AccessControl default admin → Proposed, id `keccak256(abi.encode(slug, registrant))`. A proposal can
  never occupy a curated slug (audit REG-01). At most 5 open per registrant (REG-02); a registrant
  can `cancel` its own. `verify` re-checks control (REG-03).
- Selector 0 only for a creator-chosen target (target 0) or an entry flagged `ethSend`; proposals
  always name a function (REG-04). Slugs: 3–64 bytes of `[a-z0-9]` groups joined by single `.`/`-`.
- Owner: `verify`, `reject`, `revoke`, `remove` (Proposed or Revoked entries), `setSpec`.
- Views: `getBlock`, `isVerified`, `isVerifiedCall(target, selector)`, `blockCount(status)`,
  `verifiedCount()`, `proposedCount()`, `blockIds(status, offset, limit)`, `blocksPage(status, offset,
  limit)` (≤ 100 per page), `openProposals(registrant)`.

Trust marks come only from curated Verified records; the web reader pages them and fails closed
(`unverifiable`) when the registry cannot be read. The 16 seed blocks were registered in three
`registerMany` transactions (`0x7d050c…f794`, `0x8cdca2…6d8`, `0x856fe7…e1a4`). See
[registry.md](registry.md).

## JebiNames

Soulbound `.jebi` names. `claim(name)` succeeds only if `DojangScroll.isVerified(msg.sender, id)` is
true for one of the accepted attester ids (owner-configurable, ≤ 8; set to Upbit Korea and GIWA
testnet faucet). One name per wallet; 3–32 bytes of `[a-z0-9-]`, no leading/trailing hyphen; no
transfer, burn or update function. Errors: `InvalidName`, `AlreadyHasName`, `NameTaken`,
`NotVerified`. The owner can only change the attester set. Known limits: claims can be front-run; a
name stays after the verification expires. It replaces the demo registrar whose EAS-attestation
gate anyone could satisfy (NAMES-01), so the app no longer needs `DEMO_ATTESTATIONS_JSON` for names.

Claimed on the new registrar: `jameskim-cp` → `0x664bB672e306DC304ADAE5F0d0663844fEB74984` (tx
`0x875de834f8a00701bc52937d5851ee9c1102e745b499743015db6016b1f924cc`, after its GIWA testnet Dojang
verification `0x8591f2507ec4057a9a7d8e1780670a4fdcb527af263ab46aa54e4874cc18548d`) — the X handle
`@jameskim_cp` used by MOI tipping; `jebi` → `0x0a1301df431cC9B855620149B865a3aC62d35A75` (tx
`0x01dbc0c73ead45632e15dbdbbed3dd93cd572773aef2b54d025203f8627435d3`). An unverified address's
`claim` reverts `NotVerified(address)` (simulated).

## JebiNFT

"JEBI Gourd" (GOURD) — an explicitly labelled **sample** collection: `mint(to)` is open, free,
uncapped and ownerless so the mint block can demonstrate a call (and JEBI can sponsor its gas). It
uses `_mint`, so the recipient's code is never called and a sponsored mint costs a fixed amount of
gas (web audit S-1). It carries no value.

## JebiPaymaster (VerifyingPaymaster)

eth-infinitism's VerifyingPaymaster sample (v0.7.0 source, one marked line changed) on the vendored
v0.8.0 `BasePaymaster`, against EntryPoint v0.8 — the only EntryPoint that Simple7702Account (the
only EIP-7702 account on GIWA) supports. Deployed from the admin key, so the admin owns it from the
first block (Ownable2Step). `verifyingSigner` = `0x6a94…a675` (immutable). Deposit 0.002 ETH
(`0x1ff84a56…547e`). GPL-3.0. The signing policy (what JEBI signs for, gas caps, rate limits) is
server code in `apps/web/src/lib/userop.ts` and `erc7677.ts`.

Proof (2026-11-29): `contracts/scripts/dev/sponsored-userop.ts` — type-4 delegation of a 0-ETH EOA
`0x41a69271…d728`, then `handleOps` `0x06b741b8…73c8`: the EOA minted a JebiNFT, still has 0 ETH, the
deposit fell by 0.00000017663 ETH.

## JebiPaymasterV09 (EntryPoint v0.9, prepared, not deployed)

`contracts/contracts/JebiPaymasterV09.sol` pays gas on EntryPoint v0.9
`0x433709009B8330FDa32311DF1C2AFA402eD8D009`, for GIWA's own smart accounts (passkeys included). It runs
next to the v0.8 paymaster, which does not change. It is the same VerifyingPaymaster sample on the
unmodified v0.9.0 `BasePaymaster` (`contracts/vendor/account-abstraction-v0.9/`). GPL-3.0.

A paymaster is bound to one EntryPoint when it is created, so v0.9 needs a new contract, and
the deposit cannot move by itself. Nobody else has to agree: users choose nothing and approve nothing.

What changed in v0.9 and what the contract does about it:

| v0.9 change | Here |
| --- | --- |
| `paymasterAndData` may end with `signature ‖ length ‖ 0x22e325a297439656`. That signature is left out of `userOpHash`, so the account does not sign it and anyone can swap its bytes without changing the hash | Refused. `paymasterAndData` must be exactly 181 bytes and must not end with that marker. Every byte of JEBI's signature is inside the hash the account signs. JEBI signs first, the account second |
| `BasePaymaster` takes the owner as a constructor argument | The admin owns it from the first block, whoever sends the deployment. Ownable2Step |
| The packed operation, `UserOperationEvent` and the EIP-712 domain (`ERC4337`, `1`) keep their shape | `getHash` has the same fields as on v0.8. It includes the paymaster's address, so a signature for one paymaster never works on the other |

Also different from the v0.8 contract: `renounceOwnership` is disabled, and a 64-byte signature is
refused. `verifyingSigner` is immutable, as before.

External contracts it works with (explorer-verified): GIWASmartAccountFactory
`0x9134AAFC7E4C01db5626e1369A0b1f2AEfaC9a16` and GIWASmartAccount
`0x9134AA10e788Db0f5846e7eEf26584eE964F3189`.

Proof so far (2026-12-22, **local fork of GIWA Sepolia**, nothing sent to the public chain):
`apps/web/test/regression/e2e/paymaster-v09-fork.e2e.ts` deploys the paymaster with the admin's unsigned
transactions, then runs the real routes with a software passkey and viem's own bundler client.

| Step | Gas used | Paid by |
| --- | --- | --- |
| Deploy the paymaster | 1,041,478 | admin |
| Deposit | 45,676 | admin |
| New passkey account: create it and mint a JebiNFT in one operation | 394,183 (charged: 404,417 gas, 0.00000004 ETH) | paymaster deposit |
| The same account, second mint | 161,509 (charged: 173,871 gas) | paymaster deposit |

The account held 0 ETH before and after. The fork does not charge the L1 data fee, so real costs are a
little higher.

## On-chain proof of the router (2026-11-29, through the local app, demo wallet as user, wallet 2 as card creator)

| Tx | What it proves |
| --- | --- |
| `0xc67c99354a19dccacbcd0a1e201c2a80d2937ca6dca35ec2f3dafe3dc5a09f66` | ETH card → `pay`: recipient got exactly 0.00001 ETH, fee 1e11 wei, creator cut 7e10; router ETH = `totalClaimable`. Points claim credited +10/+5. |
| `0x98c044e389f00ec39b264b1cc4cf4f3205ff8c3c4661e3609d2027d224c31a14` | NFT card → `route(JebiNFT, mint)`: `CallRouted` with selector `0x6a627842`, spent 0, fee 0. Points credited. |
| `0x337267062f1055e3f801a0bb084c3eb2b955dd68429ffd7d2bb0f4ef05a8a7b3`, `0x232c38ecd6cf4b10881eda52d2a7eba576d0e68b06cd764c0933e7e54cfff5e6` | SAE tETH buy: approve router 0.00101 tETH, then `routeToken`: `TokenCallRouted` spent 0.001 tETH, fee 0.00001 (= 1% of spent), creator 0.000007 / treasury 0.000003 in the vault; the bought SDOG swept to the user; router tETH, SDOG and allowance 0. Points credited. |
| `0x6a580ab8…25f8` (wrap), `0xcdea18df…858e` (approve), `0x49e927d36a088706d17266293ad80f3a8cc301c640750f198c3c807bd770914e` | Ammora DexGate WETH buy: spent 0.0001 WETH, fee 0.000001, 70/30 in the vault, router WETH 0; the curve paid the user directly. Points credited. |

Configuration transactions (admin key): `setCalls` `0xdb6d8b5e…b774`, `setWatchToken` `0x17a4cfc0…1f01`,
`setAttesterId` ×2 `0xb8cffefa…6a12`, `0xc42a8fc3…fc30`.

## Audit findings: status

| ID | Status | Regression test (`contracts/test/regression/`) |
| --- | --- | --- |
| OPS-01 | Fixed: fresh admin owns everything from deployment; Ownable2Step; renounce disabled (except on the vendored VerifyingPaymaster: never call it there, see operations.md); deploy scripts require owner/treasury | `V2-09 / OPS-01 …`, `OPS-01: two-step ownership …`, core `deployments.test.ts` |
| V2-01 | Fixed: per-target selector allowlist; withdraw/redeem/transferFrom & co. never allowable | `V2-01: a share allowance …` |
| V2-02 | Fixed: per-target watched token (tETH on the SAE launchpad) | `V2-02: tokens stranded …` |
| V2-03 | Fixed: `maxFeeBps` on every entry point | `V2-03 …`, `V2-03b …` |
| V2-04 | Fixed: on chain, events carry selector, token, spent and fee, and zero `pay` is refused; server side, `apps/web/src/lib/points.ts` binds a routed claim to the card id, the stage target and selector, and never weights by amount | `V2-04: events name the selector …` |
| V2-05 | Fixed: fee on the amount spent (ETH and tokens) | `V2-05 …`, `V2-05b …` |
| V2-06 | Fixed: per-transfer measured, saturating vault credit; rebasing tokens documented unsupported | `V2-06 …` |
| V2-07 | Fixed: token fee rounds up (ETH keeps exact quote parity) | `V2-07 …` |
| V2-08 | Fixed: `rescueERC20`, `rescueERC721`, `rescueETH` (surplus only) | `V2-08 …` |
| V2-09 | Fixed (two-step ownership) — fee/treasury changes remain owner powers, bounded by `maxFeeBps` | `V2-09 / OPS-01 …` |
| V2-10 | Accepted: tokens rejecting `approve(0)` fail safe (the route reverts); such tokens are not routed | — |
| REG-01 | Fixed: namespaced proposal ids; owner `remove` and replace | `REG-01 …` |
| REG-02 | Fixed: 5 open proposals per registrant; paginated per-status views; readers keep proposals out of trust | `REG-02 …` |
| REG-03 | Fixed: `verify` re-checks control | `REG-03 …` |
| REG-04 | Fixed: zero selector only for creator targets or flagged ETH sends | `REG-04 …` |
| REG-05 | Mitigated: canonical slugs on chain; `controls()` remains as honest as the target, proposals are reviewed | `REG-05 / canonical slugs …` |
| NAMES-01 | Fixed: DojangScroll check on chain | `NAMES-01 …` |
| PM-01/02/03 | Fixed (server policy): gas and fee caps per operation (`lib/userop.ts`), caps reserved atomically before signing (`lib/reservation.ts`), sender must be a Simple7702Account delegation (fail closed). On chain: new paymaster, new signer, admin-owned | `PM-01: with the recommended signing caps …` |
| Dead code | Removed: registry's unreachable `_transition` branch, `setStatus`; V1/V2 sources; demo scripts | — |
| Web S-1 (contract half) | Fixed: `_mint` | `S-1: a sponsored mint …` (+ `JebiNFT` unit test) |
| Web C-2/C-3 (contract-adjacent) | Fixed: cards carry the creator's EIP-712 `PublishCard` signature (C-2); Ammora curve from a closed list, target and spender in card metadata and the POST `review` (C-3) | web `REGRESSION C-3 …` |

## Legacy

Retired 2026-11-29. Read-only history; their owner is the public demo key, so nothing they say is
trusted by the app. `contracts/scripts/retire-legacy.ts` withdrew the treasury fees, disallowed every
target on both routers and withdrew the old paymaster's deposit (it revokes nothing).

| Contract | Address | State |
| --- | --- | --- |
| JebiRouter (V1) | `0x3842B4065D9aE77EC5A79Cd6A0B9437165BeE947` | no target allowed — cannot route |
| JebiRouterV2 | `0x752Ca93f6F5EfC7B9465322D5d167a4AEb96094b` | no target allowed — cannot route; creators can still `withdrawToken` their own balances |
| JebiFeeVault (V2) | `0xC6D8Ba1BA48d58e4ba9b46Fd801e1887b6453ddC` | holds V2 creators' unclaimed token fees |
| JebiRegistry (V1) | `0x0Ba200a06F1f4EB55344A6C7983BBdC9a36447ee` | left as is, read-only by convention |
| JebiNames (demo) | `0x5Cd191D81F460D08247CD96722148C0D29D1BC91` | EAS gate bypassable; old names (`giwa-master`, `jameskim-cp`) stay there |
| JebiNFT (V1) | `0x0B21C2A18b935cD4Bd478852b5d76C76D9b14629` | `_safeMint` sample, still mintable by anyone |
| VerifyingPaymaster (V1) | `0xaEA41Ae820ef9d1e93d37EDfD42467D1732199f7` | deposit withdrawn (`0x197fa29f…eee9`); its signer key passed through a session — never fund it again |
