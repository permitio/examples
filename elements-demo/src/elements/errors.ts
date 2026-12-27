import type { ElementsErrorCode } from '@permitio/permit-js';

const ADVICE: Readonly<Record<ElementsErrorCode, string>> = {
  INVALID_OPTIONS: 'Correct the call, as the message says. Nothing was sent.',
  USER_NOT_FOUND: 'Sync the user to Permit and assign a role in the tenant.',
  TENANT_NOT_FOUND: "Check the tenant's key, or create the tenant in Permit.",
  FORBIDDEN_ACCESS:
    'Give your login route the API key of the environment, with write or admin access.',
  LOGIN_REFUSED: 'Your login route refused, see the status, or Permit did, see the message.',
  INVALID_RESPONSE: 'Check what your login route answers.',
  REQUEST_FAILED:
    "The network, CORS or a Content-Security-Policy stopped a request. The browser's console " +
    'says which.',
  TIMEOUT: 'No answer to one step of the call within 10 seconds. A login can be tried again.',
  UNSUPPORTED_ENVIRONMENT: 'Call it in a browser page, and leave the hidden login iframe there.',
  APPROVE_REFUSED: 'Permit refused the invitation. The detail says why.',
};

/** What a developer can do about an error of the Elements SDK. A minor release may add a code. */
export function adviceFor(code: string): string {
  return ADVICE[code as ElementsErrorCode] ?? 'See the message.';
}
