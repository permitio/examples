import type { LoginMethod } from '@permitio/permit-js';
import { logIn as bearer } from '@/elements/login/bearer';
import { logIn as cookie } from '@/elements/login/cookie';
import { logIn as frontendOnly } from '@/elements/login/frontend-only';
import { logIn as header } from '@/elements/login/header';
import { logIn as supportsPrivateBrowser } from '@/elements/login/private-browser';
import type { ElementsLogin } from '@/elements/login/types';

interface Method {
  title: string;
  summary: string;
  logIn: (login: ElementsLogin) => Promise<true>;
}

/** The login methods of the Elements SDK, by the names it gives them. */
export const LOGIN_METHODS: Readonly<Record<LoginMethod, Method>> = {
  cookie: {
    title: 'Cookie',
    summary: 'Your server knows its users by a session cookie',
    logIn: cookie,
  },
  bearer: {
    title: 'Bearer token',
    summary: 'Your server takes an Authorization: Bearer token',
    logIn: bearer,
  },
  header: {
    title: 'Custom header',
    summary: 'Your server takes another header',
    logIn: header,
  },
  frontendOnly: {
    title: 'Frontend only',
    summary: 'No login route: Permit verifies the user’s JWT',
    logIn: frontendOnly,
  },
  supportsPrivateBrowser: {
    title: 'Private browser',
    summary: 'No session cookie: the page gives the element a token',
    logIn: supportsPrivateBrowser,
  },
};

export const LOGIN_METHOD_KEYS = Object.keys(LOGIN_METHODS) as LoginMethod[];
