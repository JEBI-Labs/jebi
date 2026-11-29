/**
 * Structured log lines (one JSON object per line on stdout/stderr, which Render keeps). Every
 * sponsorship, paymaster and bundler decision is logged with `event`, the decision and the reason.
 * Never pass keys, signatures or raw request bodies.
 */
type Fields = Record<string, string | number | boolean | null | undefined | bigint>;

const SECRETISH = /key|secret|signature|token|password/i;

export function logEvent(event: string, fields: Fields = {}, level: 'info' | 'warn' | 'error' = 'info'): void {
  if (process.env.VITEST && process.env.JEBI_TEST_LOGS !== '1') return;
  const out: Record<string, unknown> = { ts: new Date().toISOString(), level, event };
  for (const [k, v] of Object.entries(fields)) {
    if (SECRETISH.test(k)) continue;
    out[k] = typeof v === 'bigint' ? v.toString() : v;
  }
  const line = JSON.stringify(out);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/** Logs an unexpected exception server-side: its class and first line only (no stack in the line). */
export function logError(where: string, e: unknown, fields: Fields = {}): void {
  const err = e as { name?: string; message?: string; code?: string };
  logEvent('error', { where, name: err?.name ?? typeof e, code: err?.code, message: String(err?.message ?? e).split('\n')[0].slice(0, 300), ...fields }, 'error');
}
