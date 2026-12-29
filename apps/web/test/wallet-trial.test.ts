/** The wallet test tool (lib/mcp/wallet-trial.ts): absent unless switched on, and limited to the relay when it is. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/client';

const ID = '0123456789abcdef0123456789abcdef';
async function connect(projectId: string) {
  vi.resetModules();
  delete (globalThis as { jebiConfig?: unknown }).jebiConfig; // the settings are read once per process
  vi.stubEnv('JEBI_WALLETCONNECT_PROJECT_ID', projectId);
  const { createJebiMcpServer } = await import('../src/lib/mcp/server');
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createJebiMcpServer().connect(b);
  const client = new Client({ name: 't', version: '1' });
  await client.connect(a);
  return client;
}
afterEach(() => vi.unstubAllEnvs());

describe('wallet_test', () => {
  it('does not exist without a project id, or with one that is not one', async () => {
    for (const id of ['', 'nope', `${ID}"><script>`]) {
      const c = await connect(id);
      expect((await c.listTools()).tools.map((t) => t.name)).not.toContain('wallet_test');
      expect((await c.listResources()).resources.map((r) => r.uri)).not.toContain('ui://jebi/wallet-test-v1.html');
    }
  });

  it('shows a page that may reach only this site and the relay', async () => {
    const c = await connect(ID);
    expect((await c.listTools()).tools.find((t) => t.name === 'wallet_test')?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    const { contents: [doc] } = await c.readResource({ uri: 'ui://jebi/wallet-test-v1.html' }) as unknown as { contents: { text: string; _meta: { ui: { csp: Record<string, string[]> } } }[] };
    expect(doc._meta.ui.csp.connectDomains).toEqual(['wss://relay.walletconnect.org', 'wss://relay.walletconnect.com']);
    expect(doc._meta.ui.csp.resourceDomains).toHaveLength(1);
    expect(doc.text).toContain(`data-project="${ID}"`);
    expect(doc.text.match(/<script/g)).toHaveLength(1);
  });
});
