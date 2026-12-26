import permit, { type DeploymentOptions } from '@permitio/permit-js';

async function endAppSession(): Promise<void> {
  const response = await fetch('/api/auth/session', { method: 'DELETE' });
  if (!response.ok) throw new Error(`Could not end the app's session: HTTP ${response.status}`);
}

/**
 * Ends the Elements session and your app's own. With `envId` it also works on a page that has not
 * logged in, for example after a reload. True when Permit confirmed the end of the session.
 */
export async function signOut(envId: string, deployment: DeploymentOptions): Promise<boolean> {
  const [isConfirmed] = await Promise.all([
    permit.elements.logout({ envId, ...deployment }),
    endAppSession(),
  ]);
  return isConfirmed;
}
