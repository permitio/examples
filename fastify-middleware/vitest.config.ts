import { defineConfig } from 'vitest/config';
import { MOCK_PDP_PORT } from '#test/ports';

// The app's checks go to the mock PDP that test/global-setup.ts starts.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/global-setup.ts'],
    env: {
      PERMIT_PDP_URL: `http://127.0.0.1:${MOCK_PDP_PORT}`,
      PERMIT_API_KEY: 'mock-pdp-placeholder',
    },
  },
});
