# Card pictures: presets and uploads

Every call card is a photograph with text on it (design/README.md, "Pictures"). A creator either
keeps the house photograph of the card's call type, picks another house photograph (a **preset**),
or **uploads** their own picture. Nothing is generated.

## How a card gets its picture

The choice is stored in the card's existing `icon` field, as an absolute URL on a JEBI origin:

| Choice | `icon` | Shown as |
| --- | --- | --- |
| Default (the call type's photograph) | `icon` left out → `{base}/card-icon.png` | call-type photograph |
| Preset | `{base}/img/cards/{name}.jpg`, name ∈ `chain`, `mint`, `name`, `stamp`, `tip`, `seed`, `krw`, `airdrop`, `crew`, `meetup`, `whisky` | that house photograph |
| Upload | `{base}/api/images/{id}` | the uploaded picture |

These three are the only values `POST /api/blinks` accepts for a new card (`normaliseIcon` in
`apps/web/src/lib/cards.ts`: https, this site's origin or a JEBI origin, no query or fragment, a
preset, upload or default-icon path; stored on the site's own origin). Any other URL is refused with
`400 icon must be one of this site's card pictures (a preset or an upload), or left out`. Cards
created before that rule (including the seven showcase cards, whose `icon` is an external image
host) keep their stored URL; it renders as a small creator icon. The extension's composer has no
preset or upload picker yet: its "Icon URL" field only works when left empty or given a JEBI
preset/upload URL.

`packages/ui` decides (`picture.ts`, `jebiPicture()`): an icon that is exactly a preset or upload URL
on an allowed origin is the card's full-bleed photograph and is not repeated as the small icon.
Allowed origins: `jebi.app`, `www.jebi.app`, `api.jebi.app`, `jebi-app.onrender.com`, the page's own origin and the
`imageOrigins` prop (the web app passes `NEXT_PUBLIC_BASE_URL`; the extension passes its card hosts).
Anything else (other hosts, queries, fragments, credentials, unknown preset names, other paths) stays
a small creator icon and the photograph follows the call type, exactly as before. `call-logic` is
unchanged: the card API returns `icon` as it always did.

Where it shows:

- **Site** (Compose preview, landing fan, Cards fan and phone deck, card page): `BakCard` with
  `pictureBase="/img/cards"`. A preset loads the site's own file; an upload loads from the image
  server on the ink ground and, if it fails (taken down), falls back to the call-type photograph.
- **Card page share image** (`og:image`, `twitter:image`): the preset, the live upload, or the
  call-type photograph when the upload was taken down.
- **X timeline (extension)**: X's CSP blocks remote images. A preset maps to the thumbnail embedded in
  `@jebi/ui` (`THUMBS`, all six presets, no network). An upload is fetched by the background worker
  (it already does this for icons; ≤ 512 KB, image types only) and handed to the card as a `data:` URL
  (`apps/extension/utils/picture.ts`); until it arrives, or when it is gone, the call-type thumbnail shows.

## Presets

The house set from `design/img`, pre-sized to 736×547 progressive JPEG in
`apps/web/public/img/cards/`: joined blocks (`chain`), brass pass (`mint`), paper tag (`name`),
stone seal (`stamp`), bowl of seeds (`tip`), brass seed (`seed`). Five more, for the Korean demo cards
([demo-cards.md](demo-cards.md)), are 1104×820: won coin (`krw`), wrapped parcel (`airdrop`), running crew
(`crew`), shared table (`meetup`), whisky bottle (`whisky`). Compose shows them as a gallery
in step 2; the one for the card's call type is preselected ("Default for this card"). Picking the
default stores nothing new in `icon`; picking another stores its preset URL. New presets need new
art in the same light (design/README.md) and an entry in `PRESETS`, `THUMBS` and `PRESET_NAMES`.

## Uploads

### In the browser (Compose → Picture → Upload a picture)

1. File picker or drag-and-drop; JPEG, PNG or WebP, ≤ 20 MB, short side ≥ 320 px.
2. Crop: the picture fills a 4:3 frame (the presets' aspect); drag to move, slider or `+`/`−` to zoom,
   arrow keys to move.
3. A canvas redraws the crop at **1024×768** (the card is at most 500 px wide, so 2×) and encodes
   WebP at quality 0.82, stepping down to fit **200 KB** (JPEG where WebP encoding is missing). The
   re-encode drops EXIF, camera and location data. Real uploads in the end-to-end run were 19–21 KB.
4. The first upload of the day asks the wallet for the **image session** signature (below).
5. `POST /api/images`; the preview switches to the picture at once; "Replace" and "Remove" follow.

States: empty, cropping, signing, uploading, done, error (client-side: wrong type, too small,
unreadable; server-side: the message the API returns, e.g. the cool-down or the daily cap).
"Pictures you upload are public and tied to your wallet" sits on the control.

### Image session (wallet signature, no accounts)

An EIP-191 `personal_sign` over this exact text (`apps/web/src/lib/image-session.ts`):

```
JEBI image session

Sign to let {origin} upload card pictures from this wallet for 24 hours. This is not a transaction and costs nothing.

Origin: {origin}
Wallet: {checksummed address}
Expires: {ISO-8601 UTC, now + 24 h}
Nonce: {32 hex}
```

The browser keeps `{ message, signature }` in localStorage per wallet and sends it with each upload as
`X-Jebi-Image-Session: base64url(JSON)`. The server re-renders the message from its parsed fields and
requires a byte-for-byte match, requires the origin to be the site's (`NEXT_PUBLIC_BASE_URL`) or the
request's own, rejects expired sessions and sessions longer than 24 h (+5 min skew), then recovers
the signer (ecrecover); contract wallets fall back to ERC-1271/6492 via GIWA (`verifyMessage`, 5 s).

### `POST /api/images`

- Body: the raw image bytes. `Content-Type` is ignored; the type is sniffed.
- Header: `X-Jebi-Image-Session`.
- `200 { id, url, mime, size, width, height, perWallet, remaining }`
- Errors `{ error, code, retryAfter?, perWallet?, remaining? }`: `401 session`, `404 disabled`
  (`JEBI_IMAGE_UPLOADS=false`), `413 too_large`, `415 invalid`, `429 wallet_cap | global_cap | cooldown |
  rate_limited` (with `Retry-After`).

Order: flag → requests per IP (`JEBI_RATE_LIMIT_WRITE_PER_MIN`) → declared `Content-Length` > 400 KB refused before reading → session → body read with a
hard 400 KB cap (the stream is cancelled at the first byte over) → validation → caps + insert.

### Validation (`validateImage`, `apps/web/src/lib/images.ts`)

The type comes only from the magic number and a walk of the container; pixels are not decoded.

- **JPEG**: SOI; well-formed segments up to the first scan; exactly one frame header (SOF);
  EOI is the last marker with nothing after it but zero padding; no second EOI inside the scan data.
- **PNG**: signature; IHDR first (13 bytes); every chunk's length and **CRC** checked; `acTL`, `fcTL`,
  `fdAT` (APNG) refused; at least one IDAT; IEND last with nothing after it.
- **WebP**: `RIFF` size equals the file size; chunks limited to VP8X, VP8, VP8L, ALPH, ICCP, EXIF, XMP;
  `ANIM`/`ANMF` or the VP8X animation flag refused; exactly one image bitstream with a valid frame tag.
- Everything else (SVG, GIF, HTML, BMP, AVIF, HEIC, …) is refused.
- Markup anywhere in the bytes (`<script`, `<html`, `<svg`, `<body`, `<iframe`, `<object`, `<embed`,
  `<?xml`, `<!doctype`, `<meta`, `<style`) is refused (polyglots hidden in metadata).
- Dimensions: each side 64–4096 px, aspect ratio at most 4:1.

Uploads from the Compose page are always fresh canvas encodes, so these rules never bite a real
user. A raw API client sending a camera JPEG with an appended MPF second image (some phones) or an
XMP packet containing `<?xml` is refused; that is deliberate.

### Limits

All enforced atomically: `insertWithinCaps` runs in one Postgres transaction that takes a
transaction-scoped advisory lock, counts, decides and inserts, so concurrent uploads cannot pass a cap
(no check-then-insert race; `apps/web/test/images-db.test.ts` fires 40 parallel uploads from one
wallet and 100 from 50 wallets against the real database).

| Variable | Default | |
| --- | --- | --- |
| `JEBI_IMAGE_UPLOADS` | `true` | `false` hides upload (presets stay) and the endpoint answers 404 |
| `JEBI_IMAGE_DAILY_PER_WALLET` | `10` | uploads per wallet per UTC day (taken-down ones still count) |
| `JEBI_IMAGE_DAILY_GLOBAL` | `500` | uploads overall per UTC day |
| `JEBI_IMAGE_COOLDOWN_SECONDS` | `3` | between two uploads from one wallet |
| `JEBI_ADMIN_TOKEN` (secret) | — | takedown; off when unset or shorter than 16 characters |

Invalid files are refused before the caps, so they cost nothing and do not use a slot.
`GET /api/images/config[?address=0x…]` → `{ uploads, perWallet, remaining, globalRemaining }`
drives the "3 of 10 uploads left today" line.

### Storage and serving

Prisma model `UploadedImage` (migration `20261129180000_uploaded_image`): `id` (16-char random
url-safe slug), `creator` (lowercase wallet), `mime` (sniffed), `bytes`, `size`, `width`, `height`,
`usedByCard` (first card's shortId), `removedAt`, `createdAt`. The host has no persistent disk, so
the bytes live in PostgreSQL.

`GET /api/images/{id}`: `Content-Type` = the stored sniffed type, `Content-Length`,
`Cache-Control: public, max-age=31536000, immutable`, `ETag: "{id}"` (304 on `If-None-Match`),
`Access-Control-Allow-Origin: *`, `Cross-Origin-Resource-Policy: cross-origin`,
`X-Content-Type-Options: nosniff`, `Content-Disposition: inline`, `Content-Security-Policy: default-src 'none'`.
Unknown ids: 404; taken down: 410 with the plain-text body "This picture was removed." (`no-store`).

Card creation (`POST /api/blinks`): when `icon` is `{base}/api/images/{id}` on the site's own origin,
the upload must exist and not be taken down (`400 picture not found: upload it again`), and it is
marked used in the same transaction as the card. Preset URLs are accepted as they are.

Unused uploads (never published, not taken down) older than 3 days are deleted opportunistically
after each successful upload.

## Moderation and takedown

Uploads are user content shown on the site and inside X under JEBI's name. What exists:

- Every upload is tied to the wallet that signed the session (`creator`), recorded but shown nowhere.
- The upload control says pictures are public and tied to the wallet, and asks for rights.
- Caps per wallet and globally, and a cool-down, bound the volume.
- **Takedown**: `DELETE /api/images/{id}` with `Authorization: Bearer $JEBI_ADMIN_TOKEN`
  (constant-time compare) → `{ removed: true, id }`. The bytes are cleared and `removedAt` set; the
  row (who uploaded it, when, which card) stays as the record. From then on the URL answers 410, every
  card using it falls back to its call-type photograph (site, card page share image, extension), and
  the picture cannot be used for new cards.

### Takedown runbook

1. **Find the id.** Open the card's page and take it from the `og:image` URL, or query
   `SELECT id, creator, "usedByCard", "createdAt" FROM "UploadedImage" WHERE "usedByCard" = '<shortId>'`.
   To see everything one wallet uploaded: `WHERE creator = '<lowercase address>'`.
2. **Delete it on the origin** (use the site's public origin, `NEXT_PUBLIC_BASE_URL`; the test site
   is `https://jebi-app.onrender.com`):

   ```sh
   curl -X DELETE -H "Authorization: Bearer $JEBI_ADMIN_TOKEN" "$BASE/api/images/<id>"
   # → {"removed":true,"id":"<id>"}
   ```

3. **Purge the CDN.** The public site sits behind Cloudflare (responses carry `server: cloudflare`
   and `cf-cache-status`). With Cloudflare's default rules `/api/images/{id}` is not cached (it has
   no file extension; `cf-cache-status: DYNAMIC` was observed), but a "cache everything" rule, or a
   future change, would let the edge keep it for up to a year because the origin sends
   `immutable`. Always purge: Cloudflare dashboard → the zone → Caching → Configuration → Custom
   Purge → URL `https://<host>/api/images/<id>`, once for **every** hostname that serves the site
   (on 2026-11-29 both `jebi.app` and `jebi-app.onrender.com` answered through Cloudflare, and
   `www.jebi.app` redirected to `jebi.app`; the zones may differ, purge in each). Or with the
   API: `POST https://api.cloudflare.com/client/v4/zones/<zone id>/purge_cache` with body
   `{"files":["https://<host>/api/images/<id>"]}` and a token that has the Cache Purge permission.
4. **Check.** `curl -sI "https://<host>/api/images/<id>"` must answer `410` on every hostname.
   Browsers that already cached the picture keep it until their cache is cleared; nothing can be
   done about that.
5. **Card.** A takedown does not hide the card itself. If the card is also abusive, remove it from
   the database (there is no delete API).

Limits of this:

- There is no automated content classification, and nothing is reviewed before it is shown. Takedown
  is reactive: someone reports, an operator deletes.
- Responses are `immutable` for a year: browsers that already cached the picture keep showing it
  until their cache is cleared, and the Cloudflare edge in front of the site must be purged after a
  takedown (step 3 above).
- A takedown does not hide the card itself; remove the card separately if it is also abusive.

## Operations

- Storage grows by ~20 KB per real upload (browser re-encode), ≤ 400 KB worst case; at the default
  global cap that is ≤ 10 MB/day typical, ≤ 200 MB/day worst case. Watch the `UploadedImage` table.
- Variables to set: see the table above and docs/operations.md. `JEBI_ADMIN_TOKEN` is the only secret.
