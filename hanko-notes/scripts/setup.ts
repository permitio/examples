/**
 * One-shot setup, safe to re-run: writes the Permit policy (scripts/policy.ts). Hanko users are
 * synced to Permit when they sign in, so there are no demo users to create. Run: `pnpm run setup`
 * (or the Compose `setup` service).
 */
import { applyPolicy, type Log } from '#scripts/policy';
import { permitSettings } from '@/lib/config';
import { getPermit } from '@/lib/permit';

async function main(): Promise<void> {
  const log: Log = (line) => console.log(line);
  const { apiUrl } = permitSettings();
  console.log(`Permit policy (${apiUrl})`);
  await applyPolicy(getPermit(), log);
  console.log('Setup done.');
}

try {
  await main();
} catch (error) {
  console.error(`Setup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
