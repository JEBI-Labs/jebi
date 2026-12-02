[site]: https://jebi.app
[site-explore]: https://jebi.app/explore
[site-guide]: https://jebi.app/guide
[site-network]: https://jebi.app/guide#network
[site-compose]: https://jebi.app/compose
[site-points]: https://jebi.app/points
[site-registry]: https://jebi.app/registry
[site-performance]: https://jebi.app/registry/performance
[site-api]: https://jebi.app/guide/api
[site-zip]: https://jebi.app/jebi-extension.zip
[store]: https://chromewebstore.google.com/detail/hdkekfiimllmafcpnabckbdbcelcmpie
[card-mint]: https://jebi.app/b/cqkd3ecv
[card-tip]: https://jebi.app/b/qpanskaf
[card-ready]: https://jebi.app/b/9zxn0emz
[card-quadrix]: https://jebi.app/b/ec1g3k2w
[card-sdog]: https://jebi.app/b/xdzeth9r
[card-giwater]: https://jebi.app/b/xkwsp2mc
[card-bridge]: https://jebi.app/b/3x6rvjjb

# JEBI

**English** · [한국어](./README.ko.md)

**JEBI turns any GIWA transaction into a shareable link that opens as a card you can run right in the feed.**

- **Solution.** A contract call on GIWA fits in one link. The link opens as a card on the JEBI site or,
  with the Chrome extension, inside the X timeline, and the card runs in place. Each card shows its
  creator's DOJANG verification, read on chain every time it renders.
- **Who it is for.** Creators who want to move their followers to an on-chain action on GIWA, and GIWA
  projects that need users for their contracts.
- **Core value.** Verified contracts become blocks. Anyone composes blocks into a card, shares it and
  earns when it runs: routed calls carry a 1% commission, included in the amount the runner enters;
  70% of it goes to the card's creator. Plus MOI points.

GIWA Sepolia testnet (chain 91342) only: every transaction is real, paid in free test ETH.

[![The JEBI site: any GIWA transaction, one shareable card](docs/assets/readme/01-home.jpg)][site]

**Live site: <https://jebi.app>** · [Install HEUNGBU on Chrome][store] · Docs on the site: [/guide][site-guide] · API reference: [/guide/api][site-api] · Block dashboard: [/registry/performance][site-performance] · Technical docs in this repository: [docs/](./docs)

---

## Contents

