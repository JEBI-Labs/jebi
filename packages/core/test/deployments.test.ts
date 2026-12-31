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
    expect(JEBI_DEPLOYMENTS.paymasterV09).toBe(manifest.contracts.JebiPaymasterV09?.address);
    expect(JEBI_DEPLOYMENTS.proofPass).toBe(manifest.contracts.JebiProofPass.address);
    expect(JEBI_DEPLOYMENTS.ticket).toBe(manifest.contracts.JebiTicket.address);
    const demo = { demoKrw: 'JebiDemoKRW', crewPass: 'CrewPass', meetupPass: 'MeetupPass', whiskyPass: 'WhiskyPass' } as const;
    for (const [k, name] of Object.entries(demo)) expect(JEBI_DEPLOYMENTS[k as keyof typeof demo], k).toBe(manifest.contracts[name].address);
    expect(JEBI_DEPLOYMENTS.admin).toBe(manifest.roles.admin);
    expect(JEBI_DEPLOYMENTS.chainId).toBe(manifest.chainId);
    expect(Object.values(JEBI_DEPLOYMENTS.legacy)).toEqual(Object.values(manifest.legacy).map((l: { address: string }) => l.address));
  });
  it('uses the deployed seed contracts and preserves the original ownership parameters', () => {
    expect(JEBI_NFT_ADDRESS).toBe(JEBI_DEPLOYMENTS.nft);
    expect(JEBI_NAMES_ADDRESS).toBe(JEBI_DEPLOYMENTS.names);
    expect(isAddress(manifest.roles.admin)).toBe(true);
    expect(isAddress(manifest.roles.treasury)).toBe(true);
    const initialAdmin = manifest.contracts.VerifyingPaymaster.deployer;
    const [initialRouterOwner, initialTreasury] = manifest.contracts.JebiRouter.constructorArgs;
    expect(isAddress(initialAdmin)).toBe(true);
    expect(isAddress(initialTreasury)).toBe(true);
    expect(initialRouterOwner).toBe(initialAdmin);
    expect(manifest.contracts.JebiRegistry.constructorArgs).toEqual([initialAdmin]);
    expect(manifest.contracts.JebiNames.constructorArgs[1]).toBe(initialAdmin);
    expect(manifest.compiler).toMatchObject({ solc: '0.8.28', evmVersion: 'cancun', optimizer: { enabled: true, runs: 200 }, viaIR: false });
  });
});
