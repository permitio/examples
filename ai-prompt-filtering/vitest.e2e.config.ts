import { defineConfig } from 'vitest/config';

// `pnpm test:e2e`: builds and runs the Compose stack, so the timeouts allow for an image build.
export default defineConfig({
  test: {
    include: ['e2e/**/*.test.ts'],
    environment: 'node',
    hookTimeout: 600_000,
    testTimeout: 600_000,
  },
});
