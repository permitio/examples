import { ApiKeyLevel, Permit } from 'permitio';
import { permitSettings } from '@/lib/env';
import { DOCUMENT_ACTIONS, TENANT, type DocumentAction } from '@/lib/personas';

let client: Permit | undefined;

/** The Permit SDK client: checks go to the local PDP, API calls to the Permit API. */
export function getPermit(): Permit {
  if (client === undefined) {
    const { apiKey, apiUrl, pdpUrl } = permitSettings();
    client = new Permit({ token: apiKey, apiUrl, pdp: pdpUrl });
  }
  return client;
}

let environmentId: Promise<string> | undefined;

/** The id of the environment the API key belongs to: the `envId` of the Elements login. */
export function getEnvironmentId(): Promise<string> {
  environmentId ??= (async () => {
    const permit = getPermit();
    await permit.api.ensureAccessLevel(ApiKeyLevel.ENVIRONMENT_LEVEL_API_KEY);
    const id = permit.config.apiContext.environment;
    if (id === null) throw new Error('The Permit API key is not an environment-level key');
    return id;
  })().catch((error: unknown) => {
    environmentId = undefined;
    throw error;
  });
  return environmentId;
}

export type DocumentPermissions = Record<DocumentAction, boolean>;

/**
 * What the user may do to a document in the demo tenant, asked of the PDP in one bulk call. The PDP
 * logs each decision, so these checks are what the Audit Logs element lists.
 */
export async function documentPermissions(user: string): Promise<DocumentPermissions> {
  // Permit check: one decision per document action
  const decisions = await getPermit().bulkCheck(
    DOCUMENT_ACTIONS.map((action) => ({
      user,
      action,
      resource: { type: 'document', tenant: TENANT.key },
    })),
  );
  return {
    read: decisions[0] === true,
    update: decisions[1] === true,
    delete: decisions[2] === true,
  };
}
