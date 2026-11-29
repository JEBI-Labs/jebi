#!/usr/bin/env node
/**
 * Re-signs existing (legacy, unsigned) cards of ONE creator with that creator's key, in place, so
 * they keep their shortId and links and carry the "Dojang verified" creator mark again (web audit
 * C-2: only a card its creator signed shows the creator's trust mark).
 *
 *   DATABASE_URL=postgresql://… CREATOR_KEY=0x… node apps/web/scripts/resign-showcase.mjs [--dry-run] [shortId …]
 *
 * CREATOR_KEY is the creator's private key (for the showcase: the demo wallet's published key,
 * docs/wallets.md). Pass it in the environment only; it is never printed. Without shortIds, every
 * legacy card whose creator is that key's address is re-signed. The signature covers the stored
 * content (template, creator, title, description, icon, params, issuedAt = signedAt), exactly what
 * @jebi/core cardContentHash hashes.
 */
import { PrismaClient } from '@prisma/client';
import { privateKeyToAccount } from 'viem/accounts';
import { cardContentHash, cardPublishTypedData } from './card-signing.mjs';

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const only = args.filter((a) => !a.startsWith('--'));
const key = process.env.CREATOR_KEY?.trim();
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) { console.error('set CREATOR_KEY (0x + 64 hex) in the environment'); process.exit(1); }
const account = privateKeyToAccount(key);
const prisma = new PrismaClient();

const rows = await prisma.blink.findMany({ where: { legacy: true, ...(only.length ? { shortId: { in: only } } : {}) } });
const mine = rows.filter((r) => r.creator.toLowerCase() === account.address.toLowerCase());
console.log(`${mine.length} legacy card(s) by ${account.address}${dry ? ' (dry run)' : ''}`);
for (const r of mine) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const content = { template: r.template, creator: r.creator, title: r.title, description: r.description, icon: r.icon, params: JSON.parse(r.params), issuedAt };
  const signature = await account.signTypedData(cardPublishTypedData(content));
  const contentHash = cardContentHash(content);
  console.log(`  ${r.shortId}  ${r.title.slice(0, 60)}  ${contentHash}`);
  if (!dry) {
    await prisma.blink.update({ where: { id: r.id }, data: { contentHash, signature, signedAt: new Date(issuedAt * 1000), legacy: false } });
  }
}
await prisma.$disconnect();
