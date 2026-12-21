/**
 * What the visual test's stand-in for Permit knows: the example's roles and the users the test
 * signs in as. test/e2e-fixture.test.ts checks the roles against src/policy.ts.
 */

/** The actions each role may take on the `hello` resource. */
export const ROLE_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  admin: ['say', 'wave'],
  viewer: ['wave'],
};

export interface Persona {
  /** The Cognito `sub`, which the app uses as the Permit user key. */
  sub: string;
  email: string;
  /** The roles Permit holds for the user before it signs in. */
  roles: readonly string[];
}

export const PERSONAS = {
  admin: {
    sub: 'e2e00000-0000-4000-8000-00000000000a',
    email: 'admin@example.com',
    roles: ['admin'],
  },
  viewer: {
    sub: 'e2e00000-0000-4000-8000-00000000000b',
    email: 'viewer@example.com',
    roles: ['viewer'],
  },
  // No role yet: the app's sync gives it the default role, viewer.
  newcomer: {
    sub: 'e2e00000-0000-4000-8000-00000000000c',
    email: 'newcomer@example.com',
    roles: [],
  },
} as const satisfies Record<string, Persona>;

export type PersonaName = keyof typeof PERSONAS;

export function isPersonaName(value: string): value is PersonaName {
  return Object.hasOwn(PERSONAS, value);
}

/** Where the stand-ins listen while the visual test runs. */
export const PORTS = { app: 3290, cognito: 3291, permit: 7290 } as const;
