/**
 * Prepares the Korean demo cards' contracts (docs/demo-cards.md) for the admin to sign in a browser
 * wallet. This script holds no key and never sends anything. JebiProofPass (proof-pass.ts) comes first.
 *
 *   KPROOF_SIGNER=0x… pnpm --filter @jebi/contracts demo-cards [flags]
 *
 * No flag     Prints the unsigned transactions: four deployments through the deterministic deployment
 *             proxy (dKRW and one JebiEventPass per event), then setGate for each gate the cards use.
 *             Skips what the chain already shows.
 * --plan      Writes the future addresses to the manifest and packages/core/src/deployments.ts.
 * --serve[=PORT]   A page on http://127.0.0.1:PORT (default 8911) with one button per transaction.
 * --json=FILE Writes the transactions as eth_sendTransaction objects.
 * --record    After all are mined: checks them on chain and completes the manifest (KRW_TX, CREW_TX,
 *             MEETUP_TX, WHISKY_TX: the deployment transaction hashes). Next: `verify`.
 * --check-in=crew|meetup   The host's transaction that opens a check-in: CODE (6 to 12 capital letters or
 *             digits, shown at the venue), HOURS (how long from now, default 3). Works with --serve.
 *
 * Env: KPROOF_SIGNER (the gates' signer, the one of proof-pass), ADMIN (default: the manifest's admin; the
 * events' host and dKRW's owner), GIWA_RPC.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  concat, createPublicClient, encodeDeployData, encodeFunctionData, getAddress, getContractAddress, http, isAddress, keccak256,
  numberToHex, toHex, zeroHash, type Abi, type Address, type Hex,
} from '../../packages/core/node_modules/viem';
import { giwaSepolia } from '../../packages/core/src/chain';
import { DEMO_EVENTS, EVENT_PASS_ABI } from '../../packages/core/src/demo-cards';
import { BLOCK_GATES, KOREAN_ID_GATE, PROOF_PASS_ABI, gateConfig } from '../../packages/core/src/kproof';
import { serve, type UnsignedTx } from './lib/admin-page';
import { readManifest, writeManifest } from './lib/manifest';

const CREATE2_PROXY: Address = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const flag = (f: string) => process.argv.includes(f);
const option = (f: string) => process.argv.find((a) => a === f || a.startsWith(`${f}=`))?.slice(f.length + 1);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function plan(name: string, contract: string, args: unknown[], env: string) {
  const { abi, bytecode } = JSON.parse(readFileSync(join(__dirname, '..', 'artifacts', 'contracts', `${contract}.sol`, `${contract}.json`), 'utf8')) as { abi: Abi; bytecode: Hex };
  const initCode = encodeDeployData({ abi, bytecode, args });
  return { name, contract, args, env, initCode, address: getContractAddress({ opcode: 'CREATE2', from: CREATE2_PROXY, salt: zeroHash, bytecode: initCode }) };
}

async function main() {
  const m = readManifest();
  if (!m) throw new Error('no manifest');
  const admin = getAddress(process.env.ADMIN?.trim() || m.roles.admin);
  const pass = m.contracts.JebiProofPass?.address as Address | undefined;
  if (!pass) throw new Error('JebiProofPass is not planned: run proof-pass --plan first');
  const krw = plan('JebiDemoKRW', 'JebiDemoKRW', [admin, pass, KOREAN_ID_GATE.id], 'KRW_TX');
  const event = (name: string, key: keyof typeof DEMO_EVENTS, blockId: string, env: string) => {
    const e = DEMO_EVENTS[key];
    const terms = { currency: krw.address, price: e.price, commissionBps: e.commissionBps, host: admin, maxSupply: String(e.maxSupply), checkIn: e.checkIn, line: e.line };
    return plan(name, 'JebiEventPass', [e.name, e.symbol, pass, BLOCK_GATES[blockId].map((g) => g.id), terms], env);
  };
  const crew = event('CrewPass', 'crew', 'jebi.crew.check-in', 'CREW_TX');
  const meetup = event('MeetupPass', 'meetup', 'jebi.meetup.check-in', 'MEETUP_TX');
  const whisky = event('WhiskyPass', 'whisky', 'jebi.whisky.buy', 'WHISKY_TX');
  const all = [krw, crew, meetup, whisky];
  console.log(`admin          ${admin}\n${all.map((c) => `${c.name.padEnd(14)} ${c.address}`).join('\n')}`);

  if (flag('--plan')) {
    for (const c of all) {
      if (m.contracts[c.name]?.deployTx) throw new Error(`${c.name} is already recorded as deployed`);
      m.contracts[c.name] = { address: c.address, constructorArgs: c.args, deployTx: null, block: null, deployer: null, verifiedSource: null, artifact: `contracts/${c.contract}.sol:${c.contract}` };
    }
    writeManifest(m);
    return console.log('manifest and packages/core/src/deployments.ts updated');
  }
  for (const c of all) if (m.contracts[c.name]?.address !== c.address) throw new Error(`the manifest has another ${c.name}: run --plan`);

  const pub = createPublicClient({ chain: giwaSepolia, transport: http(process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/', { retryCount: 3, timeout: 20_000 }) });
  if ((await pub.getChainId()) !== m.chainId) throw new Error(`the RPC is not chain ${m.chainId}`);
  const has = async (a: Address) => !!(await pub.getCode({ address: a }));
  const txs: UnsignedTx[] = [];
  const add = async (label: string, to: Address, data: Hex) => {
    const gas = await pub.estimateGas({ account: admin, to, data }); // also a simulation: it throws when the call would fail
    txs.push({ label, from: admin, to, value: '0x0', data, gas: numberToHex((gas * 12n) / 10n) });
  };

  const opening = option('--check-in');
  if (opening !== undefined) {
    const at = { crew, meetup }[opening];
    const code = process.env.CODE?.trim() ?? '';
    const hours = Number(process.env.HOURS || 3);
    if (!at) throw new Error('--check-in needs crew or meetup');
    if (!/^[A-Z0-9]{6,12}$/.test(code)) throw new Error('CODE must be 6 to 12 capital letters or digits');
    if (!(hours > 0 && hours <= 24)) throw new Error('HOURS must be more than 0 and at most 24');
    if (!(await has(at.address))) throw new Error(`${at.name} is not deployed`);
    const now = Number((await pub.getBlock()).timestamp);
    await add(`Open the ${opening} check-in for ${hours} hours`, at.address, encodeFunctionData({ abi: EVENT_PASS_ABI, functionName: 'setCheckIn', args: [keccak256(toHex(code)), BigInt(now), BigInt(now + Math.round(hours * 3600))] }));
  } else {
    if (!(await has(pass))) throw new Error('JebiProofPass is not deployed: finish proof-pass first');
    const signer = process.env.KPROOF_SIGNER?.trim() ?? '';
    if (!isAddress(signer)) throw new Error('KPROOF_SIGNER (an address) is required');
    const up = await Promise.all(all.map((c) => has(c.address)));
    const gates = [...new Set([krw.args[2] as Hex, ...[crew, meetup, whisky].flatMap((c) => c.args[3] as Hex[])])]
      .map((id) => Object.values(BLOCK_GATES).flat().find((g) => g.id === id)!);
    const missing: typeof gates = [];
    for (const g of gates) {
      const want = gateConfig(g, getAddress(signer));
      if (!(await has(want.verifier))) throw new Error(`KProof's verifier for ${g.slug} has no code on this chain`);
      const [verifier, gateSigner, scope, question, statusKey] = await pub.readContract({ address: pass, abi: PROOF_PASS_ABI, functionName: 'gates', args: [g.id] });
      if (!(same(verifier, want.verifier) && same(gateSigner, want.signer) && same(scope, want.scope) && same(question, want.question) && same(statusKey, want.statusKey))) missing.push(g);
    }
    console.log(`on chain       ${all.map((c, i) => `${c.name} ${up[i] ? 'yes' : 'no'}`).join(', ')}, gates ${gates.length - missing.length} of ${gates.length}\n`);

    if (flag('--record')) {
      if (up.includes(false) || missing.length) throw new Error('not everything is on chain yet');
      for (const c of all) {
        const hash = process.env[c.env]?.trim() as Hex | undefined;
        if (!hash || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error(`${c.env} (a transaction hash) is required`);
        const [rc, tx] = await Promise.all([pub.getTransactionReceipt({ hash }), pub.getTransaction({ hash })]);
        if (rc.status !== 'success' || !same(tx.input, concat([zeroHash, c.initCode]))) throw new Error(`${c.env} is not the deployment of ${c.name}`);
        Object.assign(m.contracts[c.name], { deployTx: hash, block: Number(rc.blockNumber), deployer: getAddress(rc.from) });
      }
      writeManifest(m);
      return console.log('checked on chain; manifest completed. Next: pnpm --filter @jebi/contracts verify');
    }
    for (const [i, c] of all.entries()) if (!up[i]) await add(`Deploy ${c.name} at ${c.address}`, CREATE2_PROXY, concat([zeroHash, c.initCode]));
    for (const g of missing) await add(`Set the gate ${g.slug} (${g.audience})`, pass, encodeFunctionData({ abi: PROOF_PASS_ABI, functionName: 'setGate', args: [g.id, gateConfig(g, getAddress(signer))] }));
  }
  if (!txs.length) return console.log('nothing to do');

  for (const [i, t] of txs.entries()) console.log(`${i + 1}. ${t.label}\n   to ${t.to}, gas limit ${BigInt(t.gas!)} (simulated: ok)`);
  const file = option('--json');
  if (file) { writeFileSync(file, `${JSON.stringify(txs, null, 2)}\n`); console.log(`written to ${file}`); }
  if (flag('--serve') || option('--serve')) return serve('JEBI Korean demo cards', txs, admin, m.chainId, Number(option('--serve') || 8911));
  console.log('Nothing sent. Sign them in order from the admin wallet, each after the one before is mined.');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
