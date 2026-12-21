import EmailPassword, { type APIInterface } from 'supertokens-node/recipe/emailpassword';
import Session from 'supertokens-node/recipe/session';
import type { TypeInput } from 'supertokens-node/types';
import { appInfo } from '#config/appInfo';
import { describeError } from '#lib/errors';
import { registerUserInPermit } from '#lib/users';

type SignUpPOST = NonNullable<APIInterface['signUpPOST']>;

/**
 * Wraps SuperTokens' sign-up API: the handoff point between authentication (SuperTokens) and
 * authorization (Permit). Once SuperTokens has created the user, it is added to Permit with its
 * role. If Permit refuses, the new session is revoked and the form shows the error, so no one is
 * signed in without a role.
 */
export function syncNewUsersToPermit(signUp: SignUpPOST): SignUpPOST {
  return async (input) => {
    const response = await signUp(input);
    if (response.status !== 'OK') return response;

    const { user, session } = response;
    try {
      const email = user.emails[0];
      if (email === undefined)
        throw new Error('SuperTokens returned the new user without an email');
      const role = await registerUserInPermit(user.id, email);
      console.info(`Synced ${user.id} (${email}) to Permit with the ${role} role.`);
      return response;
    } catch (error) {
      console.error(`Could not add ${user.id} to Permit: ${describeError(error)}`);
      await session.revokeSession();
      return {
        status: 'GENERAL_ERROR',
        message:
          'Your account was created, but the app could not add it to Permit. See the app log.',
      };
    }
  };
}

export function backendConfig(env: Readonly<Record<string, string | undefined>> = process.env) {
  const config: TypeInput = {
    framework: 'express',
    supertokens: {
      connectionURI: env['SUPERTOKENS_CONNECTION_URI'] || 'http://localhost:3567',
    },
    appInfo: appInfo(env['APP_URL'] || 'http://localhost:3000'),
    recipeList: [
      EmailPassword.init({
        override: {
          apis: (original) => ({
            ...original,
            // SuperTokens' implementation is a proxy that needs `this`, so it is bound here.
            ...(original.signUpPOST && {
              signUpPOST: syncNewUsersToPermit(original.signUpPOST.bind(original)),
            }),
          }),
        },
      }),
      Session.init(),
    ],
    telemetry: false,
  };
  return config;
}
