import mongoose, { type ClientSession } from 'mongoose';

/**
 * Connects Mongoose to MongoDB. Request values reach queries only through src/lib/input.ts, which
 * lets only strings through, so a JSON object such as `{ "$ne": null }` can never become a query
 * operator. `strictQuery` drops filter fields the schemas do not define.
 */
export async function connectDB(uri: string): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15_000 });
  // The unique indexes (user email and username, one membership per user and company) must exist
  // before the first write.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}

/**
 * Runs `run` in a MongoDB transaction: its writes are committed when it returns and rolled back
 * when it throws, such as when Permit refuses a write. Transactions need a replica set; the Compose
 * file runs MongoDB as a one-node replica set.
 */
export async function inTransaction<T>(run: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const result = await run(session);
    await session.commitTransaction();
    return result;
  } catch (err) {
    if (session.inTransaction()) await session.abortTransaction();
    throw err;
  } finally {
    await session.endSession();
  }
}
