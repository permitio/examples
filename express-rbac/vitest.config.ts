import { randomBytes } from 'node:crypto';
import { defineConfig } from 'vitest/config';
import { MOCK_PDP_PORT } from '#test/ports';

// `pnpm test` sends the app's checks to the mock PDP that test/global-setup.ts starts.
// `pnpm test:pdp` loads .env first, so they go to the PDP and API key there instead.
const realPdp = process.env['PERMIT_PDP_URL'];

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/global-setup.ts'],
    env: {
      PERMIT_PDP_URL: realPdp || `http://127.0.0.1:${MOCK_PDP_PORT}`,
      PERMIT_API_KEY: (realPdp && process.env['PERMIT_API_KEY']) || 'mock-pdp-placeholder',
      ACCESS_TOKEN_SECRET: process.env['ACCESS_TOKEN_SECRET'] || randomBytes(32).toString('hex'),
    },
  },
});
