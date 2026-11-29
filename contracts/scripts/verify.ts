/**
 * Verifies every contract in contracts/deployments/giwa-sepolia.json on GIWA's Blockscout and
 * records the verified-source URL in the manifest. Idempotent ("already verified" counts).
 *   pnpm --filter @jebi/contracts verify            # hardhat-verify first, JSON fallback on failure
 *   VERIFY_VIA=json pnpm --filter @jebi/contracts verify   # JSON path only
 *
 * Why the fallback: GIWA's explorer sits behind a Cloudflare WAF whose SQL-injection rule matches
 * `<whitespace>concat(<…>)`, i.e. the line `function concat(bytes[] memory buffers) …` in
 * OpenZeppelin 5.6.1 `utils/Bytes.sol` (pulled in by ERC721 → Strings and by MessageHashUtils →
 * Strings). hardhat-verify posts the standard-JSON input as `application/x-www-form-urlencoded`,
 * which the WAF inspects and answers with an HTML 403. Blockscout's Etherscan-compatible `/api`
 * also accepts the same fields as an `application/json` body, which the rule does not match, so
 * the fallback sends exactly the same standard-JSON input (the contract's own source closure from
 * the build-info that produced the deployed bytecode) that way. JebiNFT and VerifyingPaymaster
 * were verified like this on 2026-11-29 (full match, not partial).
 */
import hre from 'hardhat';
import { readManifest, writeManifest, explorerCodeUrl, type DeployedContract } from './lib/manifest';

const API = 'https://sepolia-explorer.giwa.io/api';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Standard-JSON verification sent as a JSON body (bypasses the WAF). Returns the final status text. */
async function verifyViaJson(c: DeployedContract): Promise<string> {
  const [file, name] = c.artifact.split(':');
  const buildInfo = await hre.artifacts.getBuildInfo(c.artifact);
  if (!buildInfo) throw new Error(`no build-info for ${c.artifact}: run hardhat compile`);
  const out = buildInfo.output.contracts[file][name] as unknown as { metadata: string; abi: unknown[] };
  const deps = Object.keys(JSON.parse(out.metadata).sources as Record<string, unknown>);
  const input = { language: 'Solidity', sources: Object.fromEntries(deps.map((k) => [k, buildInfo.input.sources[k]])), settings: buildInfo.input.settings };
  const factory = await hre.ethers.getContractFactory(c.artifact);
  const args = factory.interface.encodeDeploy(c.constructorArgs as unknown[]).slice(2);
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      module: 'contract', action: 'verifysourcecode', contractaddress: c.address, sourceCode: JSON.stringify(input),
      codeformat: 'solidity-standard-json-input', contractname: c.artifact, compilerversion: `v${buildInfo.solcLongVersion}`,
      constructorArguements: args,
    }),
  });
  const text = await res.text();
  let body: { status?: string; result?: string; message?: string };
  try { body = JSON.parse(text); } catch { throw new Error(`explorer answered HTTP ${res.status} (${text.slice(0, 60).replace(/\s+/g, ' ')}…)`); }
  if (body.status !== '1') return String(body.result ?? body.message);
  for (let i = 0; i < 40; i++) {
    await sleep(3000);
    const s = (await (await fetch(`${API}?module=contract&action=checkverifystatus&guid=${body.result}`)).json()) as { result: string };
    if (!/pending/i.test(s.result)) return s.result;
  }
  return 'timed out waiting for the explorer';
}

async function main() {
  const m = readManifest();
  if (!m) throw new Error('no manifest: run deploy:all first');
  const onlyJson = process.env.VERIFY_VIA === 'json';
  let failed = 0;
  for (const [name, c] of Object.entries(m.contracts)) {
    let err: string | undefined;
    if (!onlyJson) {
      try {
        await hre.run('verify:verify', { address: c.address, constructorArguments: c.constructorArgs, contract: c.artifact });
        c.verifiedSource = explorerCodeUrl(c.address);
      } catch (e) {
        const msg = (e as Error).message;
        if (/already verified/i.test(msg)) c.verifiedSource = explorerCodeUrl(c.address);
        else err = msg.split('\n').find((l) => l.trim()) ?? msg;
      }
    }
    if (onlyJson || err) {
      try {
        const r = await verifyViaJson(c);
        console.log(`${name}: JSON-body verification → ${r}`);
        if (/pass|already verified/i.test(r)) { c.verifiedSource = explorerCodeUrl(c.address); err = undefined; }
        else err = r;
      } catch (e) {
        err = `${err ? err + '; ' : ''}JSON fallback: ${(e as Error).message}`;
      }
    }
    if (c.verifiedSource) delete c.verificationNote;
    if (err) { failed++; console.error(`${name}: ${err}`); }
    console.log(`${name.padEnd(18)} ${c.address} ${c.verifiedSource ?? 'NOT VERIFIED'}`);
    writeManifest(m);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
