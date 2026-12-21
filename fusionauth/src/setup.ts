import { KICKSTART_CLIENT_ID, loadSetupConfig } from '#src/config';
import { FusionAuthError, listUsers, waitForKickstart } from '#src/fusionauth';
import { createPermit, describeError, syncUserToPermit } from '#src/permit';
import { writePolicy } from '#src/write-policy';

/**
 * Writes the example's policy to the Permit environment that PERMIT_API_KEY belongs to, then adds
 * every user FusionAuth already has to Permit with its role. The webhook adds the users FusionAuth
 * creates later. Docker Compose runs it once before the app starts; `pnpm setup-policy` runs it by
 * hand. Safe to run again.
 */
try {
  const config = loadSetupConfig();
  const permit = createPermit({
    token: config.permitApiKey,
    apiUrl: config.permitApiUrl,
    pdp: 'http://localhost:7766',
  });
  const log = (line: string) => console.log(`  ${line}`);
  console.log(`Writing the policy through ${config.permitApiUrl}`);
  await writePolicy(permit.api, log);

  console.log(`Waiting for FusionAuth at ${config.fusionAuthUrl} to finish Kickstart`);
  await waitForKickstart(config.fusionAuthUrl, config.fusionAuthApiKey, KICKSTART_CLIENT_ID);
  const users = await listUsers(config.fusionAuthUrl, config.fusionAuthApiKey);
  console.log(`Syncing ${users.length} FusionAuth users to Permit`);
  for (const user of users) {
    const role = await syncUserToPermit(permit, user);
    log(`${user.email}: ${role}`);
  }
  console.log('Setup done.');
} catch (err) {
  console.error(`Setup failed: ${describeError(err)}`);
  console.error(
    err instanceof FusionAuthError
      ? 'Check that FusionAuth runs and that FUSIONAUTH_API_KEY is the key Kickstart created.'
      : 'Check that PERMIT_API_KEY is an environment API key and that PERMIT_API_URL reaches Permit.',
  );
  process.exitCode = 1;
}
