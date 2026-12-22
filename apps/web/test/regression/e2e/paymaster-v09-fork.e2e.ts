/**
 * EntryPoint v0.9 sponsorship end to end on a LOCAL FORK of GIWA Sepolia: the real EntryPoint v0.9,
 * GIWASmartAccountFactory, GIWASmartAccount and JebiNFT, the real route handlers and a throwaway
 * PostgreSQL database. Nothing is sent to the public chain or to the public bundler.
 *
 *   createdb jebi_audit_v09 && DATABASE_URL=postgresql://…/jebi_audit_v09 npx prisma migrate deploy
 *   pnpm --filter @jebi/contracts build
 *   ANVIL=/path/to/anvil DATABASE_URL=postgresql://…/jebi_audit_v09 \
 *     npx vitest run --config test/regression/e2e/vitest.e2e.config.mts test/regression/e2e/paymaster-v09-fork.e2e.ts
 *
 * The paymaster is deployed with the unsigned transactions contracts/scripts/paymaster-v09.ts prints
 * for the admin, sent here by anvil's impersonation. The public bundler is replaced by a small local
 * one that sends handleOps from a throwaway key. All keys are made per run. The client side is viem's
 * own bundler and paymaster client, as a passkey UI would use it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { createPublicClient, createTestClient, createWalletClient, encodeFunctionData, http, numberToHex, parseAbi, type Hex } from 'viem';
import { createBundlerClient, createPaymasterClient, entryPoint09Abi, toSmartAccount, type UserOperation } from 'viem/account-abstraction';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  CHAIN_ID, ENTRY_POINT_ABI, ENTRY_POINT_V09, GIWA_ACCOUNT_IMPLEMENTATION, ERC1967_IMPLEMENTATION_SLOT, JEBI_NFT_ADDRESS, SIMPLE_ACCOUNT_ABI,
  encodePasskeySignature, giwaAccountAddress, giwaAccountFactoryArgs, giwaSepolia, packUserOp, passkeyOwner, userOpHashV09, type RpcUserOperation,
} from '@jebi/core';
import { createSoftwarePasskey, type SoftwarePasskey } from '../../../../../contracts/scripts/lib/software-passkey';

if (!/audit/.test(process.env.DATABASE_URL ?? '')) throw new Error('set DATABASE_URL to a throwaway *audit* database');
if (!process.env.ANVIL) throw new Error('set ANVIL to the anvil binary');

const ROOT = join(__dirname, '../../../../..');
const RPC = 'http://127.0.0.1:8597';
const BUNDLER = 'http://127.0.0.1:8598/';
const signerKey = generatePrivateKey();
const operator = privateKeyToAccount(generatePrivateKey()); // the stand-in bundler
const NFT = parseAbi(['function mint(address to) returns (uint256)', 'function balanceOf(address) view returns (uint256)']);
const chain = { ...giwaSepolia, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC, { timeout: 60_000 }) });
const test = createTestClient({ chain, mode: 'anvil', transport: http(RPC, { timeout: 60_000 }) });
const wallet = createWalletClient({ account: operator, chain, transport: http(RPC, { timeout: 60_000 }) });

let anvil: ChildProcess, bundler: Server, paymaster: Hex;
let prisma: typeof import('../../../src/lib/db').prisma;
type Handler = (req: NextRequest) => Promise<Response>;
let routes: Record<string, Handler>;
/** How the stand-in bundler answers a send: normally, or by dropping the connection after it sent. */
let dropAnswer = false;
const sends: Hex[] = [];
const gas: Record<string, number> = {};

async function standInBundler(method: string, params: unknown[]): Promise<unknown> {
  if (method === 'rundler_maxPriorityFeePerGas') return '0x186a0';
  // What the public bundler answered for a new one-passkey account on 2026-12-22.
  if (method === 'eth_estimateUserOperationGas') return { preVerificationGas: numberToHex(62_500n), verificationGasLimit: numberToHex(350_640n), callGasLimit: numberToHex(80_000n), paymasterVerificationGasLimit: null };
  if (method !== 'eth_sendUserOperation') throw new Error(`unexpected ${method}`);
  const op = packUserOp(params[0] as RpcUserOperation);
  const call = { address: ENTRY_POINT_V09, abi: ENTRY_POINT_ABI, functionName: 'handleOps', args: [[op], operator.address], gas: 2_000_000n } as const;
  await pub.simulateContract({ ...call, account: operator }); // a bundler checks before it accepts
  const hash = await wallet.writeContract(call);
  await pub.waitForTransactionReceipt({ hash });
  sends.push(hash);
  return userOpHashV09(params[0] as RpcUserOperation, CHAIN_ID);
}

