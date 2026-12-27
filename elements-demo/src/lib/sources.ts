// oxlint-disable import/default -- The rule reads the file itself, not the text that `?raw` gives.
import elementIframe from '@/elements/ElementIframe.tsx?raw';
import invitation from '@/elements/invitation.ts?raw';
import bearer from '@/elements/login/bearer.ts?raw';
import cookie from '@/elements/login/cookie.ts?raw';
import frontendOnly from '@/elements/login/frontend-only.ts?raw';
import header from '@/elements/login/header.ts?raw';
import privateBrowser from '@/elements/login/private-browser.ts?raw';
import mountedElement from '@/elements/MountedElement.tsx?raw';
import signOut from '@/elements/sign-out.ts?raw';
import shownElement from '@/lib/shown-element.ts?raw';
import loginRoute from '@/app/api/elements/login/route.ts?raw';
import privateLoginRoute from '@/app/api/elements/login/private/route.ts?raw';
import approvals from '@/app/api/approvals/route.ts?raw';
import loginAs from '@/lib/elements-server.ts?raw';

/** The files that the pages show: the code that runs, as it is. */
export const SOURCES = {
  bearer: { file: 'src/elements/login/bearer.ts', code: bearer },
  cookie: { file: 'src/elements/login/cookie.ts', code: cookie },
  frontendOnly: { file: 'src/elements/login/frontend-only.ts', code: frontendOnly },
  header: { file: 'src/elements/login/header.ts', code: header },
  supportsPrivateBrowser: { file: 'src/elements/login/private-browser.ts', code: privateBrowser },
  mount: { file: 'src/elements/MountedElement.tsx', code: mountedElement },
  iframe: { file: 'src/elements/ElementIframe.tsx', code: elementIframe },
  shownElement: { file: 'src/lib/shown-element.ts', code: shownElement },
  signOut: { file: 'src/elements/sign-out.ts', code: signOut },
  invitation: { file: 'src/elements/invitation.ts', code: invitation },
  loginRoute: { file: 'src/app/api/elements/login/route.ts', code: loginRoute },
  privateLoginRoute: {
    file: 'src/app/api/elements/login/private/route.ts',
    code: privateLoginRoute,
  },
  approvals: { file: 'src/app/api/approvals/route.ts', code: approvals },
  loginAs: { file: 'src/lib/elements-server.ts', code: loginAs },
} as const;
