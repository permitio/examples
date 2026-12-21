/**
 * The blog post's permission model, as data: the RBAC roles of "Designing a Simple RBAC Permissions
 * Model" and the ABAC rules of "Evolve your Permissions with ABAC". `src/write-policy.ts` writes it
 * to a Permit environment, `decide` evaluates it the way the PDP does, and the tests check both.
 */

/** The API's resources: the first part of each protected path, such as `/post`. */
export const RESOURCES = ['post', 'author', 'comment'] as const;
export type ResourceKey = (typeof RESOURCES)[number];

/**
 * The actions, one per HTTP method. The authorization middleware sends the request's method,
 * lowercased, as the action: `POST /post` asks for `post` on `post`.
 */
export const ACTIONS = ['get', 'post', 'put', 'delete', 'patch'] as const;
export type Action = (typeof ACTIONS)[number];

export const RESOURCE_NAMES: Record<ResourceKey, string> = {
  post: 'Post',
  author: 'Author',
  comment: 'Comment',
};

export const ACTION_NAMES: Record<Action, string> = {
  get: 'Get',
  post: 'Create',
  put: 'Update',
  delete: 'Delete',
  patch: 'Patch',
};

/** A boolean attribute of the post resource, sent with each check from the request body. */
export const PUBLISHED = 'published';
/** A boolean attribute of the user, stored in Permit with the user. */
export const APPROVED = 'approved';

export const ROLE_KEYS = ['admin', 'writer', 'commenter'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export interface Role {
  key: RoleKey;
  name: string;
  description: string;
  /** What the role may do on every instance of each resource. */
  grants: Partial<Record<ResourceKey, readonly Action[]>>;
}

/**
 * The roles. Writers lost the plain `post` action on posts in the post's ABAC step: they may create
 * only unpublished posts, through the `unpublished_posts` resource set below.
 */
export const ROLES: readonly Role[] = [
  {
    key: 'admin',
    name: 'Admin',
    description: 'May do anything to posts, authors and comments',
    grants: { post: ACTIONS, author: ACTIONS, comment: ACTIONS },
  },
  {
    key: 'writer',
    name: 'Writer',
    description: 'Updates and deletes posts, creates unpublished ones, and reads comments',
    grants: { post: ['get', 'put', 'delete', 'patch'], comment: ['get'] },
  },
  {
    key: 'commenter',
    name: 'Commenter',
    description: 'Reads and creates comments',
    grants: { comment: ['get', 'post'] },
  },
];

/** A user set: the users whose boolean attribute has this value. */
export interface UserSet {
  key: string;
  name: string;
  attribute: typeof APPROVED;
  equals: boolean;
}

/** A resource set: the instances of a resource whose boolean attribute has this value. */
export interface ResourceSet {
  key: string;
  name: string;
  resource: ResourceKey;
  attribute: typeof PUBLISHED;
  equals: boolean;
}

export const USER_SETS: readonly UserSet[] = [
  { key: 'approved_writers', name: 'Approved writers', attribute: APPROVED, equals: true },
];

export const RESOURCE_SETS: readonly ResourceSet[] = [
  {
    key: 'unpublished_posts',
    name: 'Unpublished posts',
    resource: 'post',
    attribute: PUBLISHED,
    equals: false,
  },
];

/**
 * The ABAC grants. Each pairs a role or a user set with a resource or a resource set, as a cell of
 * Permit's policy editor does: writers may create unpublished posts, and approved writers any
 * post.
 */
export type SetGrant =
  | { role: RoleKey; resourceSet: string; action: Action }
  | { userSet: string; resource: ResourceKey; action: Action };

export const SET_GRANTS: readonly SetGrant[] = [
  { role: 'writer', resourceSet: 'unpublished_posts', action: 'post' },
  { userSet: 'approved_writers', resource: 'post', action: 'post' },
];

export interface DemoUser {
  key: string;
  name: string;
  role: RoleKey;
  attributes: Partial<Record<typeof APPROVED, boolean>>;
}

/** The users of the post's tests. Setup creates them in Permit with these roles and attributes. */
export const DEMO_USERS: readonly DemoUser[] = [
  { key: 'admin@permit-blog.app', name: 'Admin', role: 'admin', attributes: {} },
  { key: 'writer@permit-blog.app', name: 'Writer', role: 'writer', attributes: {} },
  {
    key: 'approved_writer@permit-blog.app',
    name: 'Approved writer',
    role: 'writer',
    attributes: { approved: true },
  },
  { key: 'commenter@permit-blog.app', name: 'Commenter', role: 'commenter', attributes: {} },
];

/** Permit lets every user in a tenant; the demo users are in this one. */
export const TENANT = 'default';

export function isResourceKey(value: unknown): value is ResourceKey {
  return (RESOURCES as readonly unknown[]).includes(value);
}

export function isAction(value: unknown): value is Action {
  return (ACTIONS as readonly unknown[]).includes(value);
}

export interface CheckedResource {
  type: string;
  attributes: Record<string, unknown>;
}

/**
 * The policy's answer for a demo user, as Permit's PDP gives it: a role grant, or a set grant whose
 * user side and resource side both match. An unknown user is denied.
 */
export function decide(userKey: string, action: string, resource: CheckedResource): boolean {
  const user = DEMO_USERS.find((u) => u.key === userKey);
  if (user === undefined || !isAction(action) || !isResourceKey(resource.type)) return false;
  const type = resource.type;
  const role = ROLES.find((r) => r.key === user.role);
  if (role?.grants[type]?.includes(action)) return true;
  return SET_GRANTS.some((grant) => {
    if (grant.action !== action) return false;
    const userMatches =
      'role' in grant
        ? grant.role === user.role
        : USER_SETS.some(
            (s) => s.key === grant.userSet && user.attributes[s.attribute] === s.equals,
          );
    const resourceMatches =
      'resource' in grant
        ? grant.resource === type
        : RESOURCE_SETS.some(
            (s) =>
              s.key === grant.resourceSet &&
              s.resource === type &&
              resource.attributes[s.attribute] === s.equals,
          );
    return userMatches && resourceMatches;
  });
}
