import { defineConfig } from 'vitest/config';

// The unit tests. They don't load vite.config.ts, so the React Router plugin stays out of them.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { include: ['test/**/*.test.ts', 'tools/**/*.test.ts'], environment: 'node' },
});
