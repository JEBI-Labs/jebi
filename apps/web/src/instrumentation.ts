/**
 * Runs once when a Next.js server starts (and in each build worker, which is skipped here).
 *
 * Node.js runtime only: loads the saved Ammora curve catalog, then refreshes it in the
 * background and every AMMORA_REFRESH_MINUTES (lib/ammora-catalog-runtime.ts). Nothing here may
 * stop the server from starting: every failure is logged and the static seed options stay in use.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  if (process.env.VITEST) return;
  try {
    const { startAmmoraCatalog } = await import('./lib/ammora-catalog-runtime');
    await startAmmoraCatalog();
  } catch (e) {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: 'error', event: 'error', where: 'instrumentation', message: String((e as Error)?.message ?? e).split('\n')[0] }));
  }
}
