import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isAddress } from 'viem';
import { JEBI_DEPLOYMENTS } from '../src/deployments';
import { JEBI_NFT_ADDRESS, JEBI_NAMES_ADDRESS } from '../src/blocks.seed';

// packages/core/src/deployments.ts is generated from contracts/deployments/giwa-sepolia.json.
const manifest: any = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'contracts', 'deployments', 'giwa-sepolia.json'), 'utf8'));

describe('deployments', () => {
  it('core addresses match the contracts manifest', () => {
    const map = { router: 'JebiRouter', feeVault: 'JebiFeeVault', registry: 'JebiRegistry', names: 'JebiNames', nft: 'JebiNFT', paymaster: 'VerifyingPaymaster' } as const;
    for (const [k, name] of Object.entries(map)) expect(JEBI_DEPLOYMENTS[k as keyof typeof map], k).toBe(manifest.contracts[name].address);
    expect(JEBI_DEPLOYMENTS.admin).toBe(manifest.roles.admin);
    expect(JEBI_DEPLOYMENTS.chainId).toBe(manifest.chainId);
    expect(Object.values(JEBI_DEPLOYMENTS.legacy)).toEqual(Object.values(manifest.legacy).map((l: { address: string }) => l.address));
  });
  it('the seed uses the deployed NFT and names contracts; owners and treasury are the admin, never the deployer', () => {
    expect(JEBI_NFT_ADDRESS).toBe(JEBI_DEPLOYMENTS.nft);
    expect(JEBI_NAMES_ADDRESS).toBe(JEBI_DEPLOYMENTS.names);
    expect(isAddress(manifest.roles.admin)).toBe(true);
    expect(manifest.contracts.JebiRouter.constructorArgs.slice(0, 2)).toEqual([manifest.roles.admin, manifest.roles.treasury]);
    expect(manifest.contracts.JebiRegistry.constructorArgs).toEqual([manifest.roles.admin]);
    expect(manifest.contracts.JebiNames.constructorArgs[1]).toBe(manifest.roles.admin);
    expect(manifest.contracts.VerifyingPaymaster.deployer).toBe(manifest.roles.admin);
    expect(manifest.compiler).toMatchObject({ solc: '0.8.28', evmVersion: 'cancun', optimizer: { enabled: true, runs: 200 }, viaIR: false });
  });
});
