/** The tenant every demo user belongs to, and the one the Elements show. */
export const TENANT = { key: 'default', name: 'Default Tenant' } as const;

export const ROLES = ['admin', 'editor', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export interface Persona {
  /** The Permit user key, and the `sub` of the user's JWT. */
  key: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  /** What the persona sees in the Elements, for the persona picker. */
  summary: string;
}

/** The demo users setup creates in Permit, one per role, all in {@link TENANT}. */
export const PERSONAS: readonly Persona[] = [
  {
    key: 'alice@example.com',
    email: 'alice@example.com',
    firstName: 'Alice',
    lastName: 'Admin',
    role: 'admin',
    summary: 'Manages editors and viewers, approves access requests, reads the audit log',
  },
  {
    key: 'bob@example.com',
    email: 'bob@example.com',
    firstName: 'Bob',
    lastName: 'Editor',
    role: 'editor',
    summary: "Changes viewers' roles, up to editor",
  },
  {
    key: 'carol@example.com',
    email: 'carol@example.com',
    firstName: 'Carol',
    lastName: 'Viewer',
    role: 'viewer',
    summary: 'Sees the members, asks for more access',
  },
];

export function findPersona(key: string): Persona | undefined {
  return PERSONAS.find((persona) => persona.key === key);
}

/** The demo user a `user` query parameter names, or the first one when it names none. */
export function personaFrom(user: string | string[] | undefined): Persona {
  const [defaultPersona] = PERSONAS;
  if (defaultPersona === undefined) throw new Error('There are no demo users');
  return (typeof user === 'string' ? findPersona(user) : undefined) ?? defaultPersona;
}

/** What each role may do to a `document`, as setup writes it to the policy. */
export const DOCUMENT_ACTIONS = ['read', 'update', 'delete'] as const;
export type DocumentAction = (typeof DOCUMENT_ACTIONS)[number];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly DocumentAction[]>> = {
  admin: ['read', 'update', 'delete'],
  editor: ['read', 'update'],
  viewer: ['read'],
};
