# JEBI design system — "Rail"

The identity for the GIWA Phase 4 submission: card site, extension card, deck. Everything a build
needs is in this folder; nothing here depends on the app.

| File | What it is |
|---|---|
| `tokens.css` | CSS custom properties, dark (default) and light |
| `ui.css`, `cards.js` | Shared buttons and the call card, with example cards. Used by `site/`, `mobile/` and `deck/` |
| `site/` | Landing page with the card fan (open `site/index.html`). Captures in `site/previews/` |
| `img/` | Generated photographs: one object per call type, `hero.jpg` (swallow over a giwa roof), `seed.jpg` |
| `logo/` | Mark, bare tag, lockups (SVG, wordmark outlined), `favicon.svg`, `favicon.ico`, PNGs in `logo/png/` |
| `fonts/` | Geist and Geist Mono (UI), Gabarito (wordmark source only). All OFL |
| `deck/` | Interactive pitch deck, live at deck.jebi.app (open `deck/index.html`). Keys, files and publishing: [`deck/README.md`](./deck/README.md). `node design/deck/shoot.js` renders `deck/previews/` |
| `mobile/` | Phone prototype for browsing cards by swiping (open `mobile/index.html`, add `?slow=4` to study the motion). Storyboard in `mobile/previews/storyboard.png` |
| `directions/` | The three directions that were compared, and `motion.html` (swallow motion study) |
| `previews/` | Screenshots. `b-*.png` is the chosen direction |

## The idea

JEBI is payment and distribution infrastructure, so the chrome is dark, flat and quiet: one warm
near-black, cream text, hairlines. The richness goes into one picture per card. The world is the
swallow under a giwa roof: black lacquer, brass, hanji paper, red seal ink. Every call type has one
object from that world, photographed the same way, and that picture is the only loud thing on
screen. The logo's amber dot is the **seed** the swallow carries; it is the status lamp on every card.

## What makes it look designed, not generated

- **One picture, one title, one amount, one action** per card. No rows of chips.
- **Sentence case everywhere.** No uppercase tracked labels. Mono is for figures only: amounts,
  addresses, hashes, step numbers.
- **Weights 400 to 600.** Hierarchy comes from size and colour, not from bold.
- **Meta is plain muted text** on one line (`Dojang verified · 2 blocks · mina.jebi`), not pills.
- **Amber is the card's action and the seed**, nothing else. Page-level buttons are off-white or quiet.
- **No grids, glows, gradients between hues, or dashed decoration.** Dashed outlines mean
  "not yet" (roadmap) and nothing else.

## Pictures

- One object per call type on black lacquer, warm side light, shallow focus, generous dark space.
  Current set: joined blocks (chain call), brass pass (mint), paper tag (name), stone seal (stamp),
  bowl of seeds (tip).
- The hero is a swallow carrying a seed over a giwa roof, subject on the right, calm dark space on
  the left for the headline.
- No text, logos or people in a picture. The five event pictures (dKRW, airdrop, crew, meet-up, whisky) are
  posters: they may show people without recognisable faces, and the product's own name. Never put a picture behind body text without a scrim.
- New call types get a new object in the same light; do not reuse an object for two types.

## Colour roles

Use the role, never the hex. Dark is the default; add `data-theme="light"` or `.jebi-light` for light.

| Token | Role | Rule |
|---|---|---|
| `--jebi-bg` / `--jebi-surface` / `--jebi-surface-2` | Page / card / card header, inputs, disabled | Three steps only. No gradients, no shadows |
| `--jebi-border` | Every hairline | Cards always have a 1px border; that is what gives them weight |
| `--jebi-text` / `-2` / `-3` | Primary / secondary / labels and meta | `-3` is for labels only, never body copy |
| `--jebi-action` + `--jebi-on-action` | Primary button | **One per view.** Amber on dark, ink on light |
| `--jebi-seed` | Status lamp, eyebrow dot | A dot, never a fill behind text |
| `--jebi-amber-text` | Points earned (`+10 MOI`) | The only amber text. Never for headings or big numbers |
| `--jebi-seal` + `--jebi-on-seal` | Dojang seal | Only the seal. Not an error colour, not a button |
| `--jebi-success` / `--jebi-warning` / `--jebi-danger` | Executed / unverified block / failure | Always with an icon or word, never colour alone |

