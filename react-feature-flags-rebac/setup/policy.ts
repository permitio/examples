// The ReBAC policy and the demo data that the setup script writes to Permit, as data. It is the
// model the blog post builds in the Permit UI: two resources, their roles, a `parent` relation
// and the role derivations along it.
import type { IPermitApi, ResourceCreate, RoleAssignmentCreate, UserCreate } from 'permitio';
import { CATEGORIES, DEMO_USERS, SEED_DOCUMENTS, TENANT } from '#shared/demo';

type ResourceInstanceCreate = Parameters<IPermitApi['resourceInstances']['create']>[0];
type RelationshipTupleCreate = Parameters<IPermitApi['relationshipTuples']['create']>[0];

export const CATEGORY_ACTIONS = [
  'list-documents',
  'create-document',
  'rename',
  'delete',
  'manage-members',
] as const;
export const DOCUMENT_ACTIONS = ['read', 'edit', 'comment', 'delete'] as const;

const actions = (keys: readonly string[]) =>
  Object.fromEntries(keys.map((key) => [key, { name: key }]));

/**
 * In creation order: `Document` refers to `Category` through its `parent` relation.
 *
 * `manage-members` is the one action the post does not have: the original code let anyone who could
 * create documents also assign roles, Admin included. Here only a Category#Admin may.
 */
export const RESOURCES: readonly ResourceCreate[] = [
  {
    key: 'Category',
    name: 'Category',
    actions: actions(CATEGORY_ACTIONS),
    roles: {
      Admin: {
        name: 'Admin',
        permissions: ['create-document', 'delete', 'list-documents', 'rename', 'manage-members'],
      },
      Editor: { name: 'Editor', permissions: ['create-document', 'list-documents', 'rename'] },
      Viewer: { name: 'Viewer', permissions: ['list-documents'] },
    },
  },
  {
    key: 'Document',
    name: 'Document',
    actions: actions(DOCUMENT_ACTIONS),
    // A Category instance is the parent of the Document instances in it.
    relations: { parent: 'Category' },
    roles: {
      Editor: {
        name: 'Editor',
        // No role may delete a document.
        permissions: ['comment', 'edit', 'read'],
        // Role derivation: an Admin or Editor of a category is an Editor of every document in it.
        granted_to: {
          users_with_role: [
            { role: 'Admin', on_resource: 'Category', linked_by_relation: 'parent' },
            { role: 'Editor', on_resource: 'Category', linked_by_relation: 'parent' },
          ],
        },
      },
      Viewer: {
        name: 'Viewer',
        permissions: ['read'],
        // A Viewer of a category is a Viewer of every document in it.
        granted_to: {
          users_with_role: [
            { role: 'Viewer', on_resource: 'Category', linked_by_relation: 'parent' },
          ],
        },
      },
    },
  },
];

export const USERS: readonly UserCreate[] = DEMO_USERS.map(({ key, name }) => {
  const [first_name = name, last_name = ''] = name.split(' ');
  return { key, email: key, first_name, last_name };
});

export const RESOURCE_INSTANCES: readonly ResourceInstanceCreate[] = [
  ...CATEGORIES.map(({ id }) => ({ resource: 'Category', key: id, tenant: TENANT })),
  ...SEED_DOCUMENTS.map(({ id }) => ({ resource: 'Document', key: id, tenant: TENANT })),
];

/** Each seed document's category is its parent. */
export const RELATIONSHIP_TUPLES: readonly RelationshipTupleCreate[] = SEED_DOCUMENTS.map(
  ({ id, categoryId }) => documentTuple(id, categoryId),
);

/** The tuple that makes a category the parent of a document. The app writes one per new document. */
export function documentTuple(documentId: string, categoryId: string): RelationshipTupleCreate {
  return {
    subject: `Category:${categoryId}`,
    relation: 'parent',
    object: `Document:${documentId}`,
    tenant: TENANT,
  };
}

/** The demo users' roles on categories when the demo starts (DEMO_USERS' startingRoles). */
export const ROLE_ASSIGNMENTS: readonly RoleAssignmentCreate[] = DEMO_USERS.flatMap(
  ({ key, startingRoles }) =>
    Object.entries(startingRoles).map(([categoryId, role]) => ({
      user: key,
      role,
      resource_instance: `Category:${categoryId}`,
      tenant: TENANT,
    })),
);
