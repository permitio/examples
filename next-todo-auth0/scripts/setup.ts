/**
 * One-shot setup, safe to re-run: writes the Permit policy (the `task` resource and the admin,
 * manager and viewer roles). Users come from Auth0: each one is synced to Permit on first login.
 * Run: `pnpm run setup` (or the Compose `setup` service).
 */
import { applyPolicy, type Log } from '#scripts/policy';
import { permitSettings } from '@/lib/config';
import { getPermit } from '@/lib/permit';

async function main(): Promise<void> {
  const log: Log = (line) => console.log(line);
  console.log(`Permit policy (${permitSettings().apiUrl})`);
  await applyPolicy(getPermit(), log);
  console.log('Setup done.');
}

try {
  await main();
} catch (error) {
  console.error(`Setup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