beforeAll(async () => {
  anvil = spawn(process.env.ANVIL!, ['--fork-url', process.env.FORK_RPC ?? 'https://sepolia-rpc.giwa.io', '--chain-id', String(CHAIN_ID), '--port', '8597', '--network', 'optimism'], { stdio: 'ignore' });
  for (let i = 0; ; i++) {
    try { await pub.getBlockNumber(); break; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 1000)); }
  }
  const signer = privateKeyToAccount(signerKey).address;
  const file = join(mkdtempSync(join(tmpdir(), 'jebi-v09-')), 'txs.json');
  execFileSync(join(ROOT, 'node_modules/.pnpm/node_modules/.bin/vite-node'), ['contracts/scripts/paymaster-v09.ts', `--json=${file}`], { cwd: ROOT, env: { ...process.env, GIWA_RPC: RPC, PAYMASTER_V09_SIGNER: signer }, stdio: 'pipe' });
  const txs = JSON.parse(readFileSync(file, 'utf8')) as { label: string; from: Hex; to: Hex; value: Hex; data: Hex; gas: Hex }[];
  expect(txs).toHaveLength(2);
  paymaster = /0x[0-9a-fA-F]{40}/.exec(txs[0].label)![0] as Hex;
  await test.impersonateAccount({ address: txs[0].from });
  for (const [i, { label: _label, ...tx }] of txs.entries()) {
    // GIWA's real gas price; anvil would suggest 1 gwei.
    const hash = await pub.request({ method: 'eth_sendTransaction', params: [{ ...tx, maxFeePerGas: '0x1e8480', maxPriorityFeePerGas: '0xf4240' }] } as never) as Hex;
    const rc = await pub.waitForTransactionReceipt({ hash });
    expect(rc.status).toBe('success');
    gas[i ? 'admin deposit' : 'admin deploy'] = Number(rc.gasUsed);
  }
  await test.setBalance({ address: operator.address, value: 10n ** 18n });

  bundler = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; }).on('end', async () => {
      const { id, method, params } = JSON.parse(raw);
      const body = await standInBundler(method, params).then((result) => ({ result }), (e: Error) => ({ error: { code: -32500, message: e.message } }));
      if (dropAnswer && method === 'eth_sendUserOperation') { req.socket.destroy(); return; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id, ...body }));
    });
  }).listen(8598, '127.0.0.1');

  Object.assign(process.env, {
    NEXT_PUBLIC_BASE_URL: 'http://localhost:3330', GIWA_RPC: RPC, JEBI_RATE_LIMIT: 'false',
    JEBI_PAYMASTER_V09: paymaster, JEBI_PAYMASTER_V09_SIGNER_KEY: signerKey, JEBI_PAYMASTER_V09_REQUIRE_DOJANG: 'false',
    JEBI_PAYMASTER_V09_DAILY_NEW_ACCOUNTS: '3', JEBI_BUNDLER_V09_URL: BUNDLER,
  });
  prisma = (await import('../../../src/lib/db')).prisma;
  routes = {
    'https://jebi.test/api/paymaster/v09': (await import('../../../src/app/api/paymaster/v09/route')).POST,
    'https://jebi.test/api/bundler/v09': (await import('../../../src/app/api/bundler/v09/route')).POST,
    'https://jebi.test/api/health': (await import('../../../src/app/api/health/route')).GET as unknown as Handler,
  };
  await prisma.sponsoredCall.deleteMany({ where: { kind: { startsWith: 'userop09' } } });
  await prisma.blink.deleteMany({ where: { shortId: 'forkmint' } });
  await prisma.blink.create({ data: { shortId: 'forkmint', template: 'chain', creator: '0x664bb672e306dc304adae5f0d0663844feb74984', title: 'fork', description: 'fork', icon: 'http://localhost:3330/card-icon.png', params: JSON.stringify({ stages: [{ blockId: 'jebi.nft.mint', params: {} }] }), legacy: true } });
}, 180_000);

afterAll(async () => {
  console.log('gas on the fork:', JSON.stringify(gas));
  bundler?.close();
  anvil?.kill();
  await prisma?.$disconnect();
});