Mapping for the current app variables (`apps/web/src/app/globals.css`, `packages/ui/src/styles.ts`):

| Today | Replace with |
|---|---|
| `--background` `#0f1419` | `--jebi-bg` |
| `--panel` `#151a1f`, card `#0f1419` | `--jebi-surface` |
| `--input-bg` `#1c2226`, stat chip `#1a2027` | `--jebi-surface-2` |
| `--panel-border` `#2f3336` | `--jebi-border` |
| `--foreground` `#e7e9ea`, `#ffffff` | `--jebi-text` |
| `--muted` `#8b98a5` | `--jebi-text-2` (labels: `--jebi-text-3`) |
| `--accent` `#1d9bf0` (buttons, links, focus) | `--jebi-action` with `--jebi-on-action` text; focus ring `--jebi-focus` |
| `--success` `#00ba7c` | `--jebi-success` |
| `--error` `#f4212e` | `--jebi-danger` |
| `--warning` `#f5b942` | `--jebi-warning` on `--jebi-warning-bg` |
| seal `#c0392b` | `--jebi-seal` |

X's blue leaves the product entirely: inside the timeline the card must read as JEBI, not as X.

## Type

- **Geist** for everything read; **Geist Mono** only for figures: amounts, addresses, hashes, step numbers.
- Headlines are weight 500 with tight tracking (-0.035em from 56px up). Card titles are 600. Body is 400.
- Labels are 13px sentence case in the muted text colour. No uppercase, no letter-spacing.
- Numbers use `font-variant-numeric: tabular-nums`. Big figures are mono 500 in the text colour.
  **No shadows, no amber, no outline on numbers.**
- Gabarito appears only inside the logo wordmark, which ships as outlines. Do not set text in it.

## Space, radius, borders

- Space is a 4px scale (`--jebi-space-1…8`). Card padding 8 around the picture, 12 around the text.
- Radius nests: card 24, picture 16 (24 minus the 8 padding), buttons 12, the card action 14, small tags 6.
- Hairlines are the text colour at 9% (`--jebi-line`), drawn as an inset 1px ring.
- No drop shadows on dark. Depth comes from surface steps, the hairline and, in a stack, dimming.

## The notch

The swallow-tail notch belongs to exactly two things:

1. **The logo.**
2. **The tag glyph on a call card's picture** (top left, 28×14), which marks the card as an
   executable JEBI call.

Its seed dot is the card's status lamp: lit amber = delivered and ready, `--jebi-success` =
executed, no dot = not yet delivered or unverified. Do not notch panels, slides, buttons or images.

## Logo

- `jebi-mark.svg` — cream tag on the near-black square. App icon, avatar, favicon (use `favicon.svg`
  below 32px; its tag is drawn larger).
- `jebi-lockup.svg` — mark + wordmark, for light backgrounds.
- `jebi-lockup-dark.svg` — bare cream tag + cream wordmark, for dark backgrounds. On dark the square
  is dropped, because near-black on near-black disappears.
- `jebi-lockup-ink.svg`, `jebi-tag-ink.svg` — one-colour ink versions for light backgrounds.
- Clear space: the height of the tag on every side. Minimum lockup height 20px.
- The logo colours are constants (`--jebi-logo-*`) and do not follow the theme. Do not recolour,
  outline, rotate or add effects to the mark. The only sanctioned movement is the swallow motion.

## Swallow motion