- [Try it in order, step by step](#try-it-in-order-step-by-step) (steps 1–5 take about ten minutes)
- [What makes JEBI different](#what-makes-jebi-different)
- [How it works](#how-it-works)
- [Contracts on GIWA Sepolia](#contracts-on-giwa-sepolia)
- [Repository map](#repository-map) · [Tech stack](#tech-stack)
- [Run it locally](#run-it-locally)
- [Security](#security) · [Roadmap](#roadmap) · [Team](#team) · [License](#license)

Words used here: a **block** is one verified contract function from the registry. A **call** is a card
with one block; a **chain call** is a card with up to five blocks run in order. A **card** is what a
link opens into.

---

## Try it in order, step by step

| # | Step | Needs | Time |
| --- | --- | --- | --- |
| 1 | [Browse cards](#1-open-the-site-and-browse-cards) | nothing | 1 min |
| 2 | [Set up a wallet for GIWA Sepolia](#2-set-up-a-wallet-for-giwa-sepolia) | Chrome + MetaMask or OKX Wallet | 3–5 min |
| 3 | [Run a single call: free mint](#3-run-a-single-call-free-mint) | a little test ETH for gas | 1 min |
| 4 | [Run a chain call: three steps in one card](#4-run-a-chain-call-three-steps-in-one-card) | 0.001 ETH fee + gas | 2–3 min |
| 5 | [Run an amount card and see the 1% commission](#5-run-an-amount-card-and-see-the-1-commission) | any small amount | 1 min |
| 6 | [Compose and publish your own card](#6-compose-and-publish-your-own-card) | nothing extra (no gas) | 2–3 min |
| 7 | [See creator earnings, points and the block dashboard](#7-see-creator-earnings-points-and-the-block-dashboard) | nothing extra | 1–2 min |
| 8 | [(Optional) Bridge card from Ethereum Sepolia](#8-optional-bridge-card-from-ethereum-sepolia) | Sepolia ETH on Ethereum Sepolia | 5 min |
| 9 | [Install the Chrome extension, see cards on X](#9-install-the-chrome-extension-and-see-cards-on-x) | Chrome, an X account | 5 min |

### 1. Open the site and browse cards

**Do:** open **[jebi.app/explore][site-explore]**. No wallet, no install.

**You should see:** the published cards. Each one shows its picture, title, the creator's address with a
**Dojang verified** seal (or a warning when the creator is not verified), and how many blocks it has.

**Open a card link directly** (`jebi.app/b/…`, the link people share on X): the page shows **only the
card**, with no site navigation. Under it are one line of trust facts (creator's DOJANG seal, whether
every block is in the registry, runs), a **Details** disclosure (creator, each step with its project and
chain, commission, dates, links), **Copy link** / **Share on X**, and **More cards on JEBI**.

**On a phone without a wallet** (for example inside X's in-app browser), the card's button reads **Open in
a wallet app**: it offers **Open in MetaMask** and **Open in OKX Wallet**, which open the same card in the
wallet app's own browser (or its download page), plus **Copy link** for any other wallet. This hand-off is
built and tested in code; it has not yet been checked end to end on a real phone.

The seven showcase cards:

| Card | Kind | What it does |
| --- | --- | --- |
| [Mint a JEBI GOURD][card-mint] | call | Mints one free sample NFT to your wallet |
| [Tip the creator][card-tip] | call, amount | Sends ETH you choose to the card's creator; the 1% commission is included in the amount you enter |
| [Get GIWA-ready][card-ready] | chain call, 3 blocks | DOJANG verification (0.001 ETH testnet fee) → Upbit Web3 (UP) name → 10 TEST tokens |
| [Try a crypto index with Quadrix][card-quadrix] | chain call, 3 blocks | Free test basket → join the qDUO index → cash some shares out |
| [Buy SDOG on SAE][card-sdog] | chain call, 2 blocks | Claim free test ETH (tETH) from SAE → buy SDOG on the SAE launchpad |
| [Earn with Giwater][card-giwater] | call, token amount | Deposit test USDC into the Giwater Earn vault |
| [Bridge to GIWA and buy DexGate][card-bridge] | chain call, 3 blocks, 2 chains | Bridge ETH from Ethereum Sepolia → wrap into WETH → buy DXGT on Ammora |

The partner blocks call public testnet contracts of GIWA projects (GIWA, Ammora, SAE, Giwater Finance,
Quadrix Finance), reviewed and listed by JEBI. No partnership with these projects is implied.

![A card page: the card alone, its trust line, Details, Copy link and Share on X](docs/assets/readme/03-card-mint.jpg)

### 2. Set up a wallet for GIWA Sepolia

**Do:**

1. Install **[MetaMask](https://metamask.io/download)** or **[OKX Wallet](https://www.okx.com/web3)** in
   Chrome. Any wallet that announces itself to the page (EIP-6963) also works. Use a fresh account that
   holds nothing of value.
2. Open **[jebi.app/guide#network][site-network]** and press **Add GIWA Sepolia to wallet**. It connects
   your wallet (you pick one if you have several), adds the network and switches to it. Or add it by hand:

   | Field | Value |
   | --- | --- |
   | Network name | GIWA Sepolia |
   | RPC URL | `https://sepolia-rpc.giwa.io` |
   | Chain ID | `91342` (`0x164ce`) |
   | Currency | ETH |
   | Block explorer | `https://sepolia-explorer.giwa.io` |

3. Get test ETH: paste your address into the [GIWA faucet](https://faucet.giwa.io/) or the
   [Lambda256 faucet](https://faucet.lambda256.io/giwa-sepolia) (all GIWA faucets:
   <https://docs.giwa.io/get-started/faucets.md>).

**How much is enough:** **0.005 ETH** covers steps 3–7 with room to spare. Gas on GIWA Sepolia costs a
tiny fraction of that (the gas price was about 0.001 gwei when this was written); the only fixed cost is
the 0.001 ETH DOJANG fee in step 4, plus whatever amount you choose to tip in step 5.

**You should see:** your wallet on *GIWA Sepolia* with a test ETH balance.

![Docs page: add the network in one click, then get test ETH](docs/assets/readme/07-guide-network.jpg)

### 3. Run a single call: free mint

**Do:** open **[Mint a JEBI GOURD][card-mint]**, press **Connect wallet**, then **Mint NFT**, and confirm
in your wallet. If the wallet is on another network, the card asks to switch first.

**You should see:** the card moves to *confirming*, then shows success with a link to the transaction on
the explorer and **+10 MOI**. The NFT (JEBI Gourd) is in your wallet.

**Gas.** The mint itself is free; you normally pay the gas (a negligible amount of test ETH). JEBI can pay
the gas instead ("Gas free · sponsored" on the button; you sign a message and JEBI's relayer sends the
transaction) only when **all** of these hold:

- the step's block is marked sponsorable (today only the GOURD mint);
- your wallet is **DOJANG verified** on GIWA (a fresh wallet is not; step 4 verifies it);
- your address is a plain wallet (an EOA, or an EIP-7702 account delegated to Simple7702Account);
- you are within the daily allowance: per wallet per 24 hours (10 on the live site since 2026-11-30,
  raised for recording day; the code default is 3), a global daily cap (100 live), and a 30-second
  cool-down;
- the relayer has enough gas balance.

If any check fails, the card simply runs the normal way and you pay the gas.

### 4. Run a chain call: three steps in one card

**Do:** open **[Get GIWA-ready][card-ready]**, connect, and run it.

| Step | Block | What it does | Cost |
| --- | --- | --- | --- |
| 1 | Get DOJANG verified (GIWA) | Calls GIWA's faucet extension `payAndIssueEAS()`: a 30-day testnet DOJANG verification for your wallet | 0.001 ETH fee + gas |
| 2 | Register your UP name (GIWA) | Registers an Upbit Web3 name you type (3–32 characters: a–z, 0–9, -); needs step 1 | gas |
| 3 | Claim TEST tokens (GIWA) | Claims 10 TEST tokens from the GIWA faucet, once a day; needs step 1 | gas |

**You should see:** after each confirmed step the same card shows success, **+10 MOI**, and a
**Continue** button for the next step. The progress bar on the card fills one segment per step.

**One confirmation?** Only if your wallet reports atomic batching (EIP-5792 `wallet_getCapabilities`)
for GIWA Sepolia. Then the card collects the inputs up front, the button reads **Run all 3 steps**, and
the steps on the same chain go in one confirmation. Otherwise (the usual case today) you confirm each
step. A step on another chain, such as a bridge, always runs on its own.

Your wallet is now DOJANG verified, so a later GOURD mint can be sponsored (step 3).
Alternative chain call without a fee: [Try a crypto index with Quadrix][card-quadrix] (it includes
token approvals, which the card asks for before the step that needs them).

![A chain call: three blocks, one card](docs/assets/readme/04-card-chain.jpg)

### 5. Run an amount card and see the 1% commission

**Do:** open **[Tip the creator][card-tip]**, enter an amount (for example `0.001`), run it.

**You should see:** the amount you enter is the total you spend; the 1% commission is included in it.
Before you confirm, the card states the split: *Includes a 1% JEBI commission: 0.000009900990099009 ETH
of the 0.001 ETH you send (0.000990099009900991 ETH reaches the app).* Your wallet asks for 0.001 ETH.
The server works out the routed amount (the largest amount that, with its fee, fits in what you typed,
using the router's own rounding). The transaction goes through **JebiRouter**, which forwards that
amount in full to the recipient and charges its 1% fee on it: **70% of the fee is credited to the
card's creator**, 30% to the JEBI treasury, both as balances withdrawable from the router.

Token cards work the same way in the token: [Buy SDOG on SAE][card-sdog] (tETH) and
[Earn with Giwater][card-giwater] (USDC): the amount you enter is again the total, the router is
approved for at most that amount, and the fee is charged only on what the partner contract actually
spends. Blocks that must be called by your own wallet (bridge, wrap, DOJANG, names, faucets, Quadrix)
are called directly and carry no commission.

![An amount card: the commission is shown before you sign](docs/assets/readme/05-card-tip.jpg)

### 6. Compose and publish your own card

**Do:** open **[jebi.app/compose][site-compose]**.

1. **Pick blocks:** start from a recipe (Tip jar, Free mint, Bridge, wrap, buy) or add blocks from the
   list of 16 (filter by project or type). One block is a call; up to **five** in a row are a chain call.
2. **Details and publish:** fill in what only you know (for example the recipient of a tip jar), the
   title and description, and choose a picture: a preset photograph or your own upload.
3. Connect your wallet and press **Publish card**. You **sign a message, no transaction and no gas**; the
   signature proves you are the creator.

**You should see:** your card with its short link (`/b/xxxxxxxx`), **Copy link** and **Share on X**.
Anyone who opens the link gets the same card. Commission and points go to the wallet that published.

![Compose: pick blocks, then details and publish](docs/assets/readme/06-compose.jpg)

### 7. See creator earnings, points and the block dashboard

**Creator earnings** — open **[jebi.app/points][site-points]** with the wallet that published your card
(step 6) after someone has run it (or run your own tip-jar card). The **Creator earnings** panel shows:

- **Ready to withdraw**: your commission balance per asset (ETH and routed tokens), read live from
  JebiRouter, with a **Withdraw** button per asset (one transaction, to your wallet);
- **Earned so far**: your lifetime share (70% of the 1% commission), and the same per card with its runs.

`jebi.app/points?account=0x…` shows any wallet's points and earnings read only, for example the showcase
creator: [`/points?account=0x0a13…5A75`](https://jebi.app/points?account=0x0a1301df431cC9B855620149B865a3aC62d35A75).

**MOI points** — on the same page: your total, recent events and the leaderboard. Points are credited
only after the transaction is verified on chain:

| Event | Points |
| --- | --- |
| You run a card (per confirmed transaction) | +10 MOI |
| Someone else runs your card | +5 MOI to you |
| Your card's first run by someone else | +20 MOI to you, once per card |
| A wallet you invited completes an eligible run | +20 MOI to you, for up to five wallets |
| You complete an eligible run after accepting an invite | +10 MOI to you, once per wallet |

Daily limits apply (per wallet, per card, per creator). Runs of your own card earn you the runner's
points but no creator points.

The Points page tracks daily and weekly GIWA Sepolia runs. Create or accept an invite with a wallet
signature. See the [MOI program](docs/moi-program.md) for qualification rules and mission resets.

The same balances are on chain for anyone to check: JebiRouter's `claimable(account)` /
`withdraw()` for ETH and `claimableToken(token, account)` / `withdrawToken(token)` for tokens
([explorer](https://sepolia-explorer.giwa.io/address/0x7E05B723abf92141474b7cF6d54c4447828c6f65)).

![Creator earnings on /points: ready to withdraw, earned so far, per card](docs/assets/readme/08-points.jpg)

**Block dashboard** — open **[jebi.app/registry/performance][site-performance]**: runs, wallets,
amounts routed and commission for every registered block, a 14-day trend per block, and a page per
block (`/registry/{block id}`) with its recent runs and the cards that use it. Routed blocks are measured
from JebiRouter events; blocks called directly count runs verified for points. The same figures are in the
API (`GET /api/stats`, `/api/stats/blocks`, `/api/stats/blocks/{id}`, `/api/stats/creators/{account}`;
see [/guide/api][site-api]). **The figures shown today come from the team's own test wallets, not from
users.**

![Block performance: totals and amounts routed through JebiRouter](docs/assets/readme/10-dashboard.jpg)

### 8. (Optional) Bridge card from Ethereum Sepolia

**Needs:** Sepolia ETH on **Ethereum Sepolia** (for example the
[Google Cloud Sepolia faucet](https://cloud.google.com/application/web3/faucet/ethereum/sepolia)).

**Do:** open **[Bridge to GIWA and buy DexGate][card-bridge]**.

1. **Bridge ETH to GIWA** runs on Ethereum Sepolia: the card asks your wallet to switch chains, then calls
   GIWA's official bridge (OptimismPortal `depositTransaction`). The ETH arrives on GIWA Sepolia in about
   1–3 minutes.
2. **Wrap ETH** into WETH on GIWA (the card switches back to GIWA Sepolia).
3. **Buy DexGate (DXGT)** on its Ammora bonding curve with that WETH, through JebiRouter (1% commission);
   the card's creator is also passed as Ammora's referrer.

   DexGate reached its launch-curve target on 2026-12-01, so this step now answers "This token has left
   its launch curve…" instead of opening the wallet. To try an Ammora buy, compose a card with
   **Buy an Ammora launch token** and pick one of the curves still trading (the picker lists them).

![Bridge card: two chains, three steps](docs/assets/readme/09-card-bridge.jpg)

### 9. Install the Chrome extension and see cards on X

**Do:**

1. Install **[JEBI — HEUNGBU from the Chrome Web Store][store]** (**Add to Chrome**). Chrome updates this
   installation automatically when a new version is published in the store.
2. To try the **1.1.0 Ammora token picker** immediately, download **[jebi-extension.zip][site-zip]** and
   unzip it. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the
   `chrome-mv3` folder containing `manifest.json`. Keep only one HEUNGBU installation enabled while
   testing. To update a ZIP installation, replace the extracted files and click **Reload** on its
   extension tile.
3. Open [x.com](https://x.com) (reload any X tab that was already open).
4. Find a post that contains a JEBI card link. The quickest is your own: in step 6 press **Share on X**
   (or post any card link above), then open that post.

**You should see:**

- The link in the post turns into the **card**, and it runs right there in the timeline: connect,
  confirm, success, points.
- Every post's action bar ends with the **JEBI mark**. Click it for the per-post menu:
  - **Send MOI to @author**: send ETH on GIWA Sepolia to the author. The recipient is filled in when the
    author's handle maps to a claimed `.jebi` name; otherwise paste an address. (Plain transfer, no
    commission.)
  - **Reply with a card**: search published cards and reply to this post with one.
  - **Compose a card**: the composer, with a one-tap *Tip jar for @author*.
  - **Mint this post as an NFT**: mints the post on the JebiPost contract, once per post.
- A round **JEBI** button at the bottom right, beside X's own buttons, opens a panel with **Cards**, **Compose**, **Send** and **Me**.

**Troubleshooting**

| Problem | Fix |
| --- | --- |
| The link stays a plain link | Reload the X tab after installing or updating the extension. The zip recognises links on `jebi.app`, `www.jebi.app`, `api.jebi.app` and `jebi-app.onrender.com`; links to other hosts are left alone. Make sure the extension is enabled in `chrome://extensions`. |
| "Wrong network" / the wallet shows another chain | Press the card's switch button, or add GIWA Sepolia as in step 2. |
| "No wallet found" | Install MetaMask or OKX Wallet, make sure it is enabled and allowed on x.com, then reload the tab. With several wallets, the card asks which one to use (change it later in the panel's **Me** tab). |
| "Wallet bridge failed to load" | The extension was reloaded while X was open. Reload the X tab. |
| Not enough ETH | The card links the faucets; see step 2. |
| Nothing in the JEBI menu's recipient | The author has no `.jebi` name; paste their address. |

---

## What makes JEBI different

- **Open composition, verified parts.** JEBI does not decide who may create a link; it decides which
  contracts may be blocks. 18 blocks today (the off-chain registry in
  [`packages/core/src/blocks.seed.ts`](packages/core/src/blocks.seed.ts), mirrored on chain in
  **JebiRegistry** with a spec hash per block) and anyone composes them at `/compose`. On chain,
  **JebiRouter** only routes to allowed `(target, function)` pairs.
- **Trust read from the chain, not granted by an operator.** Every render reads the creator's DOJANG
  verification from GIWA's DojangScroll ([`packages/core/src/dojang.ts`](packages/core/src/dojang.ts))
  and checks that every block is in the registry. Anyone can repeat the same read.
- **Chain calls.** Up to five blocks in one card, across chains (Ethereum Sepolia bridge → GIWA), with
  token approvals handled by the card, and one confirmation when the wallet supports EIP-5792 batching.
- **Creators are distributors and get paid.** Routed ETH and token calls carry a 1% commission,
  included in the amount the runner enters; 70% of it goes to the card's creator, withdrawable from the router; the creator is also passed as referrer where a partner
  contract supports it (Ammora); MOI points for running and for cards that get run.
- **Not tied to one surface.** The same link opens the same card on the web (`/b/{shortId}`) and inside
  the X timeline; the calls API (`GET` card / `POST` unsigned transaction) lets other renderers do the same.

## How it works

```mermaid
flowchart LR
  C[Creator] -- "picks blocks, signs (no gas)" --> W["JEBI web app<br/>Next.js: /compose, /b/{id}, calls API"]
  W --- DB[(PostgreSQL<br/>cards, points)]
  W -- "reads registry, DOJANG" --> G
  V[Viewer] --> S["Card on the site<br/>/b/{id}"]
  V --> X["Card inside the X timeline<br/>Chrome extension"]
  S & X -- "GET card, POST unsigned tx" --> W
  S & X -- "wallet signs and sends" --> G["GIWA Sepolia<br/>JebiRouter · JebiRegistry · partner contracts"]
  W -. "sponsored mint (relayer)" .-> G
```

1. A creator composes blocks into a card; the server stores it under a short id after checking the
   creator's signature.
2. A renderer (the site or the extension) fetches the card (`GET /api/calls/{id}`), including the live
   trust facts, and for each step asks for an unsigned transaction (`POST /api/calls/{id}`).
3. The viewer's wallet signs and sends it. Routed steps go through JebiRouter, which charges the
   commission and credits the creator. The server verifies the receipt on chain and credits MOI points.

More: [docs/overview.md](docs/overview.md) (glossary, architecture), [docs/protocol.md](docs/protocol.md)
(the calls API and the stats API; the same reference with examples is on the site at [/guide/api][site-api]), [docs/registry.md](docs/registry.md) (blocks, commission, points),
[docs/contracts.md](docs/contracts.md), [docs/web.md](docs/web.md), [docs/extension.md](docs/extension.md),
[docs/operations.md](docs/operations.md), [docs/deployment.md](docs/deployment.md).

## Contracts on GIWA Sepolia

Chain ID 91342. Source of truth: [`contracts/deployments/giwa-sepolia.json`](contracts/deployments/giwa-sepolia.json)
(addresses, constructor arguments, deploy transactions, compiler settings). Verification status checked
on the GIWA explorer API on 2026-11-29.

| Contract | Address | What it does | Source verified |
| --- | --- | --- | --- |
| JebiRouter | [`0x7E05B723abf92141474b7cF6d54c4447828c6f65`](https://sepolia-explorer.giwa.io/address/0x7E05B723abf92141474b7cF6d54c4447828c6f65#code) | Commission router: routes allowed calls, forwards the routed amount in full and charges a 1% fee on it (capped at 5%), 70% of the fee to the card creator, pull withdrawals | yes |
| JebiFeeVault | [`0xd70Dd6CBB043e447c429f8bb31F046dE6A3AEd58`](https://sepolia-explorer.giwa.io/address/0xd70Dd6CBB043e447c429f8bb31F046dE6A3AEd58#code) | Holds token commissions until withdrawn; created by the router | yes |
| JebiRegistry | [`0x4668a1dd990041Bc187ac50cb788B0882c3B7f12`](https://sepolia-explorer.giwa.io/address/0x4668a1dd990041Bc187ac50cb788B0882c3B7f12#code) | On-chain block registry: block status and spec hash; contract owners can propose their own | yes |
| JebiNames | [`0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc`](https://sepolia-explorer.giwa.io/address/0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc#code) | Soulbound `.jebi` names, one per DOJANG-verified wallet; resolves X handles for MOI | yes |
| JebiNFT | [`0xf91DF55310F03943E5aE8737D0F68Fe137819692`](https://sepolia-explorer.giwa.io/address/0xf91DF55310F03943E5aE8737D0F68Fe137819692#code) | "JEBI Gourd" sample NFT, free and ownerless, minted by the mint block | yes |
| VerifyingPaymaster | [`0x3bbd9429295340fE252F9ceAD9aAFa4763da144a`](https://sepolia-explorer.giwa.io/address/0x3bbd9429295340fE252F9ceAD9aAFa4763da144a#code) | ERC-4337 paymaster (EntryPoint v0.8, eth-infinitism sample, GPL-3.0) for sponsored user operations | yes |
| JebiPost | [`0xdE9DeD654716D749F7EE14A613f3083623971c05`](https://sepolia-explorer.giwa.io/address/0xdE9DeD654716D749F7EE14A613f3083623971c05#code) | Mints an X post as an NFT, once per post (the extension's *Mint this post*); no owner | yes (source on the explorer, not in this repository) |

GIWA contracts JEBI reads: EAS `0x4200000000000000000000000000000000000021`, DojangScroll
`0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9`, EntryPoint v0.8 `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108`.
Partner contracts are listed per block on [the registry page][site-registry]. Retired contracts are in
the manifest's `legacy` section and in [docs/contracts.md](docs/contracts.md#legacy).

## Repository map

```
apps/
  web/          Next.js app: the site (/, /explore, /b/{id}, /compose, /points, /registry,
                /registry/performance, /guide, /guide/api), the calls API, the stats API, sponsorship
                (relayer, paymaster), points; Prisma schema and migrations
  extension/    Chrome MV3 extension (WXT): cards in the X timeline, per-post JEBI menu, panel
packages/
  core/         Shared logic: chain constants, block registry seed, transaction builders, DOJANG read,
                router and sponsorship encoding, deployments (generated from the manifest)
  ui/           The card component (BakCard) and its CSS, used by the site and the extension
contracts/      Hardhat: JebiRouter, JebiRegistry, JebiNames, JebiNFT, vendored VerifyingPaymaster,
                deployment manifest, scripts, tests
docs/           Developer handbook; audit reports in docs/audit/
design/         Design system "Rail": tokens, logo, fonts, pictures
render.yaml     Render blueprint for the web service (render.bundler.yaml: optional bundler)
```

## Tech stack

- **Web:** Next.js 16 (App Router), React 19, Tailwind CSS 4, wagmi 2 + viem 2 (own wallet picker over EIP-6963), TanStack Query
- **Data:** PostgreSQL with Prisma 6
- **Extension:** WXT 0.20, Chrome Manifest V3, React 19, Shadow DOM
- **Contracts:** Solidity 0.8.28, Hardhat 2.29, OpenZeppelin 5.6.1; ERC-4337 EntryPoint v0.8, EIP-7702, EIP-5792
- **Tests:** Vitest, Hardhat (Mocha/Chai)
- **Chain:** GIWA Sepolia (OP Stack L2), Ethereum Sepolia for the bridge step

## Run it locally

Checked end to end on a clean export of this repository (Linux, Node 22.23, pnpm 10.33, PostgreSQL 16).

**Prerequisites:** Node.js 22 or newer, pnpm 10 (`corepack enable` picks the pinned version), PostgreSQL 14
or newer, Chrome for the extension. Internet access (GIWA RPC; the contract tests download solc 0.8.28 once).

```bash
# 1. Install
pnpm install --frozen-lockfile

# 2. Database (any PostgreSQL works; this creates role "jebi" / database "jebi" on a local server)
sudo -u postgres psql -c "CREATE ROLE jebi LOGIN PASSWORD 'jebi' CREATEDB"
sudo -u postgres createdb -O jebi jebi

# 3. Environment
cp apps/web/.env.example apps/web/.env
# then edit apps/web/.env:  DATABASE_URL="postgresql://jebi:jebi@localhost:5432/jebi"
```

Optional, to behave like the live site (commission router, on-chain registry marks),
append the deployed addresses (a later line wins over the empty one above it):

```bash
cat >> apps/web/.env <<'EOF'
JEBI_ROUTER=0x7E05B723abf92141474b7cF6d54c4447828c6f65
JEBI_REGISTRY=0x4668a1dd990041Bc187ac50cb788B0882c3B7f12
EOF
```

Sponsorship and the paymaster stay off locally: they need secret keys (see [docs/operations.md](docs/operations.md)).

```bash
# 4. Prisma client and migrations
pnpm --filter web exec prisma generate
pnpm --filter web exec prisma migrate deploy

# 5. Dev server: http://localhost:3000
pnpm --filter web dev
```

Check it: <http://localhost:3000/api/health> answers `"ok":true` with `"database":"ok"`.

A fresh database has no cards. In a second terminal, publish the seven showcase cards, signed by a
throwaway key (`--check` then builds every step once):

```bash
CREATOR_KEY=$(cd apps/web && node -e "console.log(require('viem/accounts').generatePrivateKey())") \
  node apps/web/scripts/seed-showcase.mjs http://localhost:3000 --check
```

**Tests** (all workspaces; with `apps/web/.env` pointing at the database, the Postgres-backed image test
runs too, otherwise it is skipped):

```bash
pnpm -r test
```

On 2026-11-30 this ran 664 tests, all passing: contracts 113, `@jebi/core` 125, `@jebi/ui` 73,
extension 130, web 223 (plus the 3 Postgres-backed image tests, skipped without a database). Production build of the site: `pnpm --filter web build`.

**Extension:**

```bash
cp apps/extension/.env.example apps/extension/.env     # WXT_API_BASE=http://localhost:3000
pnpm --filter extension build                           # writes apps/extension/.output/chrome-mv3
```

Load `apps/extension/.output/chrome-mv3` with **Load unpacked** (step 9). Values in
`apps/extension/.env` are baked in at build time: rebuild and reload after changing them. Set
`WXT_JEBI_NAMES=0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc` to resolve `.jebi` names for MOI. The zip the
site serves is built with `WXT_API_BASE=https://jebi.app` and the other site hosts in
`WXT_EXTRA_HOSTS`; see [docs/extension.md](docs/extension.md).

**Contracts:** `pnpm --filter @jebi/contracts test`. Deploying is not needed to run JEBI; the runbook is
in [contracts/README.md](contracts/README.md).

## Security

- **Testnet only.** Everything runs on GIWA Sepolia with test ETH. Do not send real assets to any address
  in this repository.
- **Reviews done:** internal adversarial reviews of the contracts and of the web app, each with its
  findings and recommended fixes: [docs/audit/contracts-audit.md](docs/audit/contracts-audit.md),
  [docs/audit/web-audit.md](docs/audit/web-audit.md). The fixes landed afterwards, with regression tests
  (`contracts/test/`, `apps/web/test/regression/`); the reports describe the code as it was reviewed.
  These are **not** third-party audits.
- **Not done yet:** an external audit (required before mainnet); moving the admin key behind a multisig
  and a timelock for router and fee changes. Today one admin key owns JebiRouter, JebiRegistry, JebiNames
  (accepted attesters only) and the paymaster; its powers are listed in
  [contracts/README.md](contracts/README.md#trust-model). It cannot take users' funds or creators'
  accrued fees.
- **Abuse limits:** sponsored gas and points have per-wallet and global daily caps; API rate limits;
  card creation requires the creator's signature.
- **Headers:** pages are served with HSTS, `X-Frame-Options: DENY` / `frame-ancestors 'none'`,
  `nosniff`, a referrer policy and a permissions policy (`apps/web/next.config.ts`); API responses add
  `default-src 'none'` (`apps/web/src/lib/cors.ts`).
- Two early demo wallets had their keys shared during development; they are treated as public and own
  only retired contracts ([docs/wallets.md](docs/wallets.md)).

## Roadmap

Live today on testnet: cards on the web and in X, 18 blocks, chain calls, commission router (ETH and
tokens), on-chain registry, sponsored mint, MOI points, the per-block performance dashboard and stats API,
creator earnings with withdrawal on `/points`, the standalone card page with the wallet-app hand-off on
phones, and the API reference at `/guide/api`. Built and tested in code but not yet confirmed with a real
wallet: one-confirmation chain calls (EIP-5792), wallet-driven paymaster sponsorship, the wallet-app deep
links, and the extension on a real X account. Next:

1. **Trust:** curated blocks today → contract owners propose their own blocks (supported by JebiRegistry,
   reviewed by JEBI) → automated pre-screening of submitted contracts.
2. **Surfaces:** the extension is on the [Chrome Web Store][store]; native rendering in GIWA Wallet once it
   launches; messengers (Telegram) and embeds on any site.
3. **Mainnet:** external audit, multisig and timelock, then GIWA mainnet.

## Team

- **James Kim** — business & strategy
- **Chong Lee** — engineering

## License

MIT — see [LICENSE](LICENSE). The vendored eth-infinitism account-abstraction files under
`contracts/contracts/vendor/account-abstraction/` are GPL-3.0, as upstream
([contracts/README.md](contracts/README.md#licences)).
