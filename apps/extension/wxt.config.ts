import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'wxt';
import { cardHosts, hostPermissionPatterns } from './utils/hosts';
import { RPC_URLS } from './utils/chains';
import { flashblocksRpc } from './utils/flashblocks';

/**
 * The card hosts are baked into the content script from WXT_API_BASE / WXT_EXTRA_HOSTS, so the
 * manifest's host permissions are derived from the same values: a host the extension detects
 * links for is always a host its worker may fetch. Same precedence as Vite: the shell's env
 * beats `.env.{mode}.local`, `.env.{mode}`, `.env.local`, `.env`.
 */
function buildEnv(mode: string): Record<string, string | undefined> {
  const out: Record<string, string> = {};
  for (const file of ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`]) {
    const path = resolve(typeof __dirname !== 'undefined' ? __dirname : process.cwd(), file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return { ...out, ...process.env };
}

const rpcPatterns = [...new Set(Object.values(RPC_URLS).flat().map((u) => `${new URL(u).origin}/*`))];

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: ({ mode }) => {
    const env = buildEnv(mode);
    const hosts = cardHosts(env.WXT_API_BASE, env.WXT_EXTRA_HOSTS);
    const flashblocks = flashblocksRpc(env.WXT_FLASHBLOCKS_RPC);
    return {
      name: 'JEBI — HEUNGBU',
      description: 'Run, compose and share JEBI cards right in your X timeline (GIWA Sepolia).',
      permissions: [
        // storage: the chosen wallet (MetaMask, OKX Wallet, …) is remembered across tabs and reloads,
        // and the run badge keeps its per-wallet read state (utils/notify).
        'storage',
        // alarms: the run badge checks /api/points/runs about every five minutes, on the API host above.
        'alarms',
      ],
      // The toolbar popup (entrypoints/popup) adds `action.default_popup`; WXT writes it from the entrypoint.
      host_permissions: [
        ...new Set([
          'https://x.com/*',
          'https://twitter.com/*',
          'https://t.co/*',
          // Every card host: the API base plus WXT_EXTRA_HOSTS.
          ...hostPermissionPatterns(hosts),
          // Receipt polling, balances and MOI name resolution, per chain.
          ...rpcPatterns,
          // WXT_FLASHBLOCKS_RPC (optional): fast GIWA receipts for the card's "confirmed" display.
          ...(flashblocks ? [`${new URL(flashblocks).origin}/*`] : []),
        ]),
      ],
      web_accessible_resources: [
        { resources: ['injected.js'], matches: ['https://x.com/*', 'https://twitter.com/*'] },
        // Geist + Geist Mono (OFL), read by the content script and registered with the FontFace API.
        { resources: ['fonts/*.woff2'], matches: ['https://x.com/*', 'https://twitter.com/*'] },
      ],
    };
  },
});
