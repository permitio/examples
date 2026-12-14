import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
    // The API tests read a real Postgres (TEST_DATABASE_URL); this creates its tables first.
    globalSetup: ['test/global-setup.ts'],
    // The files share that database, and test/write-rows.test.ts changes a row for a moment.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
