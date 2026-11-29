import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The bridge talks over window.postMessage, so it needs a DOM event loop.
    environment: 'jsdom',
  },
});
