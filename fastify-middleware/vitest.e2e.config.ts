import { defineConfig } from 'vitest/config';

// `pnpm test:e2e`: starts the server as a process and sends it real HTTP requests.
export default defineConfig({
  test: {
    include: ['e2e/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
