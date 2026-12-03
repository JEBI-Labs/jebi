/**
 * Storage for wagmi that never throws. In a partner's iframe with third-party storage blocked
 * (Chrome Incognito, Brave, Firefox strict, Safari "block all cookies"), merely reading
 * `window.localStorage` throws a SecurityError; wagmi's default storage does that at module load,
 * which would stop the whole client bundle. Probe it once; on any failure keep values in memory
 * for this page load.
 */
export interface SimpleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

export function safeStorage(): SimpleStorage {
  // On the server nothing is remembered (one module instance serves every request).
  if (typeof window === "undefined") return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  let local: Storage;
  try {
    local = window.localStorage;
    const probe = "jebi.storage-probe";
    local.setItem(probe, "1");
    local.removeItem(probe);
  } catch {
    return memoryStorage();
  }
  const memory = memoryStorage();
  // Storage can still fail later (quota, a policy change): fall back per call, never throw.
  return {
    getItem(key) {
      try { return local.getItem(key); } catch { return memory.getItem(key); }
    },
    setItem(key, value) {
      try { local.setItem(key, value); } catch { memory.setItem(key, value); }
    },
    removeItem(key) {
      try { local.removeItem(key); } catch { memory.removeItem(key); }
    },
  };
}
