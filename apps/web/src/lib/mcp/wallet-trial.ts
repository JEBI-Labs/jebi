/**
 * TRIAL (off unless JEBI_WALLETCONNECT_PROJECT_ID is set): the tool `wallet_test` and its view, which
 * finds out whether a chat app lets a card reach a wallet without opening jebi.app. The card of
 * `show_card` is not involved. The view's script is mcp-view/wallet-trial.ts. Remove both, or build the
 * real thing from them, once the answer is in.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { baseUrl } from '../server-config';

export const WALLET_TRIAL_URI = 'ui://jebi/wallet-test-v1.html';
const MIME = 'text/html;profile=mcp-app';
const RELAY = ['wss://relay.walletconnect.org', 'wss://relay.walletconnect.com'];

const ROWS: [id: string, label: string, start: string][] = [
  ['script', 'Test', 'Not loaded. The chat app may block scripts from jebi.app'],
  ['here', 'Browser extension', 'Looking…'],
  ['relay', 'WalletConnect', 'Not tried yet'],
  ['wallet', 'Wallet app', '–'],
  ['giwa', 'GIWA Sepolia', '–'],
  ['prompt', 'Signature', '–'],
  ['store', 'Stay connected', '–'],
];

export function walletTrialHtml(projectId: string): string {
  const origin = new URL(baseUrl).origin;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>JEBI wallet test</title>
<style>
:root{color-scheme:light dark;--bg:#F8F6F1;--line:#C9C3B6;--text:#0C0B09;--text-2:#4D483F;--ok:#1F6B45;--no:#855000;--btn:#0C0B09;--on:#F5F2EA}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#141210;--line:#302B24;--text:#F5F2EA;--text-2:#AEA696;--ok:#6FCF97;--no:#F0AE3C;--btn:#F5F2EA;--on:#0B0A08}}
:root[data-theme="light"]{color-scheme:light}
:root[data-theme="dark"]{color-scheme:dark;--bg:#141210;--line:#302B24;--text:#F5F2EA;--text-2:#AEA696;--ok:#6FCF97;--no:#F0AE3C;--btn:#F5F2EA;--on:#0B0A08}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:transparent;color:var(--text);font:400 14px/20px ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
#app{max-width:500px;padding:16px;border:1px solid var(--line);border-radius:20px;background:var(--bg)}
h1{margin:0;font-size:17px;line-height:24px;font-weight:600}
p{margin:4px 0 12px;color:var(--text-2)}
dl{margin:0 0 12px}dl>div{display:grid;grid-template-columns:128px minmax(0,1fr);gap:12px;padding:8px 0;border-bottom:1px solid var(--line)}
dt{color:var(--text-2)}dd{margin:0;overflow-wrap:anywhere}
[data-state="yes"] dd{color:var(--ok)}[data-state="no"] dd{color:var(--no)}
button{width:100%;min-height:44px;margin-top:8px;padding:0 16px;border:1px solid var(--line);border-radius:999px;background:none;color:var(--text);font:inherit;font-weight:500;cursor:pointer}
button.main{border-color:var(--btn);background:var(--btn);color:var(--on)}button:disabled{opacity:.5;cursor:default}
button:focus-visible{outline:2px solid var(--text);outline-offset:2px}
canvas{display:block;margin:0 auto 4px;border-radius:12px}
textarea{width:100%;height:72px;margin-top:8px;font:12px/16px ui-monospace,monospace}
</style></head>
<body><main id="app" data-project="${projectId}">
<h1>JEBI wallet test</h1>
<p>Checks whether your wallet can be opened from this chat. Nothing is sent and nothing is paid. You are asked to sign one test message.</p>
<dl>${ROWS.map(([id, label, start]) => `<div id="${id}" data-state="wait"><dt>${label}</dt><dd>${start}</dd></div>`).join('')}</dl>
<button id="use-here" type="button" class="main" hidden>Open the extension in this window</button>
<button id="start" type="button" class="main" disabled>Connect a wallet app</button>
<div id="pair" hidden>
<canvas id="qr" role="img" aria-label="WalletConnect code to scan with your wallet"></canvas>
<button id="open-metamask" type="button">Open MetaMask on this phone</button>
<button id="copy" type="button">Copy the connection link</button>
</div>
<textarea id="uri" readonly hidden aria-label="Connection link"></textarea>
<button id="sign" type="button" class="main" hidden>Ask for a test signature</button>
</main><script src="${origin}/mcp/wallet-trial.js"></script></body></html>`;
}

export function registerWalletTrial(server: McpServer, projectId: string) {
  server.registerTool('wallet_test', {
    title: 'Test opening a wallet',
    description: 'Shows a test that checks whether the person\'s wallet can be opened from this chat app. For JEBI\'s own testing: use it only when the person asks for the JEBI wallet test. It sends no transaction.',
    annotations: { title: 'Test opening a wallet', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    _meta: { ui: { resourceUri: WALLET_TRIAL_URI, visibility: ['model'] }, 'ui/resourceUri': WALLET_TRIAL_URI },
  }, () => ({ content: [{ type: 'text' as const, text: 'The wallet test is shown in the chat. The person follows it there and tells you which lines are green. If nothing is shown, this chat app cannot show it.' }] }));
  const meta = { ui: { csp: { resourceDomains: [new URL(baseUrl).origin], connectDomains: RELAY }, prefersBorder: false } };
  server.registerResource('jebi-wallet-test', WALLET_TRIAL_URI, { title: 'JEBI wallet test', mimeType: MIME, _meta: meta },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: MIME, text: walletTrialHtml(projectId), _meta: meta }] }));
}
