/**
 * A cross-site iframe with third-party storage blocked throws on any read of window.localStorage.
 * The client bundle (providers.tsx creates the wagmi config at module load) must still evaluate.
 */
import { afterAll, describe, it, expect, vi } from 'vitest';
import { memoryStorage, safeStorage } from '../src/app/_lib/safe-storage';

const g = globalThis as unknown as { window?: unknown };
const blockedWindow = () => {
  const w = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    location: { href: 'https://jebi.app/embed/zgtf819e', origin: 'https://jebi.app', pathname: '/embed/zgtf819e' },
  };
  Object.defineProperty(w, 'localStorage', { get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
  return w;
};

afterAll(() => {
  delete g.window;
});

describe('safeStorage', () => {
  it('falls back to memory when the localStorage getter throws', () => {
    g.window = blockedWindow();
    const s = safeStorage();
    expect(s.getItem('k')).toBeNull();
    s.setItem('k', 'v');
    expect(s.getItem('k')).toBe('v');
    s.removeItem('k');
    expect(s.getItem('k')).toBeNull();
  });

  it('uses localStorage when it works, and never throws if it later fails', () => {
    const store = memoryStorage();
    let fail = false;
    const local = {
      getItem: (k: string) => { if (fail) throw new Error('gone'); return store.getItem(k); },
      setItem: (k: string, v: string) => { if (fail) throw new Error('gone'); store.setItem(k, v); },
      removeItem: (k: string) => { if (fail) throw new Error('gone'); store.removeItem(k); },
    };
    g.window = { localStorage: local };
    const s = safeStorage();
    s.setItem('a', '1');
    expect(store.getItem('a')).toBe('1');
    fail = true;
    expect(() => s.setItem('b', '2')).not.toThrow();
    expect(s.getItem('b')).toBe('2');
  });

  it('importing the providers (the wagmi config) does not throw with storage blocked', async () => {
    g.window = blockedWindow();
    vi.resetModules();
    const mod = await import('../src/app/providers');
    expect(() => mod.wagmiConfig()).not.toThrow();
  });
});
