import type { SuperTokensConfig } from 'supertokens-auth-react';
import EmailPassword from 'supertokens-auth-react/recipe/emailpassword';
import Session from 'supertokens-auth-react/recipe/session';
import { appInfo } from '#config/appInfo';

/** Runs in the browser only: the app's address is the page's own origin. */
export function frontendConfig(): SuperTokensConfig {
  return {
    appInfo: appInfo(window.location.origin),
    recipeList: [EmailPassword.init(), Session.init()],
    // After sign-in or sign-up, go to the demo page unless the user came from another page.
    getRedirectionURL: async (context) => {
      if (context.action !== 'SUCCESS') return undefined;
      return context.redirectToPath ?? '/demo';
    },
  };
}
