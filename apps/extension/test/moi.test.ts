import { describe, it, expect } from 'vitest';
import {
  decodeAbiParameters,
  encodeAbiParameters,
  toFunctionSelector,
  type Hex,
} from 'viem';
import { decodeResolved, mockOnchainStats, normalizeHandle, resolveCalldata } from '../utils/moi';

describe('normalizeHandle', () => {
  it('strips the @, lowercases, and turns underscores into hyphens', () => {
    expect(normalizeHandle('@JamesKim_cp')).toBe('jameskim-cp');
  });
  it('accepts a bare handle without the @', () => {
    expect(normalizeHandle('Some_User')).toBe('some-user');
  });
  it('accepts the shortest legal name', () => {
    expect(normalizeHandle('@abc')).toBe('abc');
  });
  it('keeps consecutive hyphens', () => {
    expect(normalizeHandle('user__name')).toBe('user--name');
  });
  it('rejects names shorter than 3 characters', () => {
    expect(normalizeHandle('ab')).toBeNull();
  });
  it('rejects names longer than 32 characters', () => {
    expect(normalizeHandle('a'.repeat(33))).toBeNull();
  });
  it('accepts exactly 32 characters', () => {
    expect(normalizeHandle('a'.repeat(32))).toBe('a'.repeat(32));
  });
  it('rejects edge hyphens produced by leading/trailing underscores', () => {
    expect(normalizeHandle('_x_')).toBeNull();
  });
  it('rejects characters outside the name alphabet', () => {
    expect(normalizeHandle('@bad.name')).toBeNull();
    expect(normalizeHandle('')).toBeNull();
  });
});

describe('resolveCalldata', () => {
  // Derived from the ABI rather than pasted, so a signature typo can't slip through.
  const selector = toFunctionSelector('function resolve(string name) view returns (address)');

  it('starts with the resolve(string) selector', () => {
    expect(resolveCalldata('jameskim-cp').slice(0, 10)).toBe(selector);
  });

  it('encodes the name as the sole argument', () => {
    const data = resolveCalldata('jameskim-cp');
    const [name] = decodeAbiParameters([{ type: 'string' }], `0x${data.slice(10)}` as Hex);
    expect(name).toBe('jameskim-cp');
  });

  it('produces different calldata for different names', () => {
    expect(resolveCalldata('alice')).not.toBe(resolveCalldata('bob'));
  });
});

describe('decodeResolved', () => {
  const encode = (addr: string) => encodeAbiParameters([{ type: 'address' }], [addr as Hex]);

  it('returns null for the zero address (name unclaimed)', () => {
    expect(decodeResolved(encode('0x0000000000000000000000000000000000000000'))).toBeNull();
  });

  it('round-trips a real address', () => {
    const addr = '0x5Cd191D81F460D08247CD96722148C0D29D1BC91';
    expect(decodeResolved(encode(addr))).toBe(addr);
  });

  it('returns null for an undecodable response', () => {
    expect(decodeResolved('0x')).toBeNull();
  });
});

describe('mockOnchainStats', () => {
  const ADDR_A = '0x1111111111111111111111111111111111111111';
  const ADDR_B = '0x00000000000000000000000000000000000000';
  const ADDR_C = '0xFfFFfFffFfFfFFFFffFfFfFfFfFfFfffFfFfFFff';
  const ADDR_D = '0x5Cd191D81F460D08247CD96722148C0D29D1BC9';

  it('returns exactly three stats with the expected labels, in order', () => {
    const stats = mockOnchainStats(ADDR_A);
    expect(stats).toHaveLength(3);
    expect(stats.map((s) => s.label)).toEqual(['JEBI Points', 'On-chain Score', 'JEBI Calls']);
  });

  it('is deterministic: the same address yields identical output on repeat calls', () => {
    expect(mockOnchainStats(ADDR_A)).toEqual(mockOnchainStats(ADDR_A));
    expect(mockOnchainStats(ADDR_D)).toEqual(mockOnchainStats(ADDR_D));
  });

  it('differs across different addresses (at least one value differs)', () => {
    const a = mockOnchainStats(ADDR_A);
    const b = mockOnchainStats(ADDR_B);
    const differs = a.some((stat, i) => stat.value !== b[i].value);
    expect(differs).toBe(true);
  });

  it('keeps JEBI Points within 800..9,999 (thousands-comma formatted)', () => {
    for (const addr of [ADDR_A, ADDR_B, ADDR_C, ADDR_D]) {
      const points = mockOnchainStats(addr).find((s) => s.label === 'JEBI Points')!;
      const numeric = Number(points.value.replace(/,/g, ''));
      expect(numeric).toBeGreaterThanOrEqual(800);
      expect(numeric).toBeLessThanOrEqual(9999);
      expect(points.value).toMatch(/^[\d,]+$/);
    }
  });

  it('keeps On-chain Score within 55..99 out of 100', () => {
    for (const addr of [ADDR_A, ADDR_B, ADDR_C, ADDR_D]) {
      const score = mockOnchainStats(addr).find((s) => s.label === 'On-chain Score')!;
      expect(score.value).toMatch(/^\d+\/100$/);
      const numeric = Number(score.value.split('/')[0]);
      expect(numeric).toBeGreaterThanOrEqual(55);
      expect(numeric).toBeLessThanOrEqual(99);
    }
  });

  it('keeps JEBI Calls within 5..120', () => {
    for (const addr of [ADDR_A, ADDR_B, ADDR_C, ADDR_D]) {
      const actions = mockOnchainStats(addr).find((s) => s.label === 'JEBI Calls')!;
      const numeric = Number(actions.value);
      expect(Number.isInteger(numeric)).toBe(true);
      expect(numeric).toBeGreaterThanOrEqual(5);
      expect(numeric).toBeLessThanOrEqual(120);
    }
  });
});
