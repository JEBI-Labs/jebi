import { parseAbi, getAddress } from 'viem';
import type { DojangStatus } from './types';
import { ADDRESSES, UPBIT_ATTESTER_ID, GIWA_TESTNET_ATTESTER_ID } from './chain';

const SCROLL_ABI = parseAbi([
  'function isVerified(address subject, bytes32 attesterId) view returns (bool)',
]);
const EAS_ABI = parseAbi([
  'struct Attestation { bytes32 uid; bytes32 schema; uint64 time; uint64 expirationTime; uint64 revocationTime; bytes32 refUID; address recipient; address attester; bool revocable; bytes data; }',
  'function getAttestation(bytes32 uid) view returns (Attestation)',
]);

export type DemoAttestationMap = Record<string, `0x${string}`>; // lowercase address -> attestation UID

interface AttestationView {
  recipient: `0x${string}`;
  revocationTime: bigint;
}

// Never throws: trust-badge lookup must not break card rendering.
export async function checkDojang(
  client: { readContract: Function },
  address: `0x${string}`,
  demoAttestations: DemoAttestationMap,
): Promise<DojangStatus> {
  try {
    const upbit = await client.readContract({
      address: ADDRESSES.dojangScroll, abi: SCROLL_ABI,
      functionName: 'isVerified', args: [address, UPBIT_ATTESTER_ID],
    });
    if (upbit === true) return { verified: true, source: 'upbit' };
  } catch { /* fall through */ }

  try {
    const giwa = await client.readContract({
      address: ADDRESSES.dojangScroll, abi: SCROLL_ABI,
      functionName: 'isVerified', args: [address, GIWA_TESTNET_ATTESTER_ID],
    });
    if (giwa === true) return { verified: true, source: 'giwa' };
  } catch { /* fall through to demo path */ }

  const uid = demoAttestations[address.toLowerCase()];
  if (!uid) return { verified: false, source: null };
  try {
    const att = (await client.readContract({
      address: ADDRESSES.eas, abi: EAS_ABI, functionName: 'getAttestation', args: [uid],
    })) as AttestationView;
    const matches = getAddress(att.recipient) === getAddress(address);
    if (matches && att.revocationTime === 0n) return { verified: true, source: 'demo' };
  } catch { /* ignore */ }
  return { verified: false, source: null };
}