const toRoute = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = url instanceof Request ? url.url : String(url);
  return routes[u](new NextRequest(u, { method: init?.method, body: init?.body as string, headers: init?.headers as HeadersInit }));
}) as typeof fetch;
async function rpc(path: string, method: string, params: unknown[]) {
  return (await toRoute(`https://jebi.test${path}`, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json() as Promise<{ result?: never; error?: { code: number; message: string } }>;
}

/** The client a passkey UI builds: viem's smart account over @jebi/core's helpers. */
async function passkeyClient(key: SoftwarePasskey) {
  const owners = [passkeyOwner(key.x, key.y)];
  const address = giwaAccountAddress(owners, 0n);
  const account = await toSmartAccount({
    client: pub,
    entryPoint: { abi: entryPoint09Abi, address: ENTRY_POINT_V09, version: '0.9' },
    getAddress: async () => address,
    getFactoryArgs: async () => giwaAccountFactoryArgs(owners, 0n),
    encodeCalls: async (calls) => encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: 'execute', args: [calls[0].to, calls[0].value ?? 0n, calls[0].data ?? '0x'] }),
    getStubSignature: async () => encodePasskeySignature(key.sign(`0x${'ab'.repeat(32)}`)),
    signMessage: async () => { throw new Error('not used'); },
    signTypedData: async () => { throw new Error('not used'); },
    signUserOperation: async (op) => {
      const hash = userOpHashV09(toRpc({ ...op, sender: address } as UserOperation), CHAIN_ID);
      return encodePasskeySignature(key.sign(hash));
    },
    // GIWA's official SDK asks for at least this much for a passkey account.
    userOperation: { estimateGas: async () => ({ verificationGasLimit: 800_000n }) },
  });
  const client = createBundlerClient({
    account, client: pub, chain, pollingInterval: 200, transport: http('https://jebi.test/api/bundler/v09', { fetchFn: toRoute, retryCount: 0 }),
    paymaster: createPaymasterClient({ transport: http('https://jebi.test/api/paymaster/v09', { fetchFn: toRoute, retryCount: 0 }) }),
    paymasterContext: { card: 'forkmint', stage: 0 },
    userOperation: {
      estimateFeesPerGas: async () => {
        const f = (await rpc('/api/bundler/v09', 'jebi_getUserOperationGasPrice', [])).result! as { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex };
        return { maxFeePerGas: BigInt(f.maxFeePerGas), maxPriorityFeePerGas: BigInt(f.maxPriorityFeePerGas) };
      },
    },
  });
  const mint = { to: JEBI_NFT_ADDRESS, data: encodeFunctionData({ abi: NFT, functionName: 'mint', args: [address] }) } as const;
  return { address, client, mint, account };
}
const h = (v: bigint | undefined) => (v === undefined ? undefined : numberToHex(v));
function toRpc(op: UserOperation): RpcUserOperation {
  const o = op as UserOperation<'0.9'>;
  return {
    sender: o.sender, nonce: h(o.nonce)!, factory: o.factory, factoryData: o.factoryData, callData: o.callData, callGasLimit: h(o.callGasLimit)!,
    verificationGasLimit: h(o.verificationGasLimit)!, preVerificationGas: h(o.preVerificationGas)!, maxFeePerGas: h(o.maxFeePerGas)!, maxPriorityFeePerGas: h(o.maxPriorityFeePerGas)!,
    paymaster: o.paymaster, paymasterVerificationGasLimit: h(o.paymasterVerificationGasLimit), paymasterPostOpGasLimit: h(o.paymasterPostOpGasLimit), paymasterData: o.paymasterData, signature: o.signature,
  };
}
const depositOf = () => pub.readContract({ address: ENTRY_POINT_V09, abi: ENTRY_POINT_ABI, functionName: 'balanceOf', args: [paymaster] });
const minted = (a: Hex) => pub.readContract({ address: JEBI_NFT_ADDRESS, abi: NFT, functionName: 'balanceOf', args: [a] });

