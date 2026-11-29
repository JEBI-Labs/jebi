import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    // Required so @testing-library/react's automatic afterEach(cleanup) can
    // register itself (it checks for a global `afterEach`); without this,
    // renders from one test leak into the next.
    globals: true,
  },
});