`directions/motion.html`. The tag flies with the notch trailing like a forked tail, releases the seed,
and the seed lands as the lamp of a card that unfurls beneath it. Total `--jebi-dur-swallow`,
easing `--jebi-ease`. Use it once per surface at most: deck cover, first load of the card site hero,
and, shortened to the drop alone, the moment a call executes. Respect `prefers-reduced-motion`
by showing the end state.

Waiting uses the same swallow: the tag rides in place while light runs through it and the amber seed
glows (`.spinner` in `apps/web/src/app/motion.css`). It is the one loading mark on the site; do not
bring back a ring. Buttons and links carry no decorative arrow; only paging controls have one.

## Components

- **Call card** (`ui.css` `.jc`) — picture on top with the tag glyph and kind at top left and an
  open button at top right; then title with the amount on the same line, one sentence, one meta
  line with the Dojang seal, and a full-width amber action.
- **States** — *pending*: the action is disabled and names the step that is waiting. *success*: the
  action is replaced by an outlined row with the tx hash and points. *unverified*: the seal and
  "Dojang verified" are replaced by a warning line that names the block, and the action becomes
  an outline that says to review first. The earlier dense layout with the block list
  (`previews/b-card.png`) is the detail view behind the open button.
- **Buttons** (`.btn`) — `light` (off-white, the page's primary), `quiet` (translucent with a
  hairline). Height 48, small 36. Amber is reserved for the card action.
- **Card fan** (`site/`) — cards are dealt from one pile into a fan; the chosen card stands straight
  and lit, the rest lean and dim. Arrow keys, click, horizontal swipe or trackpad scroll change it.

## Do / don't

| Do | Don't |
|---|---|
| One picture per card carries the colour | Colour spread over chrome, borders and labels |
| Sentence case labels, muted | Uppercase tracked mono labels |
| One amber action per card | Amber headings, numbers or backgrounds |
| One line of plain meta | Rows of chips and badges |
| Mono, tabular, flat figures | Shadows or 3D effects on figures |
| Notch only on logo and the card's tag | Notched panels and slides |
| Seal red only for Dojang | Red as a generic accent or error |
| Dashed outline only for "not yet" | Dashed lines and grids as decoration |

## Mobile: swiping through cards

Prototype: `mobile/index.html`. One card fills the screen; the next two sit behind it, dimmed.

- **Swipe left (next)** — the card folds into its own tag glyph, which is the swallow, and flies off
  up and to the right with the notch trailing. The next card rises, a small swallow crosses above
  it and drops the seed onto its header lamp. A card is "delivered" when its lamp lights.
- **Swipe right (back)** — the swallow flies in from the top left and unfolds into the previous card.
- Drag follows the finger with a slight tilt; release past 70px commits, otherwise the card settles back.
- Cards are a fixed height with the action button pinned to the bottom, so the thumb target never moves.
- The whole sequence is under a second. With `prefers-reduced-motion`, cards simply swap.
- The footer shows position as dots on a rail; the current dot is the seed.

## Deck

`deck/index.html`. The earlier, diagram-led version is kept as `deck/index-v1.html`.

- **One big thing per slide**: a numeral, a photograph, a colour field or the product card at 1.5×.
  No box-and-arrow diagrams.
- **Display type is Bricolage Grotesque 800** (`.d`), set large and tight. Everything else is Geist.
- **Three grounds**: lacquer black, hanji cream (`.paper`) and a brass field. Seal red marks the
  problem ("outside the feed", "not yet") and nothing else.
- **Where you are** is a small tag-and-label at top left; the counter is top right; progress is the
  line along the bottom. No label above each headline.
- **Nothing essential in the bottom-right 24% × 30%**, where the presenter's camera goes. Press C to see it.
- **Unconfirmed inputs are dashed chips** ("target to set", "live URL to add"). Replace or remove
  every one before recording.
- Slide 3 runs the card through its states on the last step. It is a simulation and says so.
