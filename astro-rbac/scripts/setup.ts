/**
 * One-shot setup, safe to re-run: writes the blog post's Permit policy, creates the user from
 * `src/utils/user.json` as an Employee, then waits until the PDP answers with that policy. Run:
 * `pnpm run setup` (or the Compose `setup` service).
 */
import { currentUser } from '@/lib/access';
import { permitSettings } from '@/lib/config';
import { getPermit } from '@/lib/permit';
import { applyPolicy, applyUser, type Log } from '#scripts/policy';
import { waitForPdp } from '#scripts/wait-for-pdp';

async function main(): Promise<void> {
  const log: Log = (line) => console.log(line);
  const settings = permitSettings();
  const permit = getPermit();
  const user = currentUser();
  console.log(`Permit policy (${settings.apiUrl})`);
  await applyPolicy(permit, log);
  console.log('User');
  await applyUser(permit, user, log);
  console.log(`Waiting for the PDP (${settings.pdp})`);
  await waitForPdp(permit, user.key, { timeoutMs: 120_000, intervalMs: 2_000 });
  console.log('Setup done.');
}

try {
  await main();
} catch (error) {
  console.error(`Setup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
