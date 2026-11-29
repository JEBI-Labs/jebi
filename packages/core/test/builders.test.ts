import { describe, it, expect } from 'vitest';
import { encodeFunctionData, parseAbi, parseEther } from 'viem';
import { buildTransferTx, buildMintTx, buildStampTx, buildRegisterNameTx } from '../src/builders';

const A = '0x1111111111111111111111111111111111111111' as const;
const B = '0x2222222222222222222222222222222222222222' as const;
const SCHEMA = '0x3333333333333333333333333333333333333333333333333333333333333333' as const;

describe('buildTransferTx', () => {
  it('native ETH: value in wei, empty data, to=recipient', () => {
    const tx = buildTransferTx({ recipient: A, token: null, amountEth: '0.5' });
    expect(tx).toEqual({ to: A, data: '0x', value: parseEther('0.5').toString(), chainId: 91342 });
  });
  it('ERC-20: to=token, encodes transfer(recipient, amount), value 0', () => {
    const tx = buildTransferTx({ recipient: A, token: B, amountEth: '2' });
    expect(tx.to).toBe(B);
    expect(tx.value).toBe('0');
    expect(tx.data).toBe(encodeFunctionData({
      abi: parseAbi(['function transfer(address to, uint256 amount) returns (bool)']),
      functionName: 'transfer',
      args: [A, parseEther('2')],
    }));
  });
  it('rejects malformed amount', () => {
    expect(() => buildTransferTx({ recipient: A, token: null, amountEth: 'abc' })).toThrow();
    expect(() => buildTransferTx({ recipient: A, token: null, amountEth: '-1' })).toThrow();
  });
});

describe('buildMintTx', () => {
  it('encodes mint(account) against the NFT contract', () => {
    const tx = buildMintTx({ nftContract: B, account: A });
    expect(tx.to).toBe(B);
    expect(tx.value).toBe('0');
    expect(tx.data).toBe(encodeFunctionData({
      abi: parseAbi(['function mint(address to) returns (uint256)']),
      functionName: 'mint',
      args: [A],
    }));
  });
});

describe('buildStampTx', () => {
  it('encodes EAS.attest with recipient=account and abi-encoded (eventId, stampedAt)', () => {
    const tx = buildStampTx({ schemaUid: SCHEMA, eventId: 'demo-event', account: A, stampedAt: 1700000000n });
    expect(tx.to).toBe('0x4200000000000000000000000000000000000021');
    expect(tx.chainId).toBe(91342);
    expect(tx.data.startsWith('0x')).toBe(true);
    expect(tx.data.length).toBeGreaterThan(10);
  });
  it('rejects invalid eventId', () => {
    expect(() => buildStampTx({ schemaUid: SCHEMA, eventId: '', account: A, stampedAt: 1700000000n })).toThrow();
    expect(() => buildStampTx({ schemaUid: SCHEMA, eventId: 'x'.repeat(257), account: A, stampedAt: 1700000000n })).toThrow();
  });
});

describe('buildRegisterNameTx', () => {
  it('encodes claim(name) against the registrar (the contract checks Dojang on chain)', () => {
    const tx = buildRegisterNameTx({ registrar: B, name: 'jebi-dev' });
    expect(tx.to).toBe(B);
    expect(tx.value).toBe('0');
    expect(tx.chainId).toBe(91342);
    expect(tx.data).toBe(encodeFunctionData({
      abi: parseAbi(['function claim(string name)']),
      functionName: 'claim',
      args: ['jebi-dev'],
    }));
  });
  it('rejects names the registrar would reject', () => {
    for (const name of ['ab', 'a'.repeat(33), 'UPPER', 'has_underscore', '-lead', 'trail-', 'has space', '']) {
      expect(() => buildRegisterNameTx({ registrar: B, name }), name)
        .toThrow('invalid name: 3-32 chars of a-z, 0-9, hyphen');
    }
  });
  it('accepts names at the length boundaries', () => {
    expect(() => buildRegisterNameTx({ registrar: B, name: 'abc' })).not.toThrow();
    expect(() => buildRegisterNameTx({ registrar: B, name: 'a'.repeat(32) })).not.toThrow();
  });
  it('rejects a malformed registrar address', () => {
    expect(() => buildRegisterNameTx({ registrar: 'nope', name: 'jebi-dev' })).toThrow(/registrar/);
  });
});
