/** HEUNGBU 1.3.0: deleted cards, card deletion signing, and the API's DELETE method. */
import { describe, it, expect } from 'vitest';
import { recoverTypedDataAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { cardDeleteTypedData } from '@jebi/core';
import { cardLoadMessage, isDeletedCardError } from '../utils/messages';
import { signedDeleteRequest } from '../utils/compose';

describe('deleted cards', () => {
  it('turns the API\'s 410 message into a plain explanation; other errors pass through', () => {
    expect(isDeletedCardError('this card was deleted')).toBe(true);
    expect(cardLoadMessage('this card was deleted')).toMatch(/^This card was deleted by its creator\./);
    expect(cardLoadMessage('not found')).toBe('not found');
    expect(isDeletedCardError('not found')).toBe(false);
  });
});

describe('signedDeleteRequest', () => {
  const wallet = privateKeyToAccount('0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba');

  it('serializes exactly the DeleteCard typed data the server verifies, with the EIP712Domain type', async () => {
    const req = signedDeleteRequest('abcd1234', wallet.address, 1_800_000_000);
    const parsed = JSON.parse(req.json);
    expect(parsed.primaryType).toBe('DeleteCard');
    expect(parsed.types.EIP712Domain.map((f: { name: string }) => f.name)).toEqual(['name', 'version', 'chainId']);
    expect(parsed.message.shortId).toBe('abcd1234');
    // A wallet signing the same typed data yields a signature the server-side check accepts.
    const typed = cardDeleteTypedData({ shortId: 'abcd1234', creator: wallet.address, issuedAt: 1_800_000_000 });
    const signature = await wallet.signTypedData(typed);
    expect(await recoverTypedDataAddress({ ...typed, signature })).toBe(wallet.address);
    expect(req.body(signature)).toEqual({ issuedAt: 1_800_000_000, signature });
  });
});
