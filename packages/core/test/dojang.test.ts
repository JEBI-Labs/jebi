import { describe, it, expect, vi } from 'vitest';
import { checkDojang } from '../src/dojang';
import { ADDRESSES, UPBIT_ATTESTER_ID, GIWA_TESTNET_ATTESTER_ID } from '../src/chain';

const ADDR = '0xAAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa' as const;
const UID = '0x5555555555555555555555555555555555555555555555555555555555555555' as const;

function mockClient(handlers: { isVerified?: () => Promise<boolean>; getAttestation?: () => Promise<any> }) {
  return {
    readContract: vi.fn(async ({ functionName }: any) => {
      if (functionName === 'isVerified') {
        if (!handlers.isVerified) throw new Error('unexpected');
        return handlers.isVerified();
      }
      if (functionName === 'getAttestation') {
        if (!handlers.getAttestation) throw new Error('unexpected');
        return handlers.getAttestation();
      }
      throw new Error('unknown fn');
    }),
  } as any;
}

describe('checkDojang', () => {
  it('upbit-verified wins', async () => {
    const c = mockClient({ isVerified: async () => true });
    expect(await checkDojang(c, ADDR, {})).toEqual({ verified: true, source: 'upbit' });
    expect(c.readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: ADDRESSES.dojangScroll,
        functionName: 'isVerified',
        args: [ADDR, UPBIT_ATTESTER_ID],
      }),
    );
  });
  it('GIWA testnet verification counts as a real source', async () => {
    const c = {
      readContract: vi.fn(async ({ args }: any) => args[1] === GIWA_TESTNET_ATTESTER_ID),
    } as any;
    expect(await checkDojang(c, ADDR, {})).toEqual({ verified: true, source: 'giwa' });
  });
  it('falls back to demo attestation when unverified', async () => {
    const c = mockClient({
      isVerified: async () => false,
      getAttestation: async () => ({ recipient: ADDR, revocationTime: 0n }),
    });
    expect(await checkDojang(c, ADDR, { [ADDR.toLowerCase()]: UID }))
      .toEqual({ verified: true, source: 'demo' });
    expect(c.readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: ADDRESSES.dojangScroll,
        functionName: 'isVerified',
        args: [ADDR, UPBIT_ATTESTER_ID],
      }),
    );
    expect(c.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: ADDRESSES.eas, functionName: 'getAttestation' }),
    );
  });
  it('revoked demo attestation does not count', async () => {
    const c = mockClient({
      isVerified: async () => false,
      getAttestation: async () => ({ recipient: ADDR, revocationTime: 123n }),
    });
    expect(await checkDojang(c, ADDR, { [ADDR.toLowerCase()]: UID }))
      .toEqual({ verified: false, source: null });
    expect(c.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: ADDRESSES.eas, functionName: 'getAttestation' }),
    );
  });
  it('never throws — RPC failure returns unverified', async () => {
    const c = mockClient({ isVerified: async () => { throw new Error('rpc down'); } });
    expect(await checkDojang(c, ADDR, {})).toEqual({ verified: false, source: null });
    expect(c.readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: ADDRESSES.dojangScroll,
        functionName: 'isVerified',
        args: [ADDR, UPBIT_ATTESTER_ID],
      }),
    );
  });
});
