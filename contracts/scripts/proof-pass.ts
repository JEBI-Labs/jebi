/**
 * Prepares JebiProofPass and JebiTicket (docs/kproof.md) for the admin to sign in a browser wallet.
 * This script holds no key and never sends anything.
 *
 *   KPROOF_SIGNER=0x… pnpm --filter @jebi/contracts proof-pass [flags]
 *
 * No flag     Prints the unsigned transactions; skips what the chain already shows.
 *  1. Deploy JebiProofPass, 2. deploy JebiTicket: through the deterministic deployment proxy
 *     0x4e59…956C, so both addresses are known before signing. The owner is ADMIN.
 *  3. setGate for the adult gate, with KPROOF_SIGNER as its signer.
 * --plan      Writes the two future addresses to the manifest and packages/core/src/deployments.ts
 *             (needed once, and after any change of the contracts' source).
 * --serve[=PORT]   A page on http://127.0.0.1:PORT (default 8910) with one button per transaction.
 * --json=FILE Writes the transactions as eth_sendTransaction objects.
 * --record    After all three are mined: checks everything on chain and completes the manifest
 *             (PASS_TX and TICKET_TX: the deployment transaction hashes). Next: `verify`.
 *
 * Env: KPROOF_SIGNER (an address; not needed for --plan), ADMIN (default: the manifest's admin), GIWA_RPC.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  concat, createPublicClient, encodeDeployData, encodeFunctionData, formatEther, getAddress, getContractAddress, http, isAddress,
  numberToHex, zeroHash, type Abi, type Address, type Hex,
} from '../../packages/core/node_modules/viem';
import { giwaSepolia } from '../../packages/core/src/chain';
import { ADULT_GATE, KPROOF, PROOF_PASS_ABI, TICKET_ABI, gateConfig } from '../../packages/core/src/kproof';
import { serve, type UnsignedTx } from './lib/admin-page';
import { readManifest, writeManifest } from './lib/manifest';

const RPC = process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/';
const CREATE2_PROXY: Address = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
/** Used only when a step cannot be estimated yet because the one before it is not mined. */
const GAS = { pass: 1_800_000n, ticket: 2_200_000n, gate: 250_000n };
const flag = (f: string) => process.argv.includes(f);
const option = (f: string) => process.argv.find((a) => a === f || a.startsWith(`${f}=`))?.slice(f.length + 1);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function plan(name: string, args: unknown[]) {
  const { abi, bytecode } = JSON.parse(readFileSync(join(__dirname, '..', 'artifacts', 'contracts', `${name}.sol`, `${name}.json`), 'utf8')) as { abi: Abi; bytecode: Hex };
  const initCode = encodeDeployData({ abi, bytecode, args });
  return { name, args, initCode, address: getContractAddress({ opcode: 'CREATE2', from: CREATE2_PROXY, salt: zeroHash, bytecode: initCode }) };
}

