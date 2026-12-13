/**
 * One-shot setup, safe to re-run: writes the Permit policy (scripts/policy.ts) to the environment
 * of PERMIT_API_KEY. Users and polls are added later, by the Edge Functions, as people sign up and
 * create polls. Run: `pnpm run setup` (or the Compose `setup` service).
 */
import { Permit } from 'permitio';
import { applyPolicy, type Log } from '#scripts/policy';

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

async function main(): Promise<void> {
  const apiUrl = process.env['PERMIT_API_URL'] || 'https://api.permit.io';
  const permit = new Permit({
    token: required('PERMIT_API_KEY'),
    apiUrl,
    log: { level: 'silent' },
  });
  const log: Log = (line) => console.log(line);
  console.log(`Permit policy (${apiUrl})`);
  await applyPolicy(permit, log);
  console.log('Setup done.');
}

try {
  await main();
} catch (error) {
  console.error(`Setup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