describe('v0.9 sponsorship on a fork of GIWA Sepolia', () => {
  const key = createSoftwarePasskey();

  it('a passkey account with 0 ETH is created and mints in one sponsored operation, through viem\'s own client', async () => {
    const { address, client, mint } = await passkeyClient(key);
    expect(await pub.getCode({ address })).toBeUndefined();
    const before = await depositOf();
    const hash = await client.sendUserOperation({ calls: [mint] });
    const receipt = await client.waitForUserOperationReceipt({ hash, timeout: 60_000 });
    expect(receipt.success).toBe(true);
    expect(receipt.sender.toLowerCase()).toBe(address.toLowerCase());
    expect(await pub.getCode({ address })).toMatch(/^0x363d3d37/);
    expect(BigInt((await pub.getStorageAt({ address, slot: ERC1967_IMPLEMENTATION_SLOT }))!)).toBe(BigInt(GIWA_ACCOUNT_IMPLEMENTATION));
    expect(await minted(address)).toBe(1n);
    // The account paid nothing and never held anything; the paymaster's deposit paid exactly the event's cost.
    expect(await pub.getBalance({ address })).toBe(0n);
    expect(before - (await depositOf())).toBe(receipt.actualGasCost);
    gas['new account: actualGasUsed'] = Number(receipt.actualGasUsed);
    gas['new account: handleOps gasUsed'] = Number(receipt.receipt.gasUsed);
    gas['new account: cost wei'] = Number(receipt.actualGasCost);
    const status = (await rpc('/api/bundler/v09', 'jebi_getUserOperationStatus', [hash])).result!;
    expect(status).toMatchObject({ state: 'sealed', success: true, transactionHash: sends[0] });
    const row = await prisma.sponsoredCall.findUnique({ where: { userOpHash: hash } });
    expect(row).toMatchObject({ kind: 'userop09-new', status: 'mined', txHash: null });
  });

  it('the bundler\'s answer is lost after it sent: no error, no second send, and the chain gives the result', async () => {
    const { address, client, mint } = await passkeyClient(key);
    dropAnswer = true;
    const count = sends.length;
    const hash = await client.sendUserOperation({ calls: [mint] });
    dropAnswer = false;
    const receipt = await client.waitForUserOperationReceipt({ hash, timeout: 60_000 });
    expect(receipt.success).toBe(true);
    expect(sends.length).toBe(count + 1);
    expect(await minted(address)).toBe(2n);
    expect(await pub.getBalance({ address })).toBe(0n);
    gas['deployed account: actualGasUsed'] = Number(receipt.actualGasUsed);
    gas['deployed account: handleOps gasUsed'] = Number(receipt.receipt.gasUsed);
  });

  it('the daily limit per account holds, across client retries', async () => {
    const { client, mint } = await passkeyClient(key);
    await expect(client.sendUserOperation({ calls: [mint] })).rejects.toThrow(/used its sponsored operations for today/);
  });

  it('refuses an operation changed after JEBI signed it, and a second send of the same one', async () => {
    const other = createSoftwarePasskey();
    const { client, mint, account } = await passkeyClient(other);
    const op = await client.prepareUserOperation({ calls: [mint] });
    const good = toRpc({ ...op, signature: await account.signUserOperation(op as never) } as UserOperation);
    // The server's hash, viem's hash and the EntryPoint's hash are the same thing.
    expect(await pub.readContract({ address: ENTRY_POINT_V09, abi: ENTRY_POINT_ABI, functionName: 'getUserOpHash', args: [packUserOp(good)] })).toBe(userOpHashV09(good, CHAIN_ID));
    const count = sends.length;
    const bad = await rpc('/api/bundler/v09', 'eth_sendUserOperation', [{ ...good, callGasLimit: '0x30d40' }, ENTRY_POINT_V09]);
    expect(bad.error?.message).toMatch(/live JEBI paymaster signature/);
    expect(sends.length).toBe(count);
    const [a, b] = await Promise.all([0, 1].map(() => rpc('/api/bundler/v09', 'eth_sendUserOperation', [good, ENTRY_POINT_V09])));
    expect([a, b].filter((r) => r.result)).toHaveLength(1);
    expect([a, b].find((r) => r.error)?.error?.message).toMatch(/already sent/);
    expect(sends.length).toBe(count + 1);
    // A wrong passkey: the paymaster signature is fine, the account refuses (AA24), the bundler says no.
    const third = createSoftwarePasskey();
    const c = await passkeyClient(third);
    const op3 = await c.client.prepareUserOperation({ calls: [c.mint] });
    const forged = toRpc({ ...op3, signature: await account.signUserOperation(op3 as never) } as UserOperation);
    const refused = await rpc('/api/bundler/v09', 'eth_sendUserOperation', [forged, ENTRY_POINT_V09]);
    expect(refused.error).toMatchObject({ code: -32500, message: expect.stringMatching(/^the bundler refused the operation/) });
    const state = (await rpc('/api/bundler/v09', 'jebi_getUserOperationStatus', [userOpHashV09(forged, CHAIN_ID)])).result!;
    expect(state).toEqual({ state: 'refused' });
    expect(await minted(c.address)).toBe(0n);
  });

  it('new accounts have their own daily limit, and concurrent requests cannot pass it', async () => {
    await prisma.sponsoredCall.deleteMany({ where: { kind: { startsWith: 'userop09' } } });
    const results = await Promise.allSettled(Array.from({ length: 6 }, async () => {
      const { client, mint } = await passkeyClient(createSoftwarePasskey());
      return client.prepareUserOperation({ calls: [mint] });
    }));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(results.filter((r) => r.status === 'rejected').every((r) => /sponsored new accounts are used up/.test(String((r as PromiseRejectedResult).reason)))).toBe(true);
    const health = await (await routes['https://jebi.test/api/health'](new NextRequest('https://jebi.test/api/health'))).json();
    expect(health.features).toMatchObject({ paymasterV09: true, bundlerV09: true, paymaster: false, bundler: false });
    expect(health.paymasterV09.deposit).toBe('low'); // 0.001 ETH: above the 0.0005 floor, below 4 × it
  });
});
