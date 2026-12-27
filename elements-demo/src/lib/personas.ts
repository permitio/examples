/** The demo's tenants. A user can have another role in each. */
export const TENANTS = [
  { key: 'default', name: 'Default Tenant' },
  { key: 'east', name: 'East Office' },
] as const;
export type TenantKey = (typeof TENANTS)[number]['key'];
export const DEFAULT_TENANT: TenantKey = 'default';

export function isTenant(key: string | null): key is TenantKey {
  return TENANTS.some((tenant) => tenant.key === key);
}

/**
 * A document in each tenant, by its Permit key: the resource instance of the Elements on one
 * document.
 */
export const DOCUMENTS: Readonly<Record<TenantKey, string>> = {
  default: 'handbook',
  east: 'east-handbook',
};

export const ROLES = ['admin', 'editor', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export interface Persona {
  /** The user's email address: their Permit user key, and the `sub` of their JWT. */
  key: string;
  firstName: string;
  lastName: string;
  /** The user's role in each tenant they belong to. */
  roles: Readonly<Partial<Record<TenantKey, Role>>>;
  /** What the persona sees in the Elements, for the persona picker. */
  summary: string;
  /** Setup invites the user in place of creating them: they have no role until they accept. */
  isInvited?: true;
  /** The user signed in too long ago, so nobody accepts their JWT any more. */
  hasExpiredJwt?: true;
}

export const PERSONAS: readonly Persona[] = [
  {
    key: 'alice@example.com',
    firstName: 'Alice',
    lastName: 'Admin',
    roles: { default: 'admin', east: 'viewer' },
    summary: 'Manages editors and viewers, approves requests and operations, reads the audit log',
  },
  {
    key: 'bob@example.com',
    firstName: 'Bob',
    lastName: 'Editor',
    roles: { default: 'editor', east: 'admin' },
    summary: "Changes viewers' roles, up to editor, and is the admin of the East Office",
  },
  {
    key: 'carol@example.com',
    firstName: 'Carol',
    lastName: 'Viewer',
    roles: { default: 'viewer' },
    summary: 'Sees the members, asks for more access and to delete a document',
  },
  {
    key: 'erin@example.com',
    firstName: 'Erin',
    lastName: 'Invited',
    roles: { default: 'viewer' },
    summary: 'Has no role until she accepts her invitation: Permit refuses her login',
    isInvited: true,
  },
  {
    key: 'olivia@example.com',
    firstName: 'Olivia',
    lastName: 'Expired',
    roles: { default: 'viewer' },
    summary: 'Signed in too long ago: her JWT has expired',
    hasExpiredJwt: true,
  },
];

export function findPersona(key: string | null): Persona | undefined {
  return PERSONAS.find((persona) => persona.key === key);
}

/** An admin of the tenant: the owner of its document, and the reviewer of its approvals. */
export function adminOf(tenant: TenantKey): string {
  const admin = PERSONAS.find(({ roles }) => roles[tenant] === 'admin');
  if (admin === undefined) throw new Error(`The tenant ${tenant} has no admin`);
  return admin.key;
}

/**
 * Whether the app lets a user open a tenant, as your own database would say. Users who sign in with
 * the OIDC provider belong to the default tenant.
 */
export function mayOpenTenant(user: string, tenant: string): boolean {
  const persona = findPersona(user);
  return persona === undefined ? tenant === DEFAULT_TENANT : Object.hasOwn(persona.roles, tenant);
}

/** What each role may do to a `document`, as setup writes it to the policy. */
export const DOCUMENT_ACTIONS = ['read', 'update', 'delete'] as const;
export type DocumentAction = (typeof DOCUMENT_ACTIONS)[number];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly DocumentAction[]>> = {
  admin: ['read', 'update', 'delete'],
  editor: ['read', 'update'],
  viewer: ['read'],
};

/** What the roles on one document allow, on top of the user's role in the tenant. */
export const DOCUMENT_ROLES = {
  owner: ['read', 'update', 'delete'],
  contributor: ['read', 'update'],
} as const satisfies Record<string, readonly DocumentAction[]>;
