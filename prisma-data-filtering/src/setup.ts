import { Permit } from 'permitio';
import type { PrismaClient } from '#generated/client';
import { loadDatabaseUrl, loadPermitConfig } from '#src/config';
import { createDatabase } from '#src/db';
import { describeError } from '#src/errors';
import { writePolicy } from '#src/write-policy';
import { writeRows } from '#src/write-rows';

/**
 * Writes the policy and the demo users' roles to the Permit environment PERMIT_API_KEY belongs to,
 * then the demo rows to Postgres. Run `prisma db push` first: it creates the tables. Docker Compose
 * runs both once before the app starts; `pnpm setup-demo` runs this by hand. Safe to run again.
 */
let database: PrismaClient | undefined;
try {
  const config = loadPermitConfig();
  database = createDatabase(loadDatabaseUrl());
  console.log(`Writing the policy through ${config.apiUrl}`);
  const permit = new Permit({ token: config.apiKey, apiUrl: config.apiUrl });
  const log = (line: string) => console.log(`  ${line}`);
  await writePolicy(permit.api, log);
  console.log('Writing the demo rows');
  await writeRows(database, log);
  console.log('Setup done.');
} catch (err) {
  console.error(`Setup failed: ${describeError(err)}`);
  console.error(
    'Check that PERMIT_API_KEY is an environment API key, that PERMIT_API_URL reaches Permit, ' +
      'and that DATABASE_URL reaches Postgres with the tables from `prisma db push`.',
  );
  process.exitCode = 1;
} finally {
  await database?.$disconnect();
}
