import { HardhatUserConfig, subtask, task } from 'hardhat/config';
import { TASK_COMPILE_SOLIDITY_GET_SOURCE_PATHS, TASK_TEST } from 'hardhat/builtin-tasks/task-names';
import '@nomicfoundation/hardhat-toolbox';
import 'dotenv/config';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Two source sets:
 *  - `contracts/`      what ships (JEBI's contracts + the vendored VerifyingPaymaster and the
 *                      eth-infinitism files it imports). `compile`, `run` and `verify` see only this.
 *  - `test-contracts/` mocks and the vendored EntryPoint v0.8 / Simple7702Account used by the local
 *                      tests. Added to the build only by `hardhat test` (or JEBI_TEST_CONTRACTS=1).
 */
let withTestContracts = process.env.JEBI_TEST_CONTRACTS === '1';

function solFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return solFiles(p);
    return p.endsWith('.sol') ? [p] : [];
  });
}

subtask(TASK_COMPILE_SOLIDITY_GET_SOURCE_PATHS).setAction(async (_args, hre, runSuper) => {
  const paths: string[] = await runSuper();
  return withTestContracts ? [...paths, ...solFiles(join(hre.config.paths.root, 'test-contracts'))] : paths;
});

task(TASK_TEST).setAction(async (args, _hre, runSuper) => {
  withTestContracts = true;
  return runSuper(args);
});

const config: HardhatUserConfig = {
  solidity: {
    // Pinned. Every JEBI contract has `pragma solidity 0.8.28;`.
    version: '0.8.28',
    settings: {
      // @openzeppelin/contracts 5.x uses MCOPY: Cancun must be explicit (Hardhat defaults to paris).
      evmVersion: 'cancun',
      // 200 runs: the usual balance between deploy size and call cost for contracts that are
      // called often (the router) but deployed once. No viaIR: not needed for any production contract.
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    // The local test network needs no size exemption: with the optimizer on, every contract,
    // the vendored test-only EntryPoint included, is under the 24 KB limit.
    // GIWA has the P-256 precompile (RIP-7212 at 0x100), which passkey accounts verify with.
    hardhat: { enableRip7212: true },
    giwaSepolia: {
      url: process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/',
      chainId: 91342,
      accounts: process.env.DEPLOYER_KEY ? [process.env.DEPLOYER_KEY] : [],
    },
  },
  // `hardhat verify --network giwaSepolia <address> <args…>` against GIWA's Blockscout,
  // which speaks the Etherscan API and ignores the key.
  etherscan: {
    apiKey: { giwaSepolia: 'blockscout' },
    customChains: [
      {
        network: 'giwaSepolia',
        chainId: 91342,
        urls: {
          apiURL: 'https://sepolia-explorer.giwa.io/api',
          browserURL: 'https://sepolia-explorer.giwa.io',
        },
      },
    ],
  },
  sourcify: { enabled: false },
};
export default config;
