/**
 * Prepares the EntryPoint v0.9 paymaster (contracts/JebiPaymasterV09.sol) for the admin to sign in a
 * browser wallet. This script holds no key and never sends anything.
 *
 *   PAYMASTER_V09_SIGNER=0x… pnpm --filter @jebi/contracts paymaster-v09 [flags]
 *
 * No flag     Prints the unsigned transactions (from, to, value, data), simulates each one with
 *             eth_call and estimates its gas. Skips what the chain already shows.
 *  1. Deploy, through the deterministic deployment proxy 0x4e59…956C (an ordinary transaction with
 *     data, so any wallet or Safe can send it). The address depends only on the bytecode and the
 *     constructor arguments, so it is known before signing. The owner is a constructor argument:
 *     ADMIN owns the contract from its first block, whoever sends the transaction.
 *  2. Deposit: EntryPoint v0.9 `depositTo(paymaster)` with DEPOSIT ETH.
 * --serve[=PORT]   Also serves a page on http://127.0.0.1:PORT (default 8909) with one button per
 *             transaction for the wallet extension. It accepts only the ADMIN account on chain 91342.
 * --json=FILE Writes the transactions as eth_sendTransaction objects.
 * --record    After step 1 is mined: checks code, owner, signer and EntryPoint on chain, then writes
 *             the contract to the manifest (DEPLOY_TX=0x… required). Local files only. Next: `verify`.
 *
 * Env: PAYMASTER_V09_SIGNER (required, an address: use a key made for v0.9), ADMIN (default: the
 * manifest's admin), DEPOSIT (ETH, default 0.001), GIWA_RPC.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import {
  concat, createPublicClient, encodeDeployData, encodeFunctionData, formatEther, getAddress, getContractAddress, http, isAddress,
  numberToHex, parseEther, zeroHash, type Abi, type Address, type Hex,
} from '../../packages/core/node_modules/viem';
import { giwaSepolia } from '../../packages/core/src/chain';
import { ENTRY_POINT_ABI, VERIFYING_PAYMASTER_ABI } from '../../packages/core/src/paymaster';
import { ENTRY_POINT_V09 } from '../../packages/core/src/paymaster-v09';
import { readManifest, writeManifest } from './lib/manifest';

const RPC = process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/';
const CREATE2_PROXY: Address = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const ARTIFACT = 'contracts/JebiPaymasterV09.sol:JebiPaymasterV09';
const flag = (f: string) => process.argv.includes(f);
const option = (f: string) => process.argv.find((a) => a === f || a.startsWith(`${f}=`))?.slice(f.length + 1);

function address(name: string, fallback?: string): Address {
  const v = process.env[name]?.trim() || fallback;
  if (!v || !isAddress(v)) throw new Error(`${name} (an address) is required`);
  return getAddress(v);
}

export interface UnsignedTx { label: string; from: Address; to: Address; value: Hex; data: Hex; gas?: Hex }

async function main() {
  const m = readManifest();
  if (!m) throw new Error('no manifest');
  const admin = address('ADMIN', m.roles.admin);
  const signer = address('PAYMASTER_V09_SIGNER');
  const deposit = parseEther(process.env.DEPOSIT?.trim() || '0.001');
  const { abi, bytecode } = JSON.parse(readFileSync(join(__dirname, '..', 'artifacts', 'contracts', 'JebiPaymasterV09.sol', 'JebiPaymasterV09.json'), 'utf8')) as { abi: Abi; bytecode: Hex };
  const initCode = encodeDeployData({ abi, bytecode, args: [ENTRY_POINT_V09, signer, admin] });
  const paymaster = getContractAddress({ opcode: 'CREATE2', from: CREATE2_PROXY, salt: zeroHash, bytecode: initCode });

  const pub = createPublicClient({ chain: giwaSepolia, transport: http(RPC, { retryCount: 3, timeout: 20_000 }) });
  if ((await pub.getChainId()) !== m.chainId) throw new Error(`the RPC is not chain ${m.chainId}`);
  const deployed = !!(await pub.getCode({ address: paymaster }));
  console.log(`GIWA Sepolia via ${RPC}`);
  console.log(`admin (owner)     ${admin}  ${formatEther(await pub.getBalance({ address: admin }))} ETH`);
  console.log(`verifying signer  ${signer}${signer === getAddress(m.roles.paymasterSigner) ? '  (the v0.8 signer: a separate key is safer)' : ''}`);
  console.log(`EntryPoint v0.9   ${ENTRY_POINT_V09}`);
  console.log(`JebiPaymasterV09  ${paymaster}  ${deployed ? 'deployed' : 'not deployed yet'}\n`);

  if (deployed) {
    const read = (functionName: 'owner' | 'verifyingSigner' | 'entryPoint') => pub.readContract({ address: paymaster, abi: VERIFYING_PAYMASTER_ABI, functionName });
    const [owner, onchainSigner, entryPoint] = await Promise.all([read('owner'), read('verifyingSigner'), read('entryPoint')]);
    if (owner !== admin || onchainSigner !== signer || entryPoint !== ENTRY_POINT_V09) throw new Error(`unexpected state: owner ${owner}, signer ${onchainSigner}, entryPoint ${entryPoint}`);
    console.log('checked on chain: owner, verifying signer and EntryPoint are as above');
  }
  if (flag('--record')) {
    const hash = process.env.DEPLOY_TX?.trim() as Hex | undefined;
    if (!deployed) throw new Error('nothing to record: the paymaster has no code yet');
    if (!hash || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error('DEPLOY_TX (the deployment transaction hash) is required');
    const rc = await pub.getTransactionReceipt({ hash });
    if (rc.status !== 'success') throw new Error('that transaction reverted');
    m.external.entryPointV09 = ENTRY_POINT_V09;
    m.contracts.JebiPaymasterV09 = {
      address: paymaster, constructorArgs: [ENTRY_POINT_V09, signer, admin], deployTx: hash, block: Number(rc.blockNumber),
      deployer: getAddress(rc.from), verifiedSource: null, artifact: ARTIFACT,
    };
    writeManifest(m);
    return console.log('manifest and packages/core/src/deployments.ts updated. Next: pnpm --filter @jebi/contracts verify');
  }

  const txs: UnsignedTx[] = [];
  if (!deployed) txs.push({ label: `Deploy JebiPaymasterV09 at ${paymaster}`, from: admin, to: CREATE2_PROXY, value: '0x0', data: concat([zeroHash, initCode]) });
  const held = await pub.readContract({ address: ENTRY_POINT_V09, abi: ENTRY_POINT_ABI, functionName: 'balanceOf', args: [paymaster] });
  if (held < deposit) txs.push({ label: `Deposit ${formatEther(deposit - held)} ETH for its gas (EntryPoint v0.9 depositTo)`, from: admin, to: ENTRY_POINT_V09, value: numberToHex(deposit - held), data: encodeFunctionData({ abi: ENTRY_POINT_ABI, functionName: 'depositTo', args: [paymaster] }) });
  if (!txs.length) return console.log(`nothing to do: deployed, deposit ${formatEther(held)} ETH`);

  const gasPrice = await pub.getGasPrice();
  for (const [i, t] of txs.entries()) {
    const call = { account: t.from, to: t.to, value: BigInt(t.value), data: t.data };
    const gas = await pub.estimateGas(call);
    await pub.call(call);
    t.gas = numberToHex((gas * 12n) / 10n);
    console.log(`${i + 1}. ${t.label}`);
    console.log(`   from  ${t.from}\n   to    ${t.to}\n   value ${BigInt(t.value)} wei`);
    console.log(`   gas   ${gas} estimated (limit ${BigInt(t.gas)}), about ${formatEther(gas * gasPrice)} ETH at ${gasPrice} wei, plus the L1 data fee`);
    console.log(`   data  ${t.data}\n   simulated from the admin: ok\n`);
  }
  const file = option('--json');
  if (file) { writeFileSync(file, `${JSON.stringify(txs, null, 2)}\n`); console.log(`written to ${file}`); }
  if (flag('--serve') || option('--serve')) return serve(txs, admin, m.chainId, Number(option('--serve') || 8909));
  console.log('Nothing sent. Sign them in order from the admin wallet (--serve gives a local page for that).');
}

/** A local page for the admin's browser wallet: one button per prepared transaction. */
function serve(txs: UnsignedTx[], admin: Address, chainId: number, port: number) {
  const data = JSON.stringify({ txs, admin, chainId: numberToHex(chainId) }).replace(/</g, '\\u003c');
  const page = `<!doctype html><meta charset="utf-8"><title>JEBI v0.9 paymaster</title>
<style>body{font:16px/1.5 system-ui;max-width:760px;margin:40px auto;padding:0 16px}section{border:1px solid #999;padding:16px;margin:16px 0}code{overflow-wrap:anywhere}button{font:inherit;padding:8px 16px}details code{font-size:12px}</style>
<h1>JEBI v0.9 paymaster</h1><p>Admin: <code id="admin"></code>. Send the transactions in order; wait until each one is mined.</p><main></main>
<script>
const D=${data},eth=window.ethereum,main=document.querySelector('main');document.getElementById('admin').textContent=D.admin;
const el=(t,x)=>{const e=document.createElement(t);if(x)e.textContent=x;return e};
D.txs.forEach(({label,...tx},i)=>{const s=el('section'),b=el('button','Sign in wallet'),o=el('p'),d=el('details');
d.append(el('summary','Transaction data'),el('code',JSON.stringify(tx)));s.append(el('h2',(i+1)+'. '+label),b,o,d);main.append(s);
b.onclick=async()=>{b.disabled=true;try{if(!eth)throw Error('No wallet extension found in this browser.');
const [a]=await eth.request({method:'eth_requestAccounts'});if(a.toLowerCase()!==D.admin.toLowerCase())throw Error('Switch the wallet to the admin account. It is on '+a);
if(await eth.request({method:'eth_chainId'})!==D.chainId)await eth.request({method:'wallet_switchEthereumChain',params:[{chainId:D.chainId}]});
o.textContent='Sent: '+await eth.request({method:'eth_sendTransaction',params:[tx]});}catch(e){o.textContent=e.message;b.disabled=false}}});
</script>`;
  createServer((req, res) => {
    // Only this machine, by this name (a page elsewhere cannot reach it through DNS tricks).
    if (req.headers.host !== `127.0.0.1:${port}`) { res.writeHead(403).end(); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }).end(page);
  }).listen(port, '127.0.0.1', () => console.log(`Open http://127.0.0.1:${port} in the browser with the admin wallet. Ctrl+C stops it.`));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
