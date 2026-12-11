import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
    // The Permit SDK and the SuperTokens session lookup are mocked in every test that reaches them;
    // these only satisfy lib/permit.ts and config/backendConfig.ts.
    env: {
      PERMIT_API_KEY: 'test-api-key',
      PERMIT_API_URL: 'http://permit.test',
      PERMIT_PDP_URL: 'http://pdp.test',
      APP_URL: 'http://app.test',
      SUPERTOKENS_CONNECTION_URI: 'http://supertokens.test',
    },
  },
});
