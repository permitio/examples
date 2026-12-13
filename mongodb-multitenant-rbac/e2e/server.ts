// The app as the visual test runs it: the real createApp, with Permit's SDK pointed at
// e2e/mock-permit.ts (or at a real PDP and API, through PERMIT_PDP_URL, PERMIT_API_URL and
// PERMIT_API_KEY), and its own MongoDB database, emptied and filled with the demo data at start.
// This file is not in the Docker image and nothing in src/ imports it.
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { E2E_MONGODB_URI, PORTS } from '#e2e/fixture';

const MOCK_PERMIT = `http://127.0.0.1:${PORTS.permit}`;
process.env['PERMIT_API_KEY'] ??= 'e2e-mock-permit';
process.env['PERMIT_API_URL'] ??= MOCK_PERMIT;
process.env['PERMIT_PDP_URL'] ??= MOCK_PERMIT;
process.env['JWT_SECRET'] ??= randomBytes(32).toString('hex');

// Imported after the environment is set: src/lib/permit.ts reads it as it loads.
const { createApp } = await import('#src/app');
const { connectDB } = await import('#src/db');
const { default: permit } = await import('#src/lib/permit');
const { writeDemoData } = await import('#src/write-demo-data');

await connectDB(E2E_MONGODB_URI);
await mongoose.connection.dropDatabase();
await Promise.all(Object.values(mongoose.models).map((model) => model.createIndexes()));
await writeDemoData(permit.api, (line) => console.log(line));

createApp().listen(PORTS.app, '127.0.0.1', () => {
  console.log(`App listening on http://127.0.0.1:${PORTS.app}`);
});
