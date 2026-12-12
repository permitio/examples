import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // `@/` is the client's source root, as in vite.config.ts.
  resolve: { alias: { '@': resolve(import.meta.dirname, 'client') } },
  test: { include: ['test/**/*.test.ts', 'tools/**/*.test.ts'], environment: 'node' },
});
