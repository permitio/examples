import { defineConfig } from '@playwright/test';
import { APP_ENV, PORTS } from '#e2e/fixture';

const CI = process.env['CI'] !== undefined;

// The API runs under serverless-offline against e2e/mock-permit.js and DynamoDB Local. The tests
// only send HTTP requests, so no browser is needed.
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: CI,
  retries: 0,
  workers: 1,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://127.0.0.1:${PORTS.app}/dev/` },
  webServer: [
    {
      command: 'node e2e/mock-permit.js',
      url: `http://127.0.0.1:${PORTS.permit}/healthy`,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command:
        'node scripts/create-local-tables.js && node_modules/.bin/serverless offline ' +
        `--host 127.0.0.1 --httpPort ${PORTS.app} --lambdaPort ${PORTS.lambda}`,
      // Without a token the authorizer answers 401, so the API is up.
      url: `http://127.0.0.1:${PORTS.app}/dev/documents/ready`,
      env: APP_ENV,
      reuseExistingServer: false,
      stdout: 'pipe',
      timeout: 120_000,
    },
  ],
});
