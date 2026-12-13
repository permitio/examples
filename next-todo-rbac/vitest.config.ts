import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': import.meta.dirname } },
  test: {
    include: ['test/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['test/setup.ts'],
    // Every vi.fn goes back to its default implementation before each test.
    mockReset: true,
    // Permit is replaced by test/permit-fake.ts; these settings only satisfy lib/config.ts.
    env: {
      PERMIT_API_KEY: 'vitest-api-key',
      PERMIT_API_URL: 'http://permit.test',
      PERMIT_PDP_URL: 'http://pdp.test',
    },
  },
});
