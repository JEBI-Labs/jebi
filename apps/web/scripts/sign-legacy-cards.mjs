#!/usr/bin/env node
/**
 * Signs legacy (unsigned) cards in place through the public API, with their creator's key:
 *
 *   CREATOR_KEY=0x… node apps/web/scripts/sign-legacy-cards.mjs <baseUrl> <shortId> [shortId …]
 *
 * Use this when the database is not reachable from where you run (resign-showcase.mjs needs
 * DATABASE_URL). The key is read from the environment only and never printed.
 */
import { privateKeyToAccount } from 'viem/accounts';
import { cardPublishTypedData } from './card-signing.mjs';

const [base, ...ids] = process.argv.slice(2);
const key = process.env.CREATOR_KEY?.trim();
if (!base || !ids.length || !key || !/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error('usage: CREATOR_KEY=0x… node sign-legacy-cards.mjs <baseUrl> <shortId> …'); process.exit(1);
}
const account = privateKeyToAccount(key);
for (const id of ids) {
  const row = await (await fetch(`${base}/api/blinks/${id}/sign`)).json().catch(() => null);
  if (!row?.content) { console.log(id, 'skipped:', row?.error ?? 'no content'); continue; }
  const issuedAt = Math.floor(Date.now() / 1000);
  const signature = await account.signTypedData(cardPublishTypedData({ ...row.content, issuedAt }));
  const res = await fetch(`${base}/api/blinks/${id}/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ issuedAt, signature }) });
  console.log(id, res.status, JSON.stringify(await res.json().catch(() => ({}))));
}
