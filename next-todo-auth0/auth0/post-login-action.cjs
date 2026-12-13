/**
 * An Auth0 post-login Action that syncs each user to Permit at login, the way the blog post "Add
 * RBAC authorization to Auth0" does it. Paste this file into an Action (Actions > Library > Build
 * Action, trigger "Login / Post Login"), add the `permitio` dependency at the version in
 * ../package.json, and add the secret PERMIT_API_KEY. Set PERMIT_API_URL only when your Permit API
 * is not https://api.permit.io.
 *
 * The user key is the Auth0 user ID (`event.user.user_id`), the same key the app's task API checks
 * and its /postLogin page syncs, so the Action and the page can run side by side. The post keys
 * users by email instead; if you do that, change the permit.check() call in pages/api/tasks.ts and
 * lib/sync.ts to match.
 */
const { Permit } = require('permitio');

/** The tenant the app assigns roles in. Without multi-tenancy, Permit's `default` tenant. */
const TENANT = 'default';

/**
 * Creates or updates the user in Permit, then assigns each Auth0 role of the user. A role that
 * doesn't exist in Permit fails the login with Permit's 404, so a typo in a role name shows up.
 *
 * @param {{
 *   user: { user_id: string; email?: string; given_name?: string; family_name?: string };
 *   authorization?: { roles: string[] };
 *   secrets: { PERMIT_API_KEY: string; PERMIT_API_URL?: string };
 * }} event
 *   The post-login event Auth0 passes to the Action.
 */
exports.onExecutePostLogin = async (event) => {
  const permit = new Permit({
    token: event.secrets.PERMIT_API_KEY,
    ...(event.secrets.PERMIT_API_URL ? { apiUrl: event.secrets.PERMIT_API_URL } : {}),
  });
  const { user_id: key, email, given_name: firstName, family_name: lastName } = event.user;

  await permit.api.users.sync({ key, email, first_name: firstName, last_name: lastName });

  for (const role of event.authorization?.roles ?? []) {
    // Role keys are case-sensitive, so they must match the Auth0 role names. A role the user
    // already has is assigned again without an error, so this runs safely on every login.
    await permit.api.users.assignRole({ user: key, role, tenant: TENANT });
  }
};
