import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { connectDB } from '#src/db';

/**
 * The MongoDB the tests use: MONGODB_TEST_URI, by default the Compose file's MongoDB on its default
 * port (`docker compose up -d mongodb`). It must be a replica set, for the app's transactions.
 */
const BASE_URI =
  process.env['MONGODB_TEST_URI'] ?? 'mongodb://127.0.0.1:27017/?directConnection=true';

/** Connects to a database of the test file's own, emptied before each test and dropped at the end. */
export function useTestDatabase(name: string): void {
  beforeAll(async () => {
    const uri = new URL(BASE_URI);
    uri.pathname = `/test-${name}-${process.pid}`;
    try {
      await connectDB(uri.toString());
    } catch (err) {
      throw new Error(
        `The tests need MongoDB at ${BASE_URI} (start it with \`docker compose up -d mongodb\`, ` +
          'or set MONGODB_TEST_URI)',
        { cause: err },
      );
    }
  });
  beforeEach(async () => {
    await Promise.all(Object.values(mongoose.models).map((model) => model.deleteMany({})));
  });
  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
}
