# HEUNGBU — the browser extension

HEUNGBU uses Chrome MV3 and [WXT](https://wxt.dev). The
[Chrome Web Store](https://chromewebstore.google.com/detail/hdkekfiimllmafcpnabckbdbcelcmpie)
published **1.1.0** on December 9, 2026, then **1.2.0**, which adds the [run badge](#run-badge)
and includes the shared card fee and picture updates. The **1.3.0** build adds:
- the **JEBI Partner** badge (creators JEBI vetted itself, separate from DOJANG) on timeline cards,
  the Cards tab and the Me tab;
- a plain "This card was deleted" state for cards their creator deleted (the API answers 410);
- **Your cards** in the Me tab: the wallet's cards with runs and MOI, and **Delete** (a gasless
  `DeleteCard` signature, then `DELETE /api/blinks/{shortId}` through the worker);
- Compose saying when a card earns no creation bonus (a duplicate of one already paid);
- **Skip bridge →** / **Skip step →** (a small link at the end of the amount presets row) on any
  step of a multi-block card that has a step after it: a runner who already has what the step
  makes (ETH on GIWA, WETH, …) goes straight to the next one. Nothing is sent and the skipped step
  earns no points. Not on the last step or a single-block card; the site's card does the same;
- no "Unverified creator" warning on a JEBI Partner's card (an unlisted block still warns). On X, HEUNGBU provides the following features.

1. **Cards in the timeline.** It finds JEBI card links (`https://jebi.app/b/{shortId}`) in
   tweets and mounts the live card into the tweet, so a call or chain call runs without leaving
   the feed — approvals, network switches, cross-chain stages and MOI points included.
2. **The JEBI toggle on every tweet.** The JEBI tag mark sits at the end of each tweet's action
   bar (after bookmark/share). Clicking it opens a compact menu anchored to that tweet:
   **Send MOI to @author**, **Reply with a card**, **Compose a card**, **Mint this post as an
   NFT**, **View profile**.
3. **The launcher.** A round JEBI button at the bottom right, beside X's own buttons, opens a card-sized panel over X's
   right column with four tabs: **Cards**, **Compose**, **Send** and **Me**.

Off x.com, the toolbar icon carries the [run badge](#run-badge) (1.2.0): the number of new
runs of your cards, and a popup that lists the most recent ones.

## Install

1. Download [`jebi-extension.zip`](https://jebi.app/jebi-extension.zip) (the site serves it
   from `apps/web/public/`).
2. Unzip it. You get a folder named `chrome-mv3` with `manifest.json` inside.
3. Open `chrome://extensions` and switch on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `chrome-mv3` folder.
5. Install [MetaMask](https://metamask.io/download) or [OKX Wallet](https://www.okx.com/web3) if you have not, and get test ETH from a
   faucet (see the [setup guide](https://jebi.app/guide)).
6. Open [x.com](https://x.com) (reload any tab that was already open). Every tweet's action bar
   ends with the JEBI tag icon; the round JEBI button sits at the bottom right; card links in
   the timeline turn into runnable cards.

The zip is built for production: it talks to `https://jebi.app` and recognises links on
`jebi.app`, `www.jebi.app` (which redirects to `jebi.app`), `api.jebi.app` (the API alias of the same
service) and `jebi-app.onrender.com`. The zip committed at `apps/web/public/jebi-extension.zip` was
rebuilt this way (`WXT_API_BASE=https://jebi.app`; checked 2026-11-29). An older zip built for
`www.jebi.app` would depend on the redirect keeping the method of its POST requests, so always ship a
build with the values under "Configuration". To update, replace the folder and press the
reload arrow on the extension's tile in `chrome://extensions`, then reload x.com.

## Layout

```
apps/extension/
├── wxt.config.ts                    manifest: host permissions derived from the env, resources
├── .env.example                     WXT_API_BASE, WXT_EXTRA_HOSTS, WXT_JEBI_NAMES, WXT_FLASHBLOCKS_RPC, WXT_PAYMASTER_SERVICE_URL
├── entrypoints/
│   ├── x.content/                   content script (isolated world)
│   │   ├── index.tsx                timeline scanning, card mounting, per-tweet JEBI icon, boot
│   │   ├── config.ts                baked-in API base, card hosts, site links, the mark as data: URI
│   │   ├── wallet.ts                one wallet store for cards and panel; send, switch, receipts
│   │   ├── runner.tsx               useCardRunner + RunnableCard: the card execution flow
│   │   ├── names.ts                 .jebi name resolution (tip button and Send tab)
│   │   ├── icons.ts                 card icons as data: URLs (X's CSP blocks other image hosts)
│   │   ├── composer.ts              text into X's composer / a tweet's reply composer, clipboard
│   │   ├── theme.ts                 the only colour definitions (CSS custom properties)
│   │   ├── tweet/                   the per-tweet menu: store, TweetMenu (popover), SendMoi, ReplyWithCard
│   │   ├── ui/                      Rail kit: brand (logo), kit (icons, Callout, Select, toasts, skeleton,
│   │   │                            pending strip), css, fonts (Geist via FontFace), WalletPicker
│   │   └── panel/                   launcher + panel: Panel, CardsTab, ComposeTab, SendTab, MeTab
│   ├── keyguard.content.ts          document_start content script: installs the key guard before X's scripts run
│   ├── popup/                       toolbar popup: runs of your cards (Popup, main, style; index.html)
│   ├── injected.ts                  page-world script — the only code that touches window.ethereum
│   └── background.ts                MV3 service worker — every network call, the run badge alarm
├── utils/                           pure logic, unit-tested
│   ├── detect.ts                    link detection primitives
│   ├── hosts.ts                     card hosts from the env, host permissions, share text
│   ├── stages.ts                    stage sequencing, error classes, Send recipient parsing
│   ├── compose.ts                   composer validation, quick starts, earnings, POST body
│   ├── chains.ts                    chain names, wallet params, RPCs, explorers, faucets
│   ├── tweet.ts                     tweet id, MOI amounts/texts, popover placement, JPOST codec
│   ├── wallets.ts                   wallet choice (EIP-6963), capabilities, grouping, call flattening, calls status (EIP-5792), paymaster capability
│   ├── sponsor.ts                   sponsored gas: eligibility, EIP-712 SponsoredCall request, fallback decisions
│   ├── flashblocks.ts               WXT_FLASHBLOCKS_RPC switch and the receipt race
│   ├── picture.ts                   which picture a timeline card shows (preset thumbnail, fetched upload, icon)
│   ├── bridge.ts                    content-script half of the wallet bridge
│   ├── messages.ts                  content-script ↔ background message contract
│   ├── notify.ts                    run badge state: cursor overlap, per-wallet read state, backoff, sender checks
│   ├── keyguard.ts                  keeps X's single-key shortcuts from swallowing typing in JEBI inputs
│   └── moi.ts                       handle → name → address codec
└── test/                            vitest: detect, hosts, stages, compose, tweet, wallets, select, bridge, moi, sponsor, flashblocks, picture, keyguard, notify, popup
```

## Why three worlds

| Piece | World | Can reach | Cannot reach |
| --- | --- | --- | --- |
| `x.content/index.tsx` | Isolated | The X DOM, extension APIs | `window.ethereum`; any origin other than `x.com` (CORS/CSP) |
| `injected.ts` | Page (MAIN) | `window.ethereum` | Extension APIs; the DOM (by choice — it never touches it) |
| `background.ts` | Service worker | Any host in `host_permissions` | The DOM |

The split is forced by the browser, and the two seams it creates are the two protocols below: a
`window.postMessage` bridge to the page world, and `browser.runtime.sendMessage` to the worker.

## Manifest

From [`wxt.config.ts`](../apps/extension/wxt.config.ts):

- **Name** `JEBI — HEUNGBU`, description *"Run, compose and share JEBI cards right in your X
  timeline (GIWA Sepolia)."*
- **`permissions: ['storage', 'alarms']`** — `storage` remembers which wallet (MetaMask, OKX
  Wallet, …) the user chose and keeps the run badge's per-wallet state; `alarms` wakes the worker
  about every five minutes to check for new runs. Neither shows an install warning. Everything
  else is host-scoped. (`alarms` is new in 1.2.0; 1.1.0 has `storage` only.)
- **`action`** with `default_popup: popup.html` and `default_title: HEUNGBU`, written by WXT from
  `entrypoints/popup/`. No `tabs`, `notifications` or `commands`.
- **`host_permissions`** are computed at build time from the same env the content script bakes
  in, so every host whose links are detected is also a host the worker may fetch:

| Host | Why |
| --- | --- |
| `https://x.com/*`, `https://twitter.com/*` | The timeline the content script runs in |
| `https://t.co/*` | Unwrapping X's link redirects |
| `http://localhost/*` | Local dev server, included when configured as a card host |
| `https://{host}/*` for each card host | The `WXT_API_BASE` host plus every `WXT_EXTRA_HOSTS` entry. Production: `jebi.app`, `www.jebi.app`, `api.jebi.app`, `jebi-app.onrender.com` |
| `https://sepolia-rpc.giwa.io/*` | GIWA Sepolia reads: receipts, balances, JebiNames resolution |
| `https://ethereum-sepolia-rpc.publicnode.com/*`, `https://11155111.rpc.thirdweb.com/*` | Ethereum Sepolia reads for L1-side stages (receipts, balances), primary and fallback |
| `https://sepolia-rpc-flashblocks.giwa.io/*` | Only when the build sets `WXT_FLASHBLOCKS_RPC` (both shipped zips do): fast GIWA receipts, display only |

- **`web_accessible_resources`**: `injected.js`, exposed only to `x.com` and `twitter.com`.

Chrome Web Store packages use the production card hosts. See [Chrome Web Store packaging](#chrome-web-store-packaging)
and the [HEUNGBU privacy policy](./extension-privacy.md).

## The detection pipeline

The hard problem: X rewrites every outbound link into a `t.co` redirect and truncates the visible
URL with an ellipsis. Resolving every `t.co` link on a scrolling timeline would be both slow and
rude, so detection is a cascade of cheap checks before any network call.
Primitives: [`utils/detect.ts`](../apps/extension/utils/detect.ts) (tests in
[`test/detect.test.ts`](../apps/extension/test/detect.test.ts) and `test/hosts.test.ts`). Orchestration: `shortIdOf` and
`scanArticle` in the content script.

**Configured hosts** (`HOSTS`, from `cardHosts()` in [`utils/hosts.ts`](../apps/extension/utils/hosts.ts))
are the host of `WXT_API_BASE` followed by each `WXT_EXTRA_HOSTS` entry, normalised to
`host[:port]` and de-duplicated. Entries may be bare hosts or URLs; junk entries are dropped, and a
malformed `WXT_API_BASE` falls back to `localhost:3000`. X shows links without the scheme and
without `www.`; production lists `www.jebi.app` too, because older links and posts use it.

### Step 1 — display-text match

`extractShortId(text, hosts)` looks for `{host}/b/{8 chars}` in the anchor's own text and returns
the id. When it hits, the network is never touched.

The regex is `` `(?<![0-9A-Za-z.-])${escapedHost}/b/([0-9a-z]{8})(?![0-9a-z…])` ``. The negative
lookahead is the whole point: `jebi.app/b/ab12…` could expand to any id beginning `ab12`, so
guessing would mount the wrong card. It refuses both "more id characters follow" (we only captured
a prefix) and "an ellipsis follows" (X truncated it). The lookbehind anchors the host's left edge:
with `jebi.app` configured, `evil-jebi.app/b/ab12cd34` and `notjebi.app/…` never match
(`www.jebi.app` is matched by its own entry).

### Step 2 — truncated-host prefix match

If the text yields no id and the `href` is a `t.co` link, `textMentionsHost(text, hosts)` decides
whether resolving is worth a request:

1. Full-host substring match → yes.
2. Otherwise, if the text contains `…`, take everything before it, strip any `https?://`, and
   accept when that prefix is **at least 10 characters** and is a prefix of a configured host.

The 10-character floor exists so short, ambiguous prefixes cannot trigger `t.co` resolution on
unrelated links. A long tunnel host truncated to `fish-surrounded-anybody-w…` matches; `fish-surr…`
does not.

### Step 3 — article-level host mention

Tweets whose URL X absorbed into a link-preview card have **no anchor carrying the host in its own
text**. But the preview card's own "From: host" line still puts the host somewhere in the
`<article>`. `scanArticle` computes `textMentionsHost(article.textContent, HOSTS)` once per article
and passes it into `shortIdOf`, which accepts it as sufficient grounds to resolve the redirect.

### Step 4 — t.co resolution, with the HTML-shim fallback

`resolveTcoOnce` de-duplicates through a module-level `Map`, then asks the background worker to
`fetch(url, { redirect: 'follow' })` and report `res.url`.

t.co does not always answer with an HTTP redirect. For browser-shaped user agents it can return
**200 with an HTML shim** — a `<meta http-equiv="refresh">` plus a `location.replace(...)` script —
in which case `res.url` is still a `t.co` URL. The worker detects that and digs the target out of
the body:

```ts
// apps/extension/entrypoints/background.ts
if (/^https?:\/\/t\.co\//.test(finalUrl)) {
  const html = await res.text();
  const viaScript = html.match(/location\.replace\("([^"]+)"\)/);
  const viaMeta = html.match(/URL=([^"'>\s]+)/i);
  const target = viaScript?.[1] ?? viaMeta?.[1];
  if (target) finalUrl = target.replace(/\\\//g, '/');
}
```

The `\/` unescaping matters because the JavaScript string literal in the shim escapes its slashes.
The recovered URL then goes back through `extractShortId`; a non-JEBI target is logged and ignored.

### Scanning and virtualization

`main()` scans every `<article>` present at `document_idle`, then installs a `MutationObserver` on
`document.body` with `{ childList: true, subtree: true }` that never disconnects — the timeline
streams forever. For each added node it collects both the articles inside it *and* the enclosing
`<article>`, because X fills a tweet in progressively and the link can land after the article was
already scanned.

**`injectionSurvives` is the load-bearing function here.** X virtualizes the timeline by *reusing*
an `<article>` element and re-rendering its children — which destroys any card or button we
injected, while leaving our `dataset` flag behind on the element:

```ts
// apps/extension/entrypoints/x.content/index.tsx
function injectionSurvives(node: Element | null | undefined): boolean {
  if (node?.isConnected) return true;
  node?.remove();
  return false;
}
```

A flag is trusted only while the node it marked is still in the document. Both `scanArticle`
(checking `[data-jebi-bak]`) and `injectTweetIcon` (checking `[data-jebi-tweet-btn]`) clear their flag and
re-inject when it fails. The detached leftover is removed on the way out so a reattached subtree
cannot double up. Without this, scrolling away from a tweet and back would leave it permanently
bare.

Two more guards: a `scanning` `WeakSet` prevents a double mount while an `await` on t.co is in
flight, and `scanArticle` re-checks `dataset.jebiMounted` after every await because those awaits
can interleave.

## Mounting: Shadow DOM and event containment

`createCardHost()` builds every card island:

```ts
const shadow = host.attachShadow({ mode: 'open' });
for (const type of CONTAINED_EVENTS) host.addEventListener(type, (e) => e.stopPropagation());
```

**Shadow DOM** keeps X's stylesheet out and the card's own CSS in. The card's styles come from
`packages/ui/src/styles.ts` as an inline `<style>` string with an `all: initial` reset — no
external stylesheet, no Tailwind, nothing that could leak either direction. Each shadow root also
gets the theme tokens (`entrypoints/x.content/theme.ts`), which set the shared card's
`--jebi-card-*` custom properties to the JEBI dark palette, plus the CSS for in-card notices.

**Theme tokens.** Every colour and motion value the extension uses on x.com — timeline cards,
the tweet menu, the launcher, the panel, toasts — is a custom property declared once in `TOKENS`
in `theme.ts`: the dark set of the "Rail" design system (`design/tokens.css`; ink `#0B0A08`,
cream `#F5F2EA`, amber `#F0AE3C`, seal `#CF4A33`, three surface steps, the 9% hairline, easing
`cubic-bezier(.22, 1, .36, 1)`, 120/220 ms). Swapping the palette is an edit to that one block.

**Pictures and icons under X's CSP.** x.com only allows images from its own CDNs and `data:`. The
rules are in [images.md](./images.md); the extension side is `utils/picture.ts` `timelinePicture()`:

- a **preset** icon (`{JEBI origin}/img/cards/{name}.jpg`) maps to the thumbnail embedded in
  `@jebi/ui` (`packages/ui/src/thumbs.ts`), so it needs no request;
- an **upload** (`{JEBI origin}/api/images/{id}`) is fetched by the worker (`icon` message, image
  types only, 512 KB cap) and becomes the card's full-bleed `picture` as a `data:` URL; until it
  arrives, or when it was taken down, the call-type thumbnail shows;
- any other icon URL (older cards) is fetched the same way and shown as the small creator icon;
  anything the worker cannot fetch shows the JEBI mark instead of a broken image.

The JEBI origins are the card hosts (`IMAGE_ORIGINS`, from `WXT_API_BASE` and `WXT_EXTRA_HOSTS`)
plus `jebi.app`, `www.jebi.app`, `api.jebi.app` and `jebi-app.onrender.com`. Panel rows use the same thumbnails.

**Event containment** stops twelve event types at the host:
`click`, `auxclick`, `dblclick`, `mousedown`, `mouseup`, `pointerdown`, `pointerup`, `touchstart`,
`touchend`, `keydown`, `keyup`, `keypress`. Both halves are necessary — clicks would otherwise
bubble into X's tweet-level "open this post" handler and navigate away mid-flow, and keystrokes in
the card's inputs would trigger X's single-letter shortcuts (`l` = like, `r` = reply).

**Key guard** ([`utils/keyguard.ts`](../apps/extension/utils/keyguard.ts), installed by
[`entrypoints/keyguard.content.ts`](../apps/extension/entrypoints/keyguard.content.ts) at
`document_start`). Stopping keys at the host is not enough for listeners X registers in the
**capture** phase on `window` or `document`: they run before the event reaches the host and see it
retargeted to the host `<div>`, so X's "is the user typing?" test fails and a shortcut such as `.`,
`j`/`k` or `l` can cancel the keystroke. The guard is a capture listener on `window`, installed
before X's own scripts so it is first in line. For a printable key without Ctrl/Meta whose real
target (`composedPath()[0]`) is an editable field inside a JEBI island (`data-jebi-island`), it stops
the event there; the default action is not cancelled, so the character is still inserted. Our own
handlers inside the shadow root get an identical copy dispatched with `composed: false`. Escape, Tab,
Enter, arrows and modified shortcuts are left alone.

**Placement.** The card is inserted after the tweet's text block
(`[data-testid="tweetText"]`), or after the link-preview card (`[data-testid="card.wrapper"]`) when
X absorbed the URL into one, falling back to appending to the `<article>`. Appending straight to
the article can land outside the padded column and overlap the tweet. X's own preview card for
*our* link is then hidden (`display: none`) — matched either by containing the anchor or by
mentioning one of our hosts — since our card replaces it.

## Design system ("Rail")

The extension follows `design/README.md`, like the site:

- **Logo.** The extension icons (`public/icon/*.png`) are the PNGs from `design/logo/png`
  (`favicon-16/32/48`, `icon-96/128`). `ui/brand.tsx` holds the logo geometry verbatim: the square
  mark (also `MARK_DATA_URI` in `config.ts`), the bare cream tag with its seed (the round launcher),
  the dark lockup with the outlined wordmark (the panel header), and a one-colour tag with the seed
  cut out for X's action bar (it greys like X's own icons and lightens on hover; never amber).
- **Type.** Geist and Geist Mono (OFL, `design/fonts`) ship in `public/fonts` with their licence
  (`OFL.txt`) as web-accessible resources. Chrome ignores `@font-face` inside a shadow root, and
  x.com's CSP limits `font-src` to `'self'`, `*.twimg.com` and `data:`. So `ui/fonts.ts` reads the
  two woff2 files from the extension and registers them with the **FontFace API from bytes**
  (`new FontFace(family, arrayBuffer)` then `document.fonts.add`). The faces join the document's
  font set, which shadow roots use, and the page never fetches a font URL, so `font-src` does not
  apply. Verified under a fixture with X's `font-src`: `document.fonts.check('600 16px Geist')` is
  true and the card title computes to Geist. Mono is used only for figures (amounts, addresses,
  hashes, step numbers).
- **Components** (`ui/kit.tsx`, styles in `ui/css.ts`, ported from the site's `_components/ui`):
  the icon set; **Callout** (icon and words for every notice: help, cross-chain waits, errors,
  wallet guidance); **Select**, the designed listbox that replaces every native `<select>` and opens
  upward when the scrolling panel has no room below it
  (Enter/Space/arrows open; arrows, Home/End, PageUp/PageDown and type-ahead move; Enter/Space
  choose; Esc closes only the listbox; focus returns to the trigger); **toasts** in their own shadow
  root (copied, published, sent, minted, `+N MOI`); **skeleton rows** while cards, blocks and points
  load; the **pending strip** (spinner, "Waiting for …", short hash linking to the explorer) while a
  run, transfer or mint confirms.
- **Finish.** Flat surfaces with hairline rings, no drop shadows; sentence case; meta as one muted
  line with middots, never pills; amber only for the card's button and points (`+10 MOI`), page
  buttons off-white or quiet; hover, press and focus-visible states on every control; open/close
  motion on the tweet menu and the panel and rows rising in, with the design's easing and
  durations. `prefers-reduced-motion: reduce` collapses every animation and transition (checked in
  the verification run).
- **The call card** in the timeline is the shared `BakCard` (compact variant) with `openHref` (the
  open button at the top right goes to `{API_BASE}/b/{id}`) and `points` (the success row shows
  `+N MOI` once the claim is credited), plus the stage list, trust and commission. Steps that have
  not run read *Verified block* without a check mark; only finished steps read *Done* with the
  check (`packages/ui`, one additive change, covered by its tests).
- **Wording.** The network is GIWA Sepolia; no demo, tester or testnet framing in the UI. An
  unverified creator reads *Unverified creator. Review before you sign.*

## The wallet bridge

Wallet providers live in the page world; the content script cannot see them. Every wallet
operation crosses a `window.postMessage` bridge with a request/response pair.

**Protocol** ([`utils/bridge.ts`](../apps/extension/utils/bridge.ts)):

| Direction | `source` | Shape |
| --- | --- | --- |
| Content → page | `jebi-bridge-req` | `{ source, id, method, params }` |
| Page → content | `jebi-bridge-res` | `{ source, id, ok: true, result }` or `{ source, id, ok: false, error: { code?, message } }` |
| Page → content | `jebi-bridge-evt` | `{ source, event: 'accountsChanged' \| 'chainChanged', payload }` — events **from the chosen wallet only** (the page script unsubscribes from the previous one when the choice changes), so the panel and cards follow account and network changes |

`id` is a monotonic counter; each response is routed back to its own promise, so concurrent calls
cannot cross wires (tested). Default timeout is **120 seconds** — a wallet popup can legitimately
sit unanswered for a long time. Failures reject with `BridgeError`, which carries the EIP-1193
`code` so `4001` survives the hop.

The listener ignores any message whose `ev.source` is set and is not `window`, so an ad iframe
cannot answer on the wallet's behalf. (jsdom leaves `source` null, hence the conditional.)

**Methods** ([`entrypoints/injected.ts`](../apps/extension/entrypoints/injected.ts)):

| Method | Params | Does |
| --- | --- | --- |
| `wallets` | — | The installed wallets as `{ id, name, icon, rdns, kind }` (MetaMask first, then OKX Wallet), without prompting |
| `choose` | `{ id }` | Makes that wallet the one every request goes to |
| `detect` | — | `{ any: boolean }` |
| `connect` | — | `eth_requestAccounts`, returns the first account. Throws `No account was shared by the wallet.` if empty. |
| `accounts` | — | `eth_accounts[0]` or `null` — "already connected?" without a prompt |
| `chainId` | — | The wallet's current chain as a number |
| `switchChain` | `{ chainId }` | No-op if already there; else `wallet_switchEthereumChain`, and on `4902` (chain unknown) `wallet_addEthereumChain` with the chain's parameters (GIWA Sepolia), which also switches |
| `ensureChain` | — | `switchChain` to GIWA Sepolia (kept for older callers) |
| `sendTx` | `{ to, data, value, chainId? }` | Reads `eth_accounts` for `from` (throws `Wallet is locked.` if empty), **switches to `chainId` first** (default 91342) so a user who changed network mid-flow cannot send on the wrong chain, converts the decimal-wei `value` to hex and calls `eth_sendTransaction`. Returns the hash. |
| `read` | `{ method, params }` | Read-only passthrough limited to `eth_chainId`, `eth_accounts`, `eth_getBalance`, `eth_getTransactionReceipt` (receipt fallback when the public RPC fails) |
| `disconnect` | — | `wallet_revokePermissions` for `eth_accounts` (MetaMask); ignored by wallets without it |
| `capabilities` | `{ account, chainId }` | `wallet_getCapabilities(account, [chainId])` (EIP-5792) |
| `sendCalls` | `{ chainId, request }` | Switches to `chainId`, then `wallet_sendCalls(request)`; returns the batch id |
| `callsStatus` | `{ id }` | `wallet_getCallsStatus(id)` |
| `signTypedData` | `{ account, json, chainId }` | Switches to `chainId` (MetaMask refuses typed data whose domain chain is not the active one), then `eth_signTypedData_v4(account, json)`. Returns the signature. Used by the sponsored path (`SponsoredCall`) and by Compose's publish (`PublishCard`); never sends a transaction |

Errors `-32050` (no wallet installed) and `-32051` (several installed, none chosen) come back like
EIP-1193 errors; the content script answers the second with the wallet picker.

**Wallet choice: MetaMask and OKX Wallet.** The page script discovers wallets over EIP-6963: it
listens for `eip6963:announceProvider`, dispatches `eip6963:requestProvider` at load and again
whenever it lists wallets (catching wallets that registered late), and keeps each announced
provider with its `uuid`, `name`, `icon` (data URIs only) and `rdns`. The rdns is the stable id
(uuids change per page load). MetaMask (`io.metamask`, `io.metamask.flask`) and OKX Wallet
(`com.okex.wallet`) are named explicitly and listed first. When **nothing** is announced (older
wallets), `window.okxwallet` and then `window.ethereum` are listed as fallbacks (`legacy:okx`,
`legacy:ethereum`, named from their `isOkxWallet`/`isMetaMask` flags); as soon as a real
announcement arrives the fallbacks are dropped, so a wallet is never listed twice.

Which wallet is used (`utils/wallets.ts` `resolveChoice`, unit-tested): the remembered one if it is
still installed, else the only one; with several and no remembered choice, the next
*Connect wallet* — on a timeline card, in the tweet menu, the panel or Compose's *Use my wallet* —
opens the **wallet picker** (`ui/WalletPicker.tsx`: a small dialog in its own shadow root,
MetaMask first, keyboard-first: arrows, Home/End, Enter, Esc). The choice is saved in
`browser.storage.local` (`jebi.wallet`), so it holds across reloads and tabs; *Change wallet* in
the Me tab opens the picker again and connects with the new wallet. With no wallet at all every
entry point shows install links for both: https://metamask.io/download and
https://www.okx.com/web3.

**Routing.** Every request — accounts, chain switch and add, `eth_sendTransaction`, reads,
`wallet_getCapabilities`, `wallet_sendCalls`, `wallet_getCallsStatus` — goes to the chosen
provider only, and account/chain events are subscribed on that provider only. The verification
run proves it by logging which mock wallet received each request.

The page script is loaded by injecting a `<script src="{runtime.getURL('/injected.js')}">`, which
removes itself on load and resolves a `pageScriptReady` promise. Every card awaits that promise
before its first wallet call; `false` surfaces as `Wallet bridge failed to load. Reload the page.`

## Background worker messages

[`utils/messages.ts`](../apps/extension/utils/messages.ts) defines the contract; the worker
implements it. **Handlers never throw across the message boundary** — every failure comes back as
`{ error: string }`, which `isBackgroundError` narrows.

| Kind | Request | Response | Notes |
| --- | --- | --- | --- |
| `resolve-tco` | `{ url }` | `{ finalUrl }` | Follows the redirect, with the HTML-shim fallback above |
| `call-get` | `{ shortId, qs? }` | `CallGetResponse` | `GET {API_BASE}/api/calls/{shortId}{qs}`. `qs` carries stage selection, e.g. `?stage=1` |
| `call-post` | `{ shortId, qs, account }` | `CallPostResponse` | `POST` with `{ account }` as the body; returns `transaction`, optional `approvals[]`, `next`, `commission` |
| `api` | `{ method, path, body? }` | `{ status, ok, body }` | Any `/api/...` path on `API_BASE` (cards, registry, blinks, points, points/claim). Never throws on HTTP errors, so a `409` from the points claim can be retried. Paths outside `/api/` are refused. |
| `rpc` | `{ method, params, chainId?, fast? }` | the JSON-RPC `result` | GIWA Sepolia by default, Ethereum Sepolia with `chainId: 11155111` (two public RPCs, tried in order). `result` may legitimately be `null` while a transaction is pending. `fast: true` (GIWA only) asks the `WXT_FLASHBLOCKS_RPC` endpoint instead, and errors when the build has none |
| `icon` | `{ url }` | `{ dataUrl }` | A card icon as a `data:` URL (images only, 512 KB cap) |
| `wallet-seen` | `{ account }` | `null` | Run badge: the wallet connected on x.com. Accepted only from a content script in an x.com / twitter.com top frame |
| `notify-status` | — | `{ showPinHint }` | Run badge: whether the Me tab shows the one-time pin hint. x.com only |
| `notify-pin-dismiss` | — | `null` | The pin hint was dismissed. x.com only |
| `notify-refresh`, `notify-mark-read`, `notify-stop`, `notify-start` | — | `null` | Popup only (`sender.url` must be the extension's `popup.html`, with no tab) |

`callFetch` surfaces the calls API's own `{ error }` message on a non-2xx, falling back to
`Request failed ({status})`. RPC-level errors become `body.error.message`.

Only the **query string** crosses the boundary for `call-get`/`call-post`; the worker rebuilds the
full URL from `API_BASE`. So a stage's absolute `next.href` is reduced with `searchOf` (via
`new URL(href).search`) before the hop.

**Orphaned content scripts.** Reloading or updating the extension kills the runtime binding of
content scripts already running in open tabs, and `sendMessage` then throws an opaque `TypeError`.
`send()` checks `browser?.runtime?.id` first and pattern-matches the message otherwise, turning
both into `HEUNGBU was updated — refresh this page to reconnect.`

**Receipt polling.** MV3 workers have no `waitForTransactionReceipt`, so the content script polls
`eth_getTransactionReceipt` **on the chain the transaction was sent on**, every **2.5 seconds, up
to 72 times** (three minutes — Sepolia blocks are 12 s). When the public RPC fails and the wallet
is on that chain, the receipt is asked from the wallet itself (`read`). A transient failure
`continue`s rather than aborting — the transaction is already broadcast. Outcomes are `success`
(`status === '0x1'`), `reverted`, or `timeout`.

**Flashblocks (optional, `WXT_FLASHBLOCKS_RPC`).** The extension's mirror of the site's
`NEXT_PUBLIC_FLASHBLOCKS_RPC` (`apps/web/src/app/_lib/flashblocks.ts`). When the build sets it, a
GIWA receipt wait also polls that endpoint every 250 ms (for up to a minute) and the first receipt
from either source decides what the card shows (`utils/flashblocks.ts` `raceReceipt`, unit-tested;
a Flashblocks timeout or error never decides — the canonical wait does). Display only: points are
still claimed against the server's canonical RPC, with the usual `409` retries. Unset → nothing
changes and no extra host permission is requested.

## Run badge

Introduced in **1.2.0**, the toolbar badge counts new runs of the cards you created.
State and logic live in [`utils/notify.ts`](../apps/extension/utils/notify.ts) (pure, unit-tested in
`test/notify.test.ts`); the worker glue is in `background.ts`; the popup is
[`entrypoints/popup/`](../apps/extension/entrypoints/popup/).

**Which wallet.** `wallet.ts` sends `wallet-seen` whenever the connected account changes (connect,
the silent refresh on load, and `accountsChanged`). The worker ignores it when it is already the
current account or notifications are stopped; otherwise that account becomes current and, if its
last successful check is over a minute old **and no account was fetched in the last minute**, it is
checked at once. Read state is kept **per account**, for three accounts, so switching A → B → A
loses nothing and disconnecting forgets nothing. Because the address can be forged (below), at
most **3 switches per minute** are accepted (more are ignored, so the current account stays), and
eviction drops accounts never checked, then accounts with nothing unread, before the oldest: a
storm of fake addresses cannot poll without limit or wipe the real account's unread runs.

**Trust.** The worker accepts `wallet-seen` only from a content script in the top frame of
`https://x.com` or `https://twitter.com` (`sender.frameId === 0`, `sender.origin`), and popup
messages only from its own `popup.html`. That proves where a message came from, not that the
address is real: the content script learns it from page-world `postMessage` events, which any
script on x.com can forge. The worst case is a badge that counts another address's public runs.

**Polling.** An alarm named `jebi-notify` fires every 5 minutes. Its presence is checked at the top
level of the worker and in `onStartup` / `onInstalled` (Chrome may clear alarms on restart and
clears them on update). One tick for the current account:

1. Skip when stopped or while a backoff runs.
2. `GET /api/points/runs?account=&limit=50` with `since` = newest `createdAt` seen − **120 s**, or
   `after` when the previous tick stopped mid-way; at most 3 pages per tick.
3. Runs already in `seen` (tx hashes inside the 120 s window) are dropped; each new one adds 1 to
   `unread` and goes to the top of the list (30 kept). A brand-new account's first page is stored
   as read.

The poll slot is claimed inside the storage queue (`lastPollAt`), the fetch runs outside it with a
10 s timeout (`AbortSignal.timeout`), and the result is merged back in the queue, so a slow server
never blocks Mark all as read or Stop; a Mark all as read during a fetch keeps only that fetch's
new runs unread.

Claims can commit out of `createdAt` order (the time is fixed before the ledger lock is taken, and
instances' clocks differ), so the overlap re-fetch plus dedupe by tx hash is what keeps a late
commit from being lost. A commit later than 120 s behind the newest run seen would be missed.

**Backoff.** On a failure the next try waits 5 min × 2^failures, capped at 60 min, ±20 % jitter,
never under 5 min (so a `404` before the endpoint is deployed costs one request per 5 min at most).
A `429` or `503` follows `Retry-After` plus up to 20 % jitter. A `400` with `invalid account` drops
that account's entry; any other `400` clears the paging cursor and backs off. Errors never change
the badge. State writes that change nothing are skipped.

**Badge.** Redrawn after every state write and on `onStartup` / `onInstalled` / worker start (Chrome
does not keep badge text across restarts or updates): `''` at 0, `1`–`99`, then `99+`, amber on ink
(`BADGE_BG` / `BADGE_TEXT` in `theme.ts`, plain hex because the badge API takes no CSS colours).
The title says how many runs are new, asks for a wallet when there is none, and is just *HEUNGBU*
when stopped.

**Popup.** 360 px wide, dark, built from the theme tokens and the shared kit (`Callout`, skeleton
rows, the 16 px stroke icons). States: no wallet yet (*Open x.com*), loading, empty (*No runs of your cards in the last 30
days.*), the list
(*Most recent runs*, each row linking to the card page, `+N MOI` as the API reports it or *No
MOI*, a *creation bonus* tag when the run paid it), a callout above the list when any shown run paid no MOI, an
error line that keeps the stale list, and stopped. **Opening the popup marks nothing read**; only
**Mark all as read** clears the count. **Stop notifications** stays off, whatever wallet connects,
until **Turn on**.

**Pin hint.** Chrome hides unpinned extensions and cannot pin one by API. When there are unread
runs, `action.getUserSettings().isOnToolbar` is false and the hint was never dismissed, the Me tab
shows a one-time callout: *Pin HEUNGBU to see new runs of your cards on the toolbar.*

**Firefox.** The WXT Firefox build is MV2 (`browser_action`); alarms and badge APIs exist there,
`getUserSettings` does not, so there is no pin hint. Built but untested for this feature.

**Release.** Build the ZIP with the production environment and confirm that its manifest has
version 1.2.0, the `alarms` permission, and a toolbar popup. Test the badge and the popup on X
with a connected test wallet. The store justification for `alarms` is that HEUNGBU checks JEBI
about every five minutes for new verified runs of the user's cards and updates the toolbar badge.
Keep the [privacy policy](extension-privacy.md) linked in the store listing.

## Running a card

`useCardRunner` in [`entrypoints/x.content/runner.tsx`](../apps/extension/entrypoints/x.content/runner.tsx)
is the extension's port of the site's `apps/web/src/app/_components/useCardRunner.ts`; the pure
parts live in [`utils/stages.ts`](../apps/extension/utils/stages.ts) and
[`utils/wallets.ts`](../apps/extension/utils/wallets.ts) and are unit-tested. The same runner drives
timeline cards and cards opened in the panel. One press of the card's button:

1. **Wallet.** Not connected → the button reads *Connect wallet*; pressing it connects (asking
   which wallet first when there is a choice) and stops, so the wallet never prompts twice in a
   row unasked. No wallet → an inline note with install links for MetaMask and OKX Wallet and the
   *Setup guide* (`{API_BASE}/guide`).
2. **Network.** The stage's chain is `meta.chainId` (91342 GIWA Sepolia, or 11155111 Ethereum
   Sepolia for an L1-side stage such as the GIWA bridge deposit). The wallet is switched, adding
   GIWA Sepolia on `4902`. A refused switch resets quietly; any other failure shows *Switch your
   wallet to …*.
3. **Build.** `POST /api/calls/{id}?{stage, user params}` with `{ account }` returns
   `transaction`, optional `approvals[]`, `commission`, `review` and `next`. While the step is
   executing or pending, the card shows `review.summary` (the server's plain-words description of what
   the wallet will ask) in a note, as the site does (`x.content/runner.tsx`, `data-testid="approve-review"`).
4. **Balance.** The native balance on the transaction's chain is read through the public RPC; an
   empty or short balance shows *Not enough ETH on …* with faucet links. After a cross-chain stage
   the wording says the bridged funds may still be on their way.
5. **Send.** Each approval is sent and **confirmed** in order, then the call itself; every send
   carries its `chainId`, and each receipt is awaited on that chain. (With a batching wallet the
   approvals and the call go in one confirmation instead; see below.)
6. **Points.** After the call confirms, `POST /api/points/claim`, retried on `409` with a growing
   back-off, six attempts. The success row shows `+N MOI` and a toast says so.
7. **Advance.** With `next`, the success state offers *Continue*, which loads the next stage
   (`GET ?stage=i`) into the same card, with the 1–3 minute notices around a cross-chain stage.

### Sponsored gas ("Gas free · sponsored")

When the server runs a relayer (`JEBI_RELAYER_KEY`, see [registry.md](./registry.md)) it marks
sponsorable steps in the card metadata (`stages[i].sponsorable`, GIWA Sepolia only — e.g.
`jebi.nft.mint`). For such a step, once a wallet is connected, the runner asks
`GET /api/sponsor/eligibility?account=&shortId=&stage=` (through the worker's `api` message). The
pure parts are [`utils/sponsor.ts`](../apps/extension/utils/sponsor.ts), unit-tested.

- **Display.** The step is shown sponsored when it is sponsorable, the answer is
  `{ eligible: true, call: { target, dataHash, salt } }`, sponsorship has not been turned off for this card
  (below), and the card is not offering a one-confirmation batch (that path pays as usual) —
  `shouldSponsor`, the site's rule. The capsule then reads **Gas free · sponsored**, the same in the
  timeline and in the panel preview, and the shared card hides the commission line (its `sponsored`
  prop; nothing is sent, so there is nothing to take a commission on).
- **Press.** (1) a fresh eligibility answer with the step's inputs (they change the calldata);
  (2) the EIP-712 `SponsoredCall` is built by `@jebi/core`'s `sponsoredCallTypedData` — the same
  builder the site and the server use — with a random 64-bit nonce and a deadline ten minutes ahead,
  serialised exactly as wagmi/viem send it (`EIP712Domain` added, integers as decimal strings) and
  signed with `eth_signTypedData_v4` by the chosen wallet; (3) `POST /api/sponsor { shortId, stage,
  account, nonce, deadline, signature, params }`; (4) the returned `txHash` follows the normal
  pending → receipt → `POST /api/points/claim` (with `[stage]` on a chain call) → success/next flow.
  **No transaction prompt appears on this path**: the wallet only sees a signature request.
  Domain `{ name: 'JEBI', version: '2', chainId: 91342, verifyingContract: <JebiRouter>, salt }`,
  where `salt` comes from the eligibility answer (`call.salt`, the deployment salt
  `keccak256("JEBI sponsored call " + origin)`) and the request is refused without it; type
  `SponsoredCall(string card,uint256 stage,address account,address target,bytes32 dataHash,uint256 nonce,uint256 deadline)`.
  `test/sponsor.test.ts` pins the domain, the type hash and a fixed digest, and checks the typed
  data, body and eligibility URL are identical to the site's own `sponsor-client.ts` for the same
  inputs.
- **Fallbacks** (sponsorship is then off for that card, so the capsule shows the normal cost again):
  - not eligible (no Dojang, daily cap, relayer low on gas, or no answer) → never shown as
    sponsored; the press runs the normal paid path;
  - the wallet cannot sign typed data (any signing error except a user rejection) → the same press
    continues on the normal paid path, as on the site;
  - the user rejects the signature (`4001`) → the card resets quietly and stays sponsored;
  - the server answers *Sponsorship is paused…* (`503`, or that message) after the signature →
    nothing was sent; the card shows *Sponsorship is paused — {reason}. Nothing was sent. Press the
    button again to pay the gas yourself.* and the next press runs paid (no transaction prompt
    appears unannounced);
  - any other server error → the error with Retry, and the retry pays as usual.

### One confirmation for chain calls (EIP-5792)

GIWA Sepolia has EIP-7702, so wallets that support EIP-5792 can run several calls as one atomic
transaction. After connecting, the runner asks the chosen wallet `wallet_getCapabilities(account,
[stage chain])`. Batching is available when that chain's entry reports `atomic.status` `"supported"`
or `"ready"` (EIP-5792 v2) or the draft flag `atomicBatch.supported === true`; an error, another
chain or anything else means no (`supportsAtomicBatch`). The answer is cached per wallet, account
and chain.

- **Grouping** (`batchGroup`): the current stage and every following stage on the same chain, up to
  the first stage on another chain. A stage on another chain still runs alone — e.g. *bridge from
  Sepolia → wrap → buy* runs the bridge by itself, then (after the 1–3 minute wait) the two GIWA
  stages in one confirmation.
- **The card.** With 2+ stages in the group the runner passes the shared card's `batch` prop: the
  button reads **Run all N steps**, the line under it **One confirmation in {wallet name}**, and
  every step's inputs are collected up front (the runner fetches each grouped stage's metadata with
  `GET ?stage=i` for its parameters).
- **Sending.** Each grouped stage's payload comes from the existing `POST /api/calls/{id}?stage=i`;
  `approvals` then `transaction` of every stage, in order, are flattened into `calls`
  (`flattenCalls`, values as hex) and sent as `wallet_sendCalls { version: "2.0.0", from, chainId,
  atomicRequired: true, calls }`. The balance check covers the whole batch. `wallet_getCallsStatus`
  is polled every 1.5 s (three minutes at most) to a final state (`readCallsStatus`: v2 codes
  1xx pending, 200 confirmed, ≥400 failed; draft `PENDING`/`CONFIRMED`); the tx hash is the last
  receipt's. The card shows *N steps done* and every batched step as done.
- **Points.** `POST /api/points/claim { shortId, txHash, stage, stages }` — `stages` for the
  smart-account batch check (`verifyBatchExecution`, see [registry.md](./registry.md)), `stage` for
  the API's single-stage fallback when the transaction turns out to be an ordinary call. A `400` on
  that body is retried once in the single-stage form, so an API without batch claims still credits
  the first stage.
- **A single stage with approvals** (e.g. approve + deposit) also goes in one confirmation when the
  wallet batches.
- **Fallback.** If `wallet_sendCalls` is turned down before anything is submitted (`4200`,
  `-32601`, `-32602`, `4100`, EIP-5792 `57xx`, or an "unsupported" message: `isBatchUnavailable`),
  the same press continues step by step from the current stage and batching stays off for that
  card. A user rejection (`4001`) resets the card silently. A batch that fails after submission
  shows the error with Retry.
- **Paymaster (optional, `WXT_PAYMASTER_SERVICE_URL`).** The site's decision, mirrored
  (`paymasterServiceFor`, unit-tested against the site's own function): when the build sets an
  http(s) URL **and** the wallet's capabilities advertise `paymasterService.supported` on the chain,
  `wallet_sendCalls` carries `capabilities: { paymasterService: { url } }`. Off when unset. The
  paymaster endpoint itself is on (server side), but no wallet advertises `paymasterService` on
  91342 or sends the ERC-7677 `context: { card, stage }` it requires, so the site leaves
  `NEXT_PUBLIC_PAYMASTER_SERVICE_URL` unset and the shipped zips do not set this either.
- **Tweet menu.** *Send MOI* and *Mint this post* are single transactions with no approval, so
  they never batch.

### Token-routed stages (JebiRouter `routeToken`)

A stage whose block has a token route (e.g. `giwater.earn.deposit` in USDC, `sae.launchpad.buy` in
tETH, `ammora.curve.buy` in WETH on a listed curve) comes back from `POST /api/calls/{id}` as an
approval of the JebiRouter (`0x7E05…6f65`) for amount + commission and a `routeToken` call on the
router. ETH stages that route (`jebi.eth.transfer`, `jebi.nft.mint`) are a single `pay` / `route`
call with the commission included in `value`. A typed amount is the total the runner spends: the
server picks the routed amount so that amount + commission fits within it (`commission.inclusive`).
The runner sends the step through `runStepSends` (`packages/core/src/txflow.ts`, shared with the
site): an approval the current allowance already covers is skipped; after an approval it waits for
the receipt and then polls the allowance through the worker's RPC (up to 20 s); it estimates the
router call's gas through that RPC, adds 25% and passes it as `gas`; a "gas limit too high" refusal
becomes a plain message asking to retry. (With a batching wallet both go in one confirmation.) The
card's commission line names the token — *A 1% JEBI commission is included in the USDC amount,
shared with the card creator.* (`meta.commission.symbol`).

The card is the shared `BakCard` (direction "A · Full bleed") in its compact variant, with
`showTrust`, `showCommission`, `openHref`, `points`, `batch`/`onExecuteBatch`, `notice` (the help
above), `txUrl`, `picture` (above) and `getBalance`.

**The amount figure.** A stage whose input is an amount shows it as the card's large figure with its
unit, three presets, *Max* and the connected wallet's **Balance** (`packages/ui/src/amount.ts`, the
same logic as the site). The runner's `getBalance` reads native ETH or the approved/routed ERC-20
(`balanceOf`) on the stage's chain through the worker's `rpc` message; an unknown balance hides the
line and never blocks the run. *Max* leaves a gas margin for ETH; the commission is included in the
typed amount, so nothing more is backed out. Only the first stage of a chain call shows a real
balance. The button reads *Enter an amount ↑* when empty (a press focuses the field instead of
running), *Check your name ↑* when a text input breaks its rule (checked inline from the parameter's
`pattern` / `minLength` / `maxLength` / `hint`; lowercase is applied when the pattern has no
capitals), and *Not enough {unit}* when the balance is short; its capsule shows the typed amount,
which is the total spent. In the feed and the panel a chain call shows the card's segmented progress, not
the dense stage list (that is the card page's detail view). In the 380 px panel and the tweet menu
the title is set at 19 px and clamped to two lines (`NOTICE_CSS` in `theme.ts`).

## The JEBI toggle on every tweet

[`entrypoints/x.content/tweet/`](../apps/extension/entrypoints/x.content/tweet/) plus
`injectTweetIcon` in `index.tsx`.

**The icon.** `injectTweetIcon` appends a button with the JEBI tag mark (inline SVG in X's icon
grey, lighter on hover with a faint round wash, like X's own icons; no emoji) as the **last item of every tweet's `[role="group"]` action bar**,
after bookmark/share. It needs no network until it is pressed. Its click handler stops propagation
and prevents the default (the whole tweet is clickable), and keys on it never reach X's shortcuts.
`aria-haspopup="dialog"` and `aria-expanded` follow the menu. Virtualization is handled the same
way as for cards (`injectionSurvives` on `[data-jebi-tweet-btn]`).

**The menu.** One popover host per page (`mountTweetMenu()`: a host on `<html>` with an open
shadow root, the theme tokens and the panel + popover CSS). A tiny store (`tweet/store.ts`) holds
the open tweet, so **only one menu is open at a time**; pressing the icon again closes it. The
popover is `position: fixed`, ~280 px wide, placed by the pure `placePopover()` (`utils/tweet.ts`):
below the icon and left-aligned to it, overlapping the timeline's right edge as in the original
demo; above it when there is no room below; always 8 px inside the viewport (scrollbar excluded),
with the rest scrolling inside. It follows the tweet while the page scrolls and **closes** on
**Esc** (anywhere on the page; focus returns to the icon), on a **click outside**, when the tweet
**scrolls out of view** or X re-renders it. Keyboard: the rows are a `menu` of `menuitem`s; the
first is focused on open, Up/Down/Home/End move between them.

Header: the author's `@handle`. Rows, in order:

| Row | What it does |
| --- | --- |
| **Send MOI to @author** | Expands inline: *Send to @author* with *GIWA Sepolia* as plain meta, a 3×2 grid of presets (0.001 / 0.005 / 0.01 / 0.05 / 0.1 / 0.5 ETH) plus *Custom* with an amount field, and a recipient field — **prefilled** with the author's address when their handle maps to a claimed `.jebi` name (JebiNames, cached), otherwise empty with *paste their address* (a `name.jebi` or `@handle` also works). *Continue* validates (`validateEthAmount`, `parseRecipient`) and moves to the optional **Leave a message** step (default `Hey, I sent you {amount} ETH on GIWA.`) with *Back* and *Send {amount} ETH* → *Confirm in your wallet…* → *Confirming…* → **Sent {amount} ETH to @author on GIWA Sepolia**, with **Share on X** (X's post intent with `{message}` + `Sent {amount} ETH to @author on GIWA with JEBI`) and **View on explorer**. Empty balance → faucet links; no wallet → MetaMask and OKX Wallet install links and the guide. Connecting asks which wallet when there is a choice. |
| **Reply with a card** | Inline search of published cards (`GET /api/cards?q=&limit=8`), each with **Reply** and **Copy link**. *Reply* presses the tweet's own reply button (`[data-testid="reply"]`), waits up to 3 s for the reply composer X opens (a new `[data-testid^="tweetTextarea_"]`, preferring one in `[role="dialog"]`) and types `{title} — run it in one tap on JEBI {link}` into it. If no composer appears it opens `https://x.com/intent/post?in_reply_to={tweetId}&text=…`. |
| **Compose a card** | The Compose tab's composer (same component) in a 420 px version of the popover, with a one-tap **Tip jar for @author** quick start on top: a `jebi.eth.transfer` stage with the author as recipient and the title/description filled in. It uses the author's `.jebi` address, or an address the user pastes when there is none. After publishing, **Reply with this card** replies to the tweet the menu was opened from (same path as above), next to *Post to X* and *Copy link*. |
| **Mint this post as an NFT** | Shown when the tweet's status id is found (the permalink around its `<time>`). Mints the post on **JEBI Post (JPOST)** — see below. The row reads *Confirm in your wallet…*, then *Minting…*, then **Minted. View it** with the open icon (the token on the explorer). A post minted before reads **Already minted. View it** as soon as the menu opens. |
| **View profile** | Only when the handle resolves to a `.jebi` name: `{API_BASE}/points?account={address}`. |

**MOI send path.** A plain ETH transfer on GIWA Sepolia built with `buildTransferTx` from
`@jebi/core` (as the original tip button did), through `transferOnGiwa()` in `wallet.ts`: connect if
needed, balance check, switch to 91342, send, follow the receipt. It does **not** go through
JebiRouter (`pay`), so tips carry no commission; the Send tab uses the same path.

### JEBI Post (JPOST)

`0xdE9DeD654716D749F7EE14A613f3083623971c05` on GIWA Sepolia, `JebiPost`, verified source on the
explorer (Solidity 0.8.28). `mint(string postId)` is **open to anyone**, once per post: it reverts
with `EmptyPost()` (`0xaeb9257f`) for an empty id and `AlreadyMinted()` (`0xddefae28`) for a post
minted before. It takes no value, mints to `msg.sender`, and `tokenURI` points back at
`https://x.com/i/web/status/{postId}`. `tokenOfPost(postId)` is `0` until minted. No owner, pause
or upgrade.

The extension encodes `mint(tweetId)` (`jpostMintData`, byte-identical to the calldata of the live
mints) and first **simulates** it with `eth_call` from the user's address, so an already-minted
post is caught before the wallet opens. After the receipt it reads `tokenOfPost` again to link the
token page (`/token/{JPOST}/instance/{id}`). The worker passes revert data through in RPC error
messages so the custom errors can be named.

## The launcher and panel

[`entrypoints/x.content/panel/`](../apps/extension/entrypoints/x.content/panel/) — mounted once per
page by `mountPanel()`: a host element on `<html>` with an open shadow root holding the theme
tokens, the panel CSS and a React root. The same event containment as the cards applies, so typing
in the panel never triggers X's shortcuts.

**Launcher.** A round 52 px button with the JEBI tag mark (near-black rounded square, cream
swallow-tail tag and seed from `design/logo`, bare as the logo rules ask on dark), fixed at the
bottom right beside X's own bottom-right buttons, to their left (`right: 92px; bottom: 22px` in
`panel/styles.ts`; it used to be stacked above them). It toggles the panel (`aria-expanded`). The
new position has not yet been checked on real X.

**Panel.** A card-sized window (380 px wide, up to 660 px tall, rounded) over X's right column,
above the launcher; it is not full height. Its header shows the JEBI lockup, *GIWA Sepolia* and the
connected account and network. Keyboard: the tabs are a `tablist` (Left/Right/Home/End move
between them), **Esc** closes the panel and returns focus to the launcher. Open state and the
selected tab survive a reload within the tab (`sessionStorage`, so a trip through X's post intent
comes back to the same place).

| Tab | What it does | API |
| --- | --- | --- |
| **Cards** | Search published cards (debounced, *Load more* via cursor). Each row: icon, title, stage summary (`3 stages · Bridge → Wrap → Buy`), the verified-blocks mark, runs. **Post** and **Copy link** on every row. Clicking a row previews the card in the panel, where it can be run (same runner as the timeline) and posted. | `GET /api/cards?q=&cursor=&limit=20`, `GET /api/calls/{id}` |
| **Compose** | The site's composer in two steps. **Step 1, the block picker:** blocks from `GET /api/registry` with a server-side search box (`?q=`, the site's matcher), a *Category* select and project chips with counts; each block shows its JebiRegistry record as a muted line when the server reads the on-chain registry (*Verified on chain*, *On chain: proposed*, *On chain, definition differs* or *Not on chain*); the three quick starts (*Tip jar*, *Free mint*, *Bridge, wrap, buy* — or *Mint, then tip* when the registry has no bridge/swap pair); 1–5 stages with reorder/remove. **Step 2, details:** per-stage creator params rendered from `creatorParams` with the site's validation messages (address fields get **Use my wallet**, which connects first if needed), button labels, title, description, a picture chosen from the JEBI preset photographs (`PicturePresets`, the same `@jebi/ui` `PRESETS` and thumbnails as the site; no choice = the call-type photograph), a live preview and *What you earn*. **Publish** asks the connected wallet for the EIP-712 `PublishCard` signature (*Sign to publish. No gas.*, built by `@jebi/core` `cardPublishTypedData`, signed with `eth_signTypedData_v4` through the bridge) and posts the signed body; a refused signature publishes nothing. Then **Post to X** / **Copy link** / *Open card*. API errors of the form `stage N: …` are shown on that stage. Limits: there is no upload here (uploads are same-origin only; the hint says to compose on the site for your own picture); a creator param with a closed option list (the Ammora `curve`, the giwa.eco token pickers) is a picker, as on the site. *What you earn* states the +20 MOI correctly: it is paid when someone else first runs the card. | `GET /api/registry`, `GET /api/registry?q=`, `POST /api/blinks` |
| **Send** | ETH on GIWA Sepolia to an address, a `name.jebi` (or bare name) or an `@handle` (lowercase, `_` → `-`), with presets 0.001 / 0.005 / 0.01 / 0.05. Same transfer as *Send MOI*. | `eth_call` to JebiNames |
| **Me** | The one-time pin hint for the run badge (see above), when it applies. Connected account (copy, explorer), network with *Switch to GIWA Sepolia*, MOI points total and the ten most recent events, a link to the site's Points page, connect/disconnect, and *Change wallet* (the picker) when more than one wallet is installed; the status line names the wallet in use. **Your cards** (1.3.0): the wallet's cards, most runs first, five at a time, with runs and MOI, the JEBI Partner badge when it applies, and **Delete** (inline confirm, then *Sign to delete this card. No gas.*); a link to the site's dashboard. No wallet → install links for MetaMask and OKX Wallet and the setup guide. | `GET /api/points?account=&limit=10`, `GET /api/stats/creators/{account}/cards`, `DELETE /api/blinks/{shortId}` |

**Posting.** *Post* first tries the X composer the user was typing in: a capture-phase `focusin`
listener remembers the last `[data-testid^="tweetTextarea_"]` that had focus, and the text is
inserted there with `execCommand('insertText')` (the one path X's editor treats as typing). With no
composer on screen it navigates to `https://x.com/intent/post?text=…`, which opens X's composer
prefilled with `{title} — run it in one tap on JEBI {link}`. Links always use `WXT_API_BASE`, so the
production build shares `https://jebi.app/b/{id}`.

**Commission figures in Compose** use the production router terms (`COMMISSION` in
`utils/compose.ts`: 1% fee, 70% of it to the creator) because the registry API does not say whether
the server routes; a published card's own metadata
carries the real terms, which the card itself shows.

## MOI

MOI (모이, bird feed) turns any tweet into a tip jar. Codec:
[`utils/moi.ts`](../apps/extension/utils/moi.ts) (21 tests). UI: *Send MOI* in the tweet menu
(`tweet/SendMoi.tsx`, above); name lookups in `entrypoints/x.content/names.ts`, shared with the
panel's Send tab.

**Name lookups need `WXT_JEBI_NAMES`.** Unset, the tweet menu still appears but never prefills a
recipient or shows *View profile*, and Send accepts addresses only. The production `.env` sets it.

### Handle normalization

```ts
const name = handle.replace(/^@/, '').toLowerCase().replace(/_/g, '-');
return /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(name) ? name : null;
```

| Rule | Example |
| --- | --- |
| Leading `@` stripped | `@jameskim_cp` → `jameskim_cp` |
| Lowercased | `JamesKim` → `jameskim` |
| Underscores → hyphens (X allows them, JebiNames does not) | `jameskim_cp` → `jameskim-cp` |
| Result must satisfy the JebiNames name rule | 3–32 chars, `a-z 0-9 -`, no edge hyphen |
| Otherwise `null` | `@ab` (too short), `@_lead` (leading hyphen after substitution) |

`null` means the registrar could not hold that name under any circumstance, so the menu skips the
lookup and asks for an address.

**Known limitation: the mapping does not verify handle ownership.** Whoever claims the name a handle
normalizes to receives tips sent to that handle's author; nothing checks that the name's owner
controls the X account. On 2026-11-30, for example, the project's own handle @jebi_giwa maps to
`jebi-giwa`, which nobody has claimed (the demo wallets hold `jebi` and `jameskim-cp`). Next step:
map a handle only after a proof of the X account (for example a signed message posted from it), or
say in the tip flow that the name's owner may not be the account's owner.

### On-chain resolution

`resolveCalldata(name)` encodes `resolve(string)` (selector `0x461a4478`); the content script sends
it as an `eth_call` against `WXT_JEBI_NAMES` through the worker's `rpc` kind; `decodeResolved`
reads the address back and returns `null` for the zero address (unclaimed is a "no", not an error)
or for undecodable junk. Results are cached in a module-level `Map` keyed by name, so the
timeline's rescans never re-hit the network.

**Resolution is deferred until the menu opens** — a scrolled timeline costs nothing.

The old in-tweet tip card (`MoiCard`, a `BakCard` synthesized under the action bar) is gone; the
tweet menu replaces it. `mockOnchainStats()` in `utils/moi.ts` is no longer rendered anywhere; it
stays only because its tests still reference it and can be deleted with them.

## Environment

[`apps/extension/.env.example`](../apps/extension/.env.example):

| Variable | Read by | Example | Effect when unset |
| --- | --- | --- | --- |
| `WXT_API_BASE` | `background.ts`, `x.content/config.ts`, `wxt.config.ts` | `http://localhost:3000` · `https://jebi.app` | Defaults to `http://localhost:3000`. The API every request goes to, the origin of shared card links, and the first card host. |
| `WXT_EXTRA_HOSTS` | `x.content/config.ts`, `wxt.config.ts` | `www.jebi.app,api.jebi.app,jebi-app.onrender.com` | Only the API host is detected. Comma-separated hosts (or URLs) whose `/b/{id}` links are the same cards; each is detected in the timeline and gets a host permission. |
| `WXT_JEBI_NAMES` | `x.content/config.ts` | `0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc` | **Name lookups are silently off**: the tweet menu still appears, but *Send MOI* never prefills a recipient, *View profile* is hidden, and Send takes addresses only. |
| `WXT_FLASHBLOCKS_RPC` | `background.ts`, `x.content/config.ts`, `wxt.config.ts` | `https://sepolia-rpc-flashblocks.giwa.io` | Off: GIWA receipts come from the canonical RPC only. When set, the first receipt from either counts as confirmed on the card (display only) and the endpoint's origin is added to the host permissions. Both shipped zips set it. |
| `WXT_PAYMASTER_SERVICE_URL` | `x.content/config.ts` | `https://jebi.app/api/paymaster` | Off (as on the site): `wallet_sendCalls` carries no paymaster capability. When set, passed only to wallets that advertise `paymasterService`. |

The production build (the zip on the site) uses `apps/extension/.env` (gitignored):

```
WXT_API_BASE=https://jebi.app
WXT_EXTRA_HOSTS=www.jebi.app,api.jebi.app,jebi-app.onrender.com
WXT_JEBI_NAMES=0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc
WXT_FLASHBLOCKS_RPC=https://sepolia-rpc-flashblocks.giwa.io
```

**All of them are baked in at build time** through `import.meta.env`, and `wxt.config.ts` reads the
same values (shell env first, then `.env.{mode}.local`, `.env.{mode}`, `.env.local`, `.env`) to
write the host permissions. Changing a value has no effect on an already-built extension: rebuild
with `pnpm --filter extension build` and reload it in `chrome://extensions`. A stale build is the
single most common silent failure during a demo. A one-off build against another server needs no
file edit: `WXT_API_BASE=http://localhost:3100 WXT_EXTRA_HOSTS= pnpm --filter extension build`
(shell values win over `.env`).

**Packaging the two zips.** Unzipping either yields `chrome-mv3/manifest.json`.

```bash
# (a) production — the site's download (apps/extension/.env holds these values)
pnpm --filter extension build
cd apps/extension/.output && rm -f ../../web/public/jebi-extension.zip \
  && zip -qr -X ../../web/public/jebi-extension.zip chrome-mv3 && cd -

# (b) Render test build — talks to the Render URL, still recognises jebi.app links
WXT_API_BASE=https://jebi-app.onrender.com WXT_EXTRA_HOSTS=jebi.app,www.jebi.app,api.jebi.app \
  WXT_FLASHBLOCKS_RPC=https://sepolia-rpc-flashblocks.giwa.io pnpm --filter extension build
cd apps/extension/.output && zip -qr -X /path/to/jebi-extension-render-test.zip chrome-mv3 && cd -
```

Build (a) last, so `.output` ends on production. Check
`grep -o 'https://jebi.app' chrome-mv3/background.js` in the production zip before shipping: a
dev build would point people at localhost.

### Chrome Web Store packaging

From the repository root, load the public production variables and build the Chrome MV3 package:

```bash
(
  set -a
  . ./deploy/env/extension.production.env.example
  pnpm --filter extension exec wxt zip --browser chrome --mv3
)
```

Upload `apps/extension/.output/extension-<version>-chrome.zip` in the
[Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole/).
Check that `manifest.json` is at the archive root, the API base is `https://jebi.app`, and all
manifest host permissions are HTTPS. Include a screenshot of HEUNGBU on X and use the
[HEUNGBU privacy policy](./extension-privacy.md) as the listing’s privacy-policy URL. Increment
`apps/extension/package.json`’s version for subsequent store uploads.

## Maintenance surface: X DOM assumptions

The extension reads X's private DOM. None of these are contractual, and X ships UI changes without
notice. **Check this table first when the extension mysteriously stops working.**

| Assumption | Used for | Symptom if it breaks | Where |
| --- | --- | --- | --- |
| Tweets are `<article>` elements | Every scan and injection | Nothing is ever injected | `articlesIn`, `main` |
| `[data-testid="User-Name"]` wraps the author header | Reading the author handle for the tweet menu | No JEBI icons appear | `authorHandleOf` |
| A profile link inside that header is a bare `/handle` path (1–15 chars of `A-Za-z0-9_`) | Distinguishing the profile link from permalink and media links | Wrong handle, or none | `authorHandleOf` |
| `[role="group"]` is the tweet's bar | Where the JEBI icon goes (last item) | No JEBI icons appear | `injectTweetIcon` |
| The tweet's first `<time>` sits inside its permalink `a[href*="/status/{id}"]` | The status id for *Mint this post* and the reply intent | The mint row is hidden; replies fall back to a plain post intent | `tweetIdOf` |
| `[data-testid="reply"]` opens a reply composer (`[data-testid^="tweetTextarea_"]`, in a `[role="dialog"]`) | *Reply with a card* / *Reply with this card* | Falls back to the `intent/post?in_reply_to=` URL (still works) | `x.content/composer.ts` `insertIntoReply` |
| `[data-testid="tweetText"]` is the text block | Card placement | Card falls back to the article, may overlap the tweet | `mount` |
| `[data-testid="card.wrapper"]` is the link-preview card | Placement, and hiding X's preview of our link | Duplicate previews above our card | `mount` |
| Outbound links are rewritten to `t.co` and keep an ellipsised preview as anchor text | The whole detection cascade | Links stop being detected | `utils/detect.ts`, `shortIdOf` |
| Virtualization reuses `<article>` elements | The re-injection logic | Cards vanish on scroll-back, or duplicate | `injectionSurvives` |
| X's composer is `[data-testid^="tweetTextarea_"]` and accepts `execCommand('insertText')` | Panel *Post* into an open composer | *Post* falls back to the `x.com/intent/post` URL (still works) | `x.content/composer.ts` |

Every one of these is a single-expression change, and all of them are `querySelector` calls in
`entrypoints/x.content/index.tsx` (the composer one in `composer.ts`). The launcher and panel do not
depend on X's DOM at all: they hang off `<html>`. The detection primitives are separately unit-tested, so a
selector change does not require rewriting the matching logic.

## Commands

```bash
pnpm --filter extension dev          # dev build into a fresh Chrome profile
pnpm --filter extension build        # writes .output/chrome-mv3
pnpm --filter extension zip          # writes a Web Store-ready zip
pnpm --filter extension test         # vitest
pnpm --filter extension compile      # tsc --noEmit
pnpm --filter extension dev:firefox  # Firefox variants also exist
pnpm --filter extension build:firefox
```

Load a build manually at `chrome://extensions` → Developer mode → "Load unpacked" →
`apps/extension/.output/chrome-mv3`.

## Debugging

Every interesting step logs to the page console with a `[JEBI]` prefix:

| Log | Meaning |
| --- | --- |
| `HEUNGBU active { hosts, apiBase, moi }` | The content script started; confirms the baked-in config (expand `hosts` to see every card host) |
| `candidate tweet spotted; resolving its links` | An article mentions a configured host |
| `resolve-tco {url} -> {finalUrl}` | A redirect was followed (logged by the worker) |
| `t.co resolved to a non-JEBI url: …` | Resolved, but not one of ours |
| `mounting BAK card for {shortId}` | A card is going into a tweet |
| `MOI resolved {name}.jebi -> {address\|unclaimed}` | A handle lookup completed |

The content-script logs appear in the **page** console on x.com; `resolve-tco` and other worker
logs appear in the service worker's own console, reachable from `chrome://extensions`.

## Verification

The extension is checked in a real Chromium, not only in unit tests: Playwright's Chromium loads
the unpacked build (`launchPersistentContext` with `--disable-extensions-except`/`--load-extension`
and `--headless=new`, which supports extensions), `https://x.com/home` is answered by a static page
that reproduces the selectors in the table above (author header with permalink `<time>`, action bar
with a reply button that opens a dialog composer, X's restrictive `img-src` and `font-src` CSP and
hostile global CSS), and a stand-in wallet is announced over EIP-6963 as `io.metamask`. Against a local web app with
PostgreSQL and the showcase cards, the runs cover:

- **Tweet menu (46 checks):** icon as the bar's last item; rows and order; anchoring and viewport
  clamp; focus, arrows, Esc with focus return, toggle, one-at-a-time, outside click, scroll-away;
  *Send MOI* to a live `.jebi` name (prefilled recipient, presets, custom amount, message step, the
  transfer the wallet receives, success line, share text, explorer link) and to an author without a
  name (address required, Back keeps values); *Reply with a card* typing the link into **that
  tweet's** reply composer; *Compose a card* → tip jar → publish → *Reply with this card*; *Mint* on
  a fresh post (simulation against the live JPOST contract, exact calldata to the wallet, *Minted.
  View it*) and on a post already minted on chain; pending strips with the tx link; sent and
  minted toasts; the exit motion; the round launcher and compact panel; no wallet, with
  `prefers-reduced-motion` collapsing the popover animation.
- **Wallets and batching (31 checks):** two EIP-6963 mock wallets ("MetaMask" with atomic
  batching, `wallet_sendCalls` and `wallet_getCallsStatus` returning a real confirmed GIWA tx hash;
  "OKX Wallet" without): the picker (both named, MetaMask first, icons, keyboard), nothing sent
  before the choice, every later request to the chosen wallet only, capabilities asked for the
  account on GIWA Sepolia, *Run all 2 steps* with both steps' inputs and *One confirmation in
  MetaMask*, one `wallet_sendCalls` (v2, atomic, GIWA Sepolia, wrap then the routed tip as two
  calls with the right values), status polled to final, both steps done, the tx hash from the
  receipts, `+10 MOI` claimed; the Sepolia bridge stage not batched; *Change wallet* to OKX and
  routing after the change; the remembered choice after a reload (no picker), OKX running step by
  step; a wallet that advertises batching but refuses `wallet_sendCalls` (5710) falling back to
  `eth_sendTransaction` in the same press; no wallet → both install links; a long title clamped to
  two lines in the panel.
- **Cards and panel (55 checks):** timeline mounting and preview hiding, look-alike hosts ignored,
  panel keyboard, card search and preview, compose and publish, *Post* into the composer and via the
  intent URL, a two-stage card (GIWA added on 4902, receipt from GIWA's RPC, points claimed and shown
  in Me), a Sepolia → GIWA card (switch to 11155111, Sepolia receipt, cross-chain notices,
  after-bridge faucet help), Send with name resolution, no-wallet guidance; plus the Rail checks:
  Geist and Geist Mono loaded through FontFace under X's `font-src` and applied inside the shadow
  root, the embedded card picture, the card's open button and `+10 MOI` success row, the pending
  strip, steps not yet run reading *Verified block*, the designed Select driven by keyboard only
  (arrows, Home/End, Enter, Esc closing only the listbox, focus back on the trigger), and the
  copy/publish/points toasts.

- **Sponsored gas, fallbacks, token routing, registry mark (34 checks; run before the 2026-11-29
  contract replacement, against the then-current V2 router, now legacy):** the extension talks to a
  small local proxy in front of the local web app. The web app itself runs with `JEBI_ROUTER`,
  `JEBI_ROUTER_V2`, `JEBI_REGISTRY` as `render.yaml` had them then and a **throwaway, never-funded relayer key**
  generated for the run (with the minimum relayer balance at 0), so card metadata (`sponsorable`),
  eligibility (Dojang check, the derived JebiNFT `mint(account)` target and calldata hash) and the
  points claim are the real server's. **Only `POST /api/sponsor` is mocked** (the throwaway relayer
  could not pay): it records the body and answers a real, confirmed GIWA mint transaction
  (`mint(account)` on JebiNFT) — or `503` *Sponsorship is paused…* in the paused mode; one mode also
  returns the server's "relayer low on gas" eligibility answer. The mock wallet signs typed data
  with a fixed signature, or refuses (`4200`), or rejects (`4001`). Checked: *Gas free · sponsored*
  in the timeline and the panel with the commission line hidden; one `eth_signTypedData_v4` and **no
  `eth_sendTransaction` or `wallet_sendCalls`** on the sponsored path; the signed domain, type and
  message (card, stage, account, JebiNFT, the mint calldata hash, a ten-minute deadline) and a POST
  body matching it; the relayed hash's receipt, success row and `+10 MOI`; refusal → the routed
  paid mint in the same press, nothing posted; paused after signing → the paused note, normal cost
  and commission line back, no transaction until the next press, which pays; paused eligibility →
  never sponsored; rejection → reset, still sponsored; a USDC Giwater deposit as approve(router,
  1.01 USDC) then `routeToken` with the token commission line; Compose's *Verified on chain* lines as
  muted meta text.
- **Paymaster (3 checks):** a build with `WXT_PAYMASTER_SERVICE_URL` sends
  `capabilities.paymasterService.url` in `wallet_sendCalls` to a wallet that advertises
  `paymasterService`, and nothing extra to one that does not.

The wallet returns real, confirmed transaction hashes, so receipts and point claims are checked
against real chain data — but the transactions themselves were not signed in these runs. Real
MetaMask signing and the real x.com (which needs a login, and whose DOM may drift from the fixture)
are outside what these runs can prove.

Unit tests: `pnpm --filter extension test` ran 130 tests in 14 files, all passing, on 2026-11-30.
On 2026-11-30 the founder checked the extension on a real X account (@jebi_giwa): cards rendered in
the timeline and a tip (router `pay`) went through. Not yet checked there: the new launcher position
and the key guard on live X.
