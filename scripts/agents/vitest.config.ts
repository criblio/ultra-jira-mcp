import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: true,
    testTimeout: 60000, // 60s for live API calls
    hookTimeout: 60000,
    pool: 'forks',
    // One file at a time, so live tests don't hit provider rate limits.
    fileParallelism: false,
    setupFiles: ['./tests/helpers/test-setup.ts'],
  },
});
