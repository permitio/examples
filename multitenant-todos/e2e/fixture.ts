/** What the browser test, its mock Auth0 and its mock Permit share. Test only. */

export const PORTS = {
  app: Number(process.env['E2E_APP_PORT'] ?? '3110'),
  idp: Number(process.env['E2E_IDP_PORT'] ?? '9410'),
  permit: Number(process.env['E2E_PERMIT_PORT'] ?? '7110'),
};

export const APP_URL = `http://localhost:${PORTS.app}`;
export const IDP_URL = `http://127.0.0.1:${PORTS.idp}`;
export const CLIENT_ID = 'e2e-client';
export const AUDIENCE = 'https://multitenant-todos.example.com';

export interface Person {
  sub: string;
  email: string;
  given_name: string;
  family_name: string;
}

/** The users the mock Auth0 signs in, by the name on its login page's buttons. */
export const PEOPLE: Record<string, Person> = {
  alice: {
    sub: 'auth0|e2e-alice',
    email: 'alice@example.com',
    given_name: 'Alice',
    family_name: 'Anders',
  },
  bob: { sub: 'auth0|e2e-bob', email: 'bob@example.com', given_name: 'Bob', family_name: 'Berg' },
};
