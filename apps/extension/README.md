# HEUNGBU — the JEBI browser extension

A Chrome MV3 extension (built with [WXT](https://wxt.dev)) that finds JEBI card links in the
X timeline and runs the card right in the tweet, adds the JEBI icon to every tweet's action bar (a menu to
send MOI, reply with a card, compose a card, mint the post) and pins a round launcher (Cards, Compose, Send, Me). Full handbook: [docs/extension.md](../../docs/extension.md).

## How it works

| Piece | World | Job |
| --- | --- | --- |
| `entrypoints/x.content/index.tsx` | isolated | Scans tweets for JEBI links, mounts `BakCard` in a Shadow DOM |
| `entrypoints/injected.ts` | page (MAIN) | Talks to `window.ethereum` (MetaMask) on behalf of the content script |
| `entrypoints/background.ts` | service worker | Relays `fetch` to the calls API, the GIWA RPC, and t.co redirects |

The content script cannot reach `window.ethereum` (it lives in the page world), so
`utils/bridge.ts` posts request/response pairs over `window.postMessage` to the injected
page script. The background worker does the network calls because the content script runs
on the `x.com` origin and would otherwise be subject to that origin's CORS and CSP.

## Development

```sh
pnpm --filter extension dev     # loads a dev build into a fresh Chrome profile
pnpm --filter extension build   # writes .output/chrome-mv3
pnpm --filter extension test    # vitest
```

Copy `.env.example` to `.env` to point the extension at a deployed JEBI site (production:
`WXT_API_BASE=https://jebi.app`, `WXT_EXTRA_HOSTS=www.jebi.app,api.jebi.app,jebi-app.onrender.com`).