async function main() {
  const m = readManifest();
  if (!m) throw new Error('no manifest');
  const admin = getAddress(process.env.ADMIN?.trim() || m.roles.admin);
  const pass = plan('JebiProofPass', [admin]);
  const ticket = plan('JebiTicket', [pass.address, ADULT_GATE.id]);
  console.log(`admin (owner)  ${admin}\nJebiProofPass  ${pass.address}\nJebiTicket     ${ticket.address}`);

  if (flag('--plan')) {
    for (const c of [pass, ticket]) {
      if (m.contracts[c.name]?.deployTx) throw new Error(`${c.name} is already recorded as deployed`);
      m.contracts[c.name] = { address: c.address, constructorArgs: c.args, deployTx: null, block: null, deployer: null, verifiedSource: null, artifact: `contracts/${c.name}.sol:${c.name}` };
    }
    writeManifest(m);
    return console.log('manifest and packages/core/src/deployments.ts updated');
  }
  for (const c of [pass, ticket]) if (m.contracts[c.name]?.address !== c.address) throw new Error(`the manifest has another ${c.name}: run --plan`);

  const signer = process.env.KPROOF_SIGNER?.trim() ?? '';
  if (!isAddress(signer)) throw new Error('KPROOF_SIGNER (an address) is required');
  const pub = createPublicClient({ chain: giwaSepolia, transport: http(RPC, { retryCount: 3, timeout: 20_000 }) });
  if ((await pub.getChainId()) !== m.chainId) throw new Error(`the RPC is not chain ${m.chainId}`);
  const has = async (a: Address) => !!(await pub.getCode({ address: a }));
  if (!(await has(KPROOF.birthDateVerifier))) throw new Error('KProof\'s verifier has no code on this chain');
  const [passUp, ticketUp] = [await has(pass.address), await has(ticket.address)];
  const want = gateConfig(ADULT_GATE, getAddress(signer));
  let gateUp = false;
  if (passUp) {
    const [verifier, gateSigner, scope, question, statusKey] = await pub.readContract({ address: pass.address, abi: PROOF_PASS_ABI, functionName: 'gates', args: [ADULT_GATE.id] });
    gateUp = same(verifier, want.verifier) && same(gateSigner, want.signer) && same(scope, want.scope) && same(question, want.question) && same(statusKey, want.statusKey);
  }
  console.log(`gate signer    ${want.signer}\non chain       pass ${passUp ? 'yes' : 'no'}, ticket ${ticketUp ? 'yes' : 'no'}, gate ${gateUp ? 'yes' : 'no'}\n`);

  if (flag('--record')) {
    if (!passUp || !ticketUp || !gateUp) throw new Error('not everything is on chain yet');
    const [owner, ticketPass, ticketGate] = await Promise.all([
      pub.readContract({ address: pass.address, abi: PROOF_PASS_ABI, functionName: 'owner' }),
      pub.readContract({ address: ticket.address, abi: TICKET_ABI, functionName: 'pass' }),
      pub.readContract({ address: ticket.address, abi: TICKET_ABI, functionName: 'gate' }),
    ]);
    if (!same(owner, admin) || !same(ticketPass, pass.address) || !same(ticketGate, ADULT_GATE.id)) throw new Error('unexpected state on chain');
    for (const [c, env] of [[pass, 'PASS_TX'], [ticket, 'TICKET_TX']] as const) {
      const hash = process.env[env]?.trim() as Hex | undefined;
      if (!hash || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error(`${env} (a transaction hash) is required`);
      const [rc, tx] = await Promise.all([pub.getTransactionReceipt({ hash }), pub.getTransaction({ hash })]);
      if (rc.status !== 'success' || !same(tx.input, concat([zeroHash, c.initCode]))) throw new Error(`${env} is not the deployment of ${c.name}`);
      Object.assign(m.contracts[c.name], { deployTx: hash, block: Number(rc.blockNumber), deployer: getAddress(rc.from) });
    }
    writeManifest(m);
    return console.log('checked on chain; manifest completed. Next: pnpm --filter @jebi/contracts verify');
  }

  const txs: UnsignedTx[] = [];
  const add = (label: string, to: Address, data: Hex, gas: bigint) => txs.push({ label, from: admin, to, value: '0x0', data, gas: numberToHex(gas) });
  if (!passUp) add(`Deploy JebiProofPass at ${pass.address}`, CREATE2_PROXY, concat([zeroHash, pass.initCode]), GAS.pass);
  if (!ticketUp) add(`Deploy JebiTicket at ${ticket.address}`, CREATE2_PROXY, concat([zeroHash, ticket.initCode]), GAS.ticket);
  if (!gateUp) add(`Set the gate: people ${ADULT_GATE.audience}`, pass.address, encodeFunctionData({ abi: PROOF_PASS_ABI, functionName: 'setGate', args: [ADULT_GATE.id, want] }), GAS.gate);
  if (!txs.length) return console.log('nothing to do');

  const gasPrice = await pub.getGasPrice();
  for (const [i, t] of txs.entries()) {
    const ready = t.to === CREATE2_PROXY || passUp;
    if (ready) t.gas = numberToHex(((await pub.estimateGas({ account: t.from, to: t.to, data: t.data })) * 12n) / 10n);
    console.log(`${i + 1}. ${t.label}\n   to ${t.to}, gas limit ${BigInt(t.gas!)}${ready ? ' (simulated: ok)' : ' (fixed; simulate again after step 1)'}, at most about ${formatEther(BigInt(t.gas!) * gasPrice)} ETH plus the L1 data fee`);
  }
  const file = option('--json');
  if (file) { writeFileSync(file, `${JSON.stringify(txs, null, 2)}\n`); console.log(`written to ${file}`); }
  if (flag('--serve') || option('--serve')) return serve('JEBI proof pass and ticket', txs, admin, m.chainId, Number(option('--serve') || 8910));
  console.log('Nothing sent. Sign them in order from the admin wallet, each after the one before is mined.');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
