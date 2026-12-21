import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': import.meta.dirname } },
  test: {
    include: ['test/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['test/setup.ts'],
    // Every vi.fn goes back to its default implementation before each test.
    mockReset: true,
    // Auth0 is configured for a tenant that is never called: tests sign in with a session cookie
    // made by the SDK's own testing helper. Permit is replaced by test/permit-fake.ts.
    env: {
      AUTH0_DOMAIN: 'example.auth0.test',
      AUTH0_CLIENT_ID: 'vitest-client-id',
      AUTH0_CLIENT_SECRET: 'vitest-client-secret',
      AUTH0_SECRET: 'vitest-only-secret-vitest-only-secret-0123456789ab',
      APP_BASE_URL: 'http://localhost:3000',
      PERMIT_API_KEY: 'vitest-api-key',
      PERMIT_API_URL: 'http://permit.test',
      PERMIT_PDP_URL: 'http://pdp.test',
    },
  },
});
