// The tsconfig `@/` alias, so route handlers (which import '@/lib/…') can be tested directly.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = fileURLToPath(new URL('./src', import.meta.url));
export default defineConfig({ resolve: { alias: { '@': src } } });
