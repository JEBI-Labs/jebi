/**
 * DEV / PROOF SCRIPT — not part of deployment. Sends real (testnet) transactions.
 *
 * Drives a running JEBI web app end to end against the deployed contracts: creates one card per
 * kind (ETH tip, routed NFT mint, SAE tETH buy, Ammora WETH buy, name), GETs and POSTs each, sends
 * the returned approvals and transaction from EXECUTOR_KEY, prints the router events and balances
 * (fee on the amount spent, vault credit, nothing left on the router), and claims MOI points.
 *
 *   APP_URL=http://localhost:3280 EXECUTOR_KEY=0x… CREATOR_KEY=0x… [SAE_TOKEN=0x…] \
 *     pnpm dlx vite-node@3.2.4 contracts/scripts/dev/smoke-cards.ts [pay] [mint] [sae] [ammora] [name]
 * CREATOR_KEY's address is used as the card creator (its key is not used to sign).
 */
import { createPublicClient, createWalletClient, http, parseAbi, formatEther, decodeEventLog, parseEther, type Hex, type Address } from '../../../packages/core/node_modules/viem';
import { privateKeyToAccount } from '../../../packages/core/node_modules/viem/accounts';
import { giwaSepolia, JEBI_DEPLOYMENTS, JEBI_ROUTER_ABI, PARTNER_ADDRESSES, AMMORA_CURVES } from '../../../packages/core/src/index';
const APP = process.env.APP_URL ?? 'http://localhost:3000';
const RPC = 'https://sepolia-rpc.giwa.io/';
const pub = createPublicClient({ chain: giwaSepolia, transport: http(RPC) });
const me = privateKeyToAccount(process.env.EXECUTOR_KEY as Hex);
const w2 = privateKeyToAccount(process.env.CREATOR_KEY as Hex);
const wallet = createWalletClient({ account: me, chain: giwaSepolia, transport: http(RPC) });
const R = JEBI_DEPLOYMENTS.router as Address, VAULT = JEBI_DEPLOYMENTS.feeVault as Address;
const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function claim()', 'function deposit() payable']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const only = process.argv.slice(2);
const want = (k: string) => !only.length || only.includes(k);
async function j(method: string, path: string, body?: unknown) {
  const res = await fetch(APP + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.json(); if (!res.ok) throw new Error(`${method} ${path} ${res.status}: ${JSON.stringify(t)}`); return t;
}
async function card(stages: unknown[], title: string) {
  const r = await j('POST', '/api/blinks', { template: 'chain', creator: w2.address, title, description: 'contracts v2 proof', icon: 'https://jebi.test/i.png', params: { stages } });
  return r.shortId as string;
}
async function sendTx(tx: { to: Hex; data: Hex; value: string }) {
  const hash = await wallet.sendTransaction({ to: tx.to, data: tx.data, value: BigInt(tx.value) });
  const rc = await pub.waitForTransactionReceipt({ hash });
  while ((await pub.getBlockNumber()) < rc.blockNumber) await sleep(1000);
  if (rc.status !== 'success') throw new Error('reverted ' + hash);
  return rc;
}
function routerEvents(rc: { logs: { address: string; data: Hex; topics: Hex[] }[] }) {
  return rc.logs.filter((l) => l.address.toLowerCase() === R.toLowerCase()).map((l) => { try { return decodeEventLog({ abi: JEBI_ROUTER_ABI, data: l.data, topics: l.topics as never }); } catch { return null; } }).filter(Boolean) as { eventName: string; args: Record<string, unknown> }[];
}
const show = (o: unknown) => JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
async function claim(shortId: string, txHash: Hex, stage: number) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(APP + '/api/points/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shortId, txHash, stage }) });
    const t = await res.json(); if (res.status !== 409) return `${res.status} ${show(t)}`; await sleep(2000);
  }
}
async function state(label: string, block: bigint, tokens: Address[] = []) {
  const at = { blockNumber: block };
  const eth = await pub.getBalance({ address: R, ...at });
  const tc = await pub.readContract({ address: R, abi: parseAbi(['function totalClaimable() view returns (uint256)']), functionName: 'totalClaimable', ...at });
  const out = [`  [${label}] router ETH ${eth} = totalClaimable ${tc}: ${eth === tc}`];
  for (const t of tokens) {
    out.push(`  token ${t}: router ${await pub.readContract({ address: t, abi: ERC20, functionName: 'balanceOf', args: [R], ...at })}, vault ${await pub.readContract({ address: t, abi: ERC20, functionName: 'balanceOf', args: [VAULT], ...at })}, claimable creator ${await pub.readContract({ address: R, abi: JEBI_ROUTER_ABI, functionName: 'claimableToken', args: [t, w2.address], ...at })} treasury ${await pub.readContract({ address: R, abi: JEBI_ROUTER_ABI, functionName: 'claimableToken', args: [t, JEBI_DEPLOYMENTS.admin as Address], ...at })}`);
  }
  console.log(out.join('\n'));
}
async function main() {
  console.log('executor', me.address, formatEther(await pub.getBalance({ address: me.address })), 'ETH; creator', w2.address);
  if (want('pay')) {
    const id = await card([{ blockId: 'jebi.eth.transfer', params: { recipient: w2.address } }], 'Tip (proof)');
    const get = await j('GET', `/api/calls/${id}`);
    console.log('\nETH card', id, 'GET commission', show(get.commission), 'stage', show(get.stages[0]));
    const post = await j('POST', `/api/calls/${id}?amount=0.00001`, { account: me.address });
    console.log('POST', post.message, show(post.commission));
    const rc = await sendTx(post.transaction);
    console.log('pay tx', rc.transactionHash, show(routerEvents(rc)));
    await state('after pay', rc.blockNumber);
    console.log('points', await claim(id, rc.transactionHash, 0));
  }
  if (want('mint')) {
    const id = await card([{ blockId: 'jebi.nft.mint', params: {} }], 'Mint (proof)');
    const post = await j('POST', `/api/calls/${id}`, { account: me.address });
    console.log('\nNFT card', id, 'POST', post.message, 'to', post.transaction.to);
    const rc = await sendTx(post.transaction);
    console.log('routed mint tx', rc.transactionHash, show(routerEvents(rc)));
    console.log('points', await claim(id, rc.transactionHash, 0));
  }
  if (want('sae')) {
    const SDOG = (process.env.SAE_TOKEN ?? '0x9dfC7ee2Fb3c999C41AfBACDA1adc37654197EA5') as Address;
    const id = await card([{ blockId: 'sae.teth.claim', params: {} }, { blockId: 'sae.launchpad.buy', params: { token: SDOG } }], 'SAE buy (proof)');
    const get = await j('GET', `/api/calls/${id}?stage=1`);
    console.log('\nSAE card', id, 'GET stage 1', show(get.stages[1]), show(get.commission));
    const post = await j('POST', `/api/calls/${id}?stage=1&amount=0.001`, { account: me.address });
    console.log('POST', post.message, show(post.commission));
    const teth = PARTNER_ADDRESSES.saeTestEth as Address;
    if ((await pub.readContract({ address: teth, abi: ERC20, functionName: 'balanceOf', args: [me.address] })) < BigInt(post.commission.total)) {
      const rc = await sendTx({ to: teth, data: '0x4e71d92d', value: '0' }); console.log('tETH claim', rc.transactionHash);
    }
    for (const a of post.approvals) console.log('approval', (await sendTx(a)).transactionHash);
    const out0 = await pub.readContract({ address: SDOG, abi: ERC20, functionName: 'balanceOf', args: [me.address] });
    const rc = await sendTx(post.transaction);
    console.log('SAE routeToken tx', rc.transactionHash, show(routerEvents(rc)));
    console.log('  user SDOG +', (await pub.readContract({ address: SDOG, abi: ERC20, functionName: 'balanceOf', args: [me.address], blockNumber: rc.blockNumber })) - out0, '; router SDOG', await pub.readContract({ address: SDOG, abi: ERC20, functionName: 'balanceOf', args: [R], blockNumber: rc.blockNumber }), '; router allowance to launchpad', await pub.readContract({ address: teth, abi: ERC20, functionName: 'allowance', args: [R, PARTNER_ADDRESSES.saeLaunchpad], blockNumber: rc.blockNumber }));
    await state('after SAE', rc.blockNumber, [teth]);
    console.log('points', await claim(id, rc.transactionHash, 1));
  }
  if (want('ammora')) {
    const curve = AMMORA_CURVES[0].value as Address;
    const id = await card([{ blockId: 'ammora.curve.buy', params: { curve } }], 'Ammora buy (proof)');
    const get = await j('GET', `/api/calls/${id}`);
    console.log('\nAmmora card', id, 'GET stage', show(get.stages[0]), show(get.commission));
    const post = await j('POST', `/api/calls/${id}?amount=0.0001`, { account: me.address });
    console.log('POST', post.message, show(post.commission));
    const weth = PARTNER_ADDRESSES.weth as Address;
    const have = await pub.readContract({ address: weth, abi: ERC20, functionName: 'balanceOf', args: [me.address] });
    if (have < BigInt(post.commission.total)) console.log('wrap', (await sendTx({ to: weth, data: '0xd0e30db0', value: (BigInt(post.commission.total) - have).toString() })).transactionHash);
    for (const a of post.approvals) console.log('approval', (await sendTx(a)).transactionHash);
    const w0 = await pub.readContract({ address: weth, abi: ERC20, functionName: 'balanceOf', args: [me.address] });
    const rc = await sendTx(post.transaction);
    const w1 = await pub.readContract({ address: weth, abi: ERC20, functionName: 'balanceOf', args: [me.address], blockNumber: rc.blockNumber });
    console.log('Ammora routeToken tx', rc.transactionHash, show(routerEvents(rc)), 'user WETH paid', w0 - w1);
    await state('after Ammora', rc.blockNumber, [weth]);
    console.log('points', await claim(id, rc.transactionHash, 0));
  }
  if (want('name')) {
    const id = await card([{ blockId: 'jebi.names.claim', params: {} }], 'Name (proof)');
    const get = await j('GET', `/api/calls/${id}`);
    console.log('\nName card', id, 'GET', get.label, show(get.links.calls[0]), show(get.stages[0].onchain));
    for (const acct of ['0x000000000000000000000000000000000000dEaD', me.address]) {
      const post = await j('POST', `/api/calls/${id}?name=proof-name`, { account: acct });
      try { await pub.call({ account: acct as Address, to: post.transaction.to, data: post.transaction.data }); console.log('POST', acct, post.message, '→ simulation OK'); }
      catch (e: any) { console.log('POST', acct, post.message, '→ simulation reverts', (e.walk?.((x: any) => x?.data)?.data ?? e.shortMessage)); }
    }
  }
  console.log('\nexecutor balance after', formatEther(await pub.getBalance({ address: me.address })));
}
main().catch((e) => { console.error(e); process.exit(1); });
