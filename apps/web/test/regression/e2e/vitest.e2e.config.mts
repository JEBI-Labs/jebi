// REGRESSION e2e config: route handlers + a throwaway Postgres + the public GIWA RPC (read only).
// Not part of the normal suite. See local-db.e2e.ts for how to run.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const web = fileURLToPath(new URL('../../..', import.meta.url));
export default defineConfig({
  root: web,
  resolve: { alias: { '@': `${web}src` } },
  test: { include: ['test/regression/e2e/*.e2e.ts'], testTimeout: 120_000, hookTimeout: 120_000, fileParallelism: false },
});
