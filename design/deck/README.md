# Pitch deck

The deck at https://deck.jebi.app. 14 slides, a fixed 1920×1080 stage scaled to the window.

Open `index.html` in a browser; it needs no build. It uses `../tokens.css`, `../ui.css`, `../cards.js`,
`../img`, `../logo` and `../fonts`.

| Key | What it does |
|---|---|
| → or Space, ← | Next step, back. On a phone: tap (left quarter goes back) or swipe |
| ↑ ↓ | Previous or next slide |
| T, H, C, F | Reset the timer, hide it, show the camera-safe zone, fullscreen |

`#5.1` in the address opens slide 5 at step 1. The timer turns red at 4:50.

## Files

- `index.html`: the slides. `data-at="n"` appears at step n, `data-until="n"` leaves at step n.
- `deck.js`: the engine. Each slide gets `enter`, `step` and `leave` events.
- `slides.js`: what single slides do: the card on 3, the captures on 4, the merge on 5, the ticks on 6, the
  trophies on 13. The resting state is always the CSS one, so a slide is complete without its motion.
- `shots/`: captures of jebi.app on GIWA Sepolia, taken on 2026-12-28. Two are framed: `demo-x.jpg` is the HEUNGBU
  1.3.0 build in a sample post, `chat.jpg` is the card view from `jebi.app/mcp` in a sample chat. Both slides say so.

## Check before a pitch

These facts go out of date: the block and project counts (8), the project list (11), "Shipped in December" (8), and
the captures. The counts come from `https://jebi.app/api/registry`.

## Publish

```sh
design/deck/build.sh
npx wrangler pages deploy design/deck/dist --project-name jebi-deck --branch main
```

The Cloudflare Pages project `jebi-deck` has no Git source: merging does not publish the deck. Older deployments
stay in the project for rollback.
