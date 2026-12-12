import { randomBytes } from 'node:crypto';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
    // The API tests read and write a real MongoDB (test/mongo.ts); bcrypt is slow on purpose.
    testTimeout: 20_000,
    hookTimeout: 30_000,
    env: { JWT_SECRET: randomBytes(32).toString('hex') },
  },
});
