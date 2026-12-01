import { verifyMessage, type Hex } from 'viem';
import { giwaClient } from './server-config';

export function isWalletSignature(signature: unknown): signature is Hex {
  return typeof signature === 'string' && /^0x(?:[0-9a-f]{2}){1,3072}$/i.test(signature);
}

export async function verifyWalletProof(address: `0x${string}`, message: string, signature: Hex): Promise<boolean> {
  const proof = { address, message, signature };
  const recovered = signature.length === 132 && await verifyMessage(proof).catch(() => false);
  return recovered || await giwaClient.verifyMessage(proof);
}
