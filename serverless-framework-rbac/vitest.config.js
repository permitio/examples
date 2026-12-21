import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/**/*.test.js', 'tools/**/*.test.ts'], environment: 'node' },
});
