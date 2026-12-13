/**
 * One-shot setup, safe to re-run: writes the Permit policy (the `Task` resource, the admin, editor,
 * moderator and user roles, and the paid-user ABAC rule) and the six demo users. Run: `pnpm run
 * setup` (or the Compose `setup` service).
 */
import { applyPolicy, type Log } from '#scripts/policy';
import { permitSettings } from '@/lib/config';
import { getPermit } from '@/lib/permit';

async function main(): Promise<void> {
  const log: Log = (line) => console.log(line);
  console.log(`Permit policy and demo users (${permitSettings().apiUrl})`);
  await applyPolicy(getPermit(), log);
  console.log('Setup done.');
}

try {
  await main();
} catch (error) {
  console.error(`Setup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
