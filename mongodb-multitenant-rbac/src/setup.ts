import mongoose from 'mongoose';
import { Permit } from 'permitio';
import { loadMongodbUri, loadPermitConfig } from '#src/config';
import { connectDB } from '#src/db';
import { describeError } from '#src/lib/errors';
import { writeDemoData } from '#src/write-demo-data';
import { writePolicy } from '#src/write-policy';

/**
 * Writes the example's policy to the Permit environment that PERMIT_API_KEY belongs to, then the
 * demo companies, users and tickets to MongoDB and Permit. Docker Compose runs it once before the
 * app starts; `pnpm setup-demo` runs it by hand. Safe to run again.
 */
try {
  const config = loadPermitConfig();
  console.log(`Writing the policy through ${config.apiUrl}`);
  const permit = new Permit({ token: config.apiKey, apiUrl: config.apiUrl });
  const log = (line: string) => console.log(`  ${line}`);
  await writePolicy(permit.api, log);
  console.log('Writing the demo data');
  await connectDB(loadMongodbUri());
  await writeDemoData(permit.api, log);
  console.log('Setup done.');
} catch (err) {
  console.error(`Setup failed: ${describeError(err)}`);
  console.error(
    'Check that PERMIT_API_KEY is an environment API key, that PERMIT_API_URL reaches Permit, ' +
      'and that MONGODB_URI reaches MongoDB.',
  );
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
