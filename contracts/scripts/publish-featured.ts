/**
 * Publishes JEBI's featured cards (contracts/featured-cards.json) from the official wallet, so the
 * home page hero can deal them (JEBI_FEATURED_CARDS, docs/operations.md "The home page hero").
 *
 *   $env:JEBI_PUBLISHER_KEY = "0x…"        # PowerShell; bash: export JEBI_PUBLISHER_KEY=0x…
 *   pnpm --filter @jebi/contracts publish-featured [--dry-run] [--allow-other-publisher]
 *
 * The key is read from JEBI_PUBLISHER_KEY only (never JEBI_ADMIN_KEY), never printed, written or
 * sent: each card is signed here (EIP-712 PublishCard, no gas) and only the card and its signature
 * go to the site. The key must belong to 0x18c9…EaC18 unless --allow-other-publisher is passed.
 * Idempotent: the wallet's existing cards are listed first (GET /api/cards?creator=) and a card
 * with the same title and blocks is not published again. --dry-run signs locally, checks the
 * signature, prints every card and sends nothing.
 *
 * Env: JEBI_SITE_URL (default https://jebi.app), JEBI_PUBLISH_DELAY_MS (between cards, default 4000).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recoverTypedDataAddress, type Hex } from '../../packages/core/node_modules/viem';
import { privateKeyToAccount } from '../../packages/core/node_modules/viem/accounts';
import { cardPublishTypedData } from '../../packages/core/src/index';
import {
  OFFICIAL_PUBLISHER, buildContent, envLine, parseFeaturedCards, sameCard, signedBody, siteOrigin,
} from './lib/featured-cards';

const DRY = process.argv.includes('--dry-run');
const ALLOW_OTHER = process.argv.includes('--allow-other-publisher');
const DELAY_MS = Number(process.env.JEBI_PUBLISH_DELAY_MS ?? 4000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface ListedCard { shortId: string; url: string; title: string; stages: { blockId?: string | null }[] }

/** Every card the wallet has published on the site (all pages). */
async function existingCards(origin: string, creator: string): Promise<ListedCard[]> {
  const out: ListedCard[] = [];
  let cursor: string | null = null;
  do {
    const qs = new URLSearchParams({ creator, limit: '50', ...(cursor ? { cursor } : {}) });
    const res = await fetch(`${origin}/api/cards?${qs}`, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`GET /api/cards?creator= answered ${res.status}`);
    const body = (await res.json()) as { items: ListedCard[]; nextCursor: string | null };
    out.push(...body.items);
    cursor = body.nextCursor;
  } while (cursor);
  return out;
}

/** POST /api/blinks; one polite retry after a 429 (Retry-After). */
async function publish(origin: string, body: unknown): Promise<{ shortId: string; url: string }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${origin}/api/blinks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const reply = (await res.json().catch(() => ({}))) as { shortId?: string; url?: string; error?: string };
    if (res.ok && reply.shortId) return { shortId: reply.shortId, url: reply.url ?? `${origin}/b/${reply.shortId}` };
    if (res.status === 429 && attempt === 0) {
      const wait = Math.min(Number(res.headers.get('retry-after') ?? 60), 120);
      console.log(`  the site asked to slow down; waiting ${wait} s`);
      await sleep(wait * 1000);
      continue;
    }
    throw new Error(`the site refused it (${res.status}): ${reply.error ?? 'no reason given'}`);
  }
}

async function main() {
  const raw = process.env.JEBI_PUBLISHER_KEY?.trim();
  if (!raw) throw new Error('JEBI_PUBLISHER_KEY is not set (the official publisher wallet\'s private key; JEBI_ADMIN_KEY is never used here)');
  const key = (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('JEBI_PUBLISHER_KEY is not a private key (expected 64 hex characters)');
  const account = privateKeyToAccount(key);
  if (account.address.toLowerCase() !== OFFICIAL_PUBLISHER.toLowerCase() && !ALLOW_OTHER) {
    throw new Error(`JEBI_PUBLISHER_KEY belongs to ${account.address}, not the official publisher ${OFFICIAL_PUBLISHER}. Stopped; pass --allow-other-publisher only for a test site.`);
  }
  const origin = siteOrigin(process.env.JEBI_SITE_URL);
  const dataFile = join(__dirname, '..', 'featured-cards.json');
  const cards = parseFeaturedCards(JSON.parse(readFileSync(dataFile, 'utf8')));
  console.log(`publisher ${account.address} → ${origin}, ${cards.length} cards${DRY ? ' (dry run: nothing is sent)' : ''}`);

  // Fails early on a registry problem in the data file, before anything is sent.
  for (const card of cards) buildContent(card, account.address, origin, 0);

  let existing: ListedCard[] = [];
  try {
    existing = await existingCards(origin, account.address);
    console.log(`the wallet has ${existing.length} card(s) on the site`);
  } catch (e) {
    if (!DRY) throw new Error(`could not list the wallet's cards, so duplicates cannot be avoided: ${(e as Error).message}`);
    console.log(`(could not list the wallet's cards: ${(e as Error).message})`);
  }

  const ids: (string | null)[] = [];
  const urls: string[] = [];
  let sent = 0;
  for (const [i, card] of cards.entries()) {
    const n = `${i + 1}/${cards.length}`;
    const blocks = card.stages.map((s) => s.blockId).join(' → ');
    const found = existing.find((c) => sameCard(c, card));
    if (found) {
      console.log(`${n} "${card.title}": already published as ${found.shortId}, skipped`);
      ids.push(found.shortId); urls.push(found.url);
      continue;
    }
    const content = buildContent(card, account.address, origin, Math.floor(Date.now() / 1000));
    const body = await signedBody(content, account);
    const signer = await recoverTypedDataAddress({ ...cardPublishTypedData(content), signature: body.signature });
    if (signer !== account.address) throw new Error('local signature check failed');
    if (DRY) {
      console.log(`${n} "${card.title}" [${blocks}] picture ${card.picture}: would publish (signed and checked locally)`);
      ids.push(null);
      continue;
    }
    if (sent > 0) await sleep(DELAY_MS);
    try {
      const r = await publish(origin, body);
      sent++;
      console.log(`${n} "${card.title}": published ${r.shortId} ${r.url}`);
      ids.push(r.shortId); urls.push(r.url);
    } catch (e) {
      console.log(`${n} "${card.title}": NOT published, ${(e as Error).message}`);
      console.log('Stopped. Fix the cause and run the script again: published cards are skipped.');
      ids.push(null);
      break;
    }
  }

  const missing = cards.length - ids.filter(Boolean).length;
  console.log('');
  if (DRY) {
    console.log('Dry run done. Run without --dry-run to publish.');
    return;
  }
  console.log('Short ids in fan order:', ids.filter(Boolean).join(' '));
  for (const u of urls) console.log(`  ${u}`);
  console.log('');
  console.log('Set this in Render (jebi-app → Environment), then save and deploy:');
  console.log(`  ${envLine(ids)}`);
  if (missing) console.log(`(${missing} card(s) are missing from the line; run again to finish.)`);
}

main().catch((e) => {
  console.error(`publish-featured: ${(e as Error).message}`);
  process.exit(1);
});
