/**
 * GIWA's RPC returns the receipt of a flashblock-preconfirmed transaction before its block can be
 * read. A claim sent at that moment must be "not yet" (409, which the site and the extension
 * retry), never a 502 that ends the claim (lost MOI for a real run, 2026-12-01).
 */
import { describe, it, expect } from 'vitest';
import { verifyExecution, PointsError, type ReceiptClient } from '../src/lib/points';

const TX = ('0x' + 'ab'.repeat(32)) as `0x${string}`;
const WETH = '0x4200000000000000000000000000000000000006';
const RUNNER = '0x2222222222222222222222222222222222222222';
const blink = {
  shortId: 'wrap0001', template: 'chain', creator: '0x1111111111111111111111111111111111111111', title: 't', description: 'd',
  icon: 'https://j.test/i.png', params: JSON.stringify({ stages: [{ blockId: 'giwa.weth.wrap', params: {} }] }), createdAt: new Date('2026-11-29T00:00:00Z'),
};
const client = (getBlock: ReceiptClient['getBlock']): ReceiptClient => ({
  getTransactionReceipt: async () => ({ status: 'success', from: RUNNER, to: WETH, blockNumber: 42798515n, logs: [] }),
  getTransaction: async () => ({ input: '0xd0e30db0', to: WETH, from: RUNNER, value: 1n }),
  getBlock,
});
const notFound = () => Object.assign(new Error('Block at number "42798515" could not be found.'), { name: 'BlockNotFoundError' });

describe('claim of a preconfirmed transaction', () => {
  it('block not readable yet: 409 "retry shortly", not 502', async () => {
    const e = await verifyExecution({ blink, txHash: TX, clientFor: () => client(async () => { throw notFound(); }) }).catch((x) => x);
    expect(e).toBeInstanceOf(PointsError);
    expect(e.status).toBe(409);
    expect(e.message).toMatch(/retry shortly/);
  });
  it('any other block read failure is still a 502', async () => {
    const e = await verifyExecution({ blink, txHash: TX, clientFor: () => client(async () => { throw new Error('socket hang up'); }) }).catch((x) => x);
    expect(e.status).toBe(502);
  });
});
