// The example's Permit policy, as the blog post plans it. scripts/setup-permit-policies.js writes
// it to a Permit environment, and the end-to-end test's stand-in PDP (e2e/mock-permit.js) decides
// checks from it.

/** @typedef {'create' | 'read' | 'delete'} Action */

/**
 * @typedef {object} ResourceDefinition
 * @property {string} key
 * @property {string} name
 * @property {string} description
 * @property {Record<Action, {}>} actions
 * @property {Record<string, { name: string; description: string; permissions: Action[] }>} roles
 * @property {Record<string, { type: 'string'; description: string }>} [attributes]
 */

/** @type {Record<'Document' | 'Folder', ResourceDefinition>} */
export const resourceConfig = {
  Document: {
    key: 'Document',
    name: 'Document',
    description: 'A document in the system',
    actions: { create: {}, read: {}, delete: {} },
    roles: {
      owner: {
        name: 'owner',
        description: 'Owner of the document',
        permissions: ['create', 'read', 'delete'],
      },
      editor: {
        name: 'editor',
        description: 'Editor of the document',
        permissions: ['read', 'delete'],
      },
    },
    attributes: {
      department: { type: 'string', description: 'Department that owns the document' },
    },
  },
  Folder: {
    key: 'Folder',
    name: 'Folder',
    description: 'A folder containing documents',
    actions: { create: {}, read: {}, delete: {} },
    roles: {
      admin: {
        name: 'admin',
        description: 'Admin of the folder',
        permissions: ['create', 'read', 'delete'],
      },
      editor: {
        name: 'editor',
        description: 'Editor of the folder',
        permissions: ['read', 'delete'],
      },
    },
  },
};

/**
 * The user attributes the ABAC user sets read, set when a user registers.
 *
 * @type {Record<string, { type: 'string'; description: string }>}
 */
export const userAttributes = {
  department: { type: 'string', description: 'The department the user works in' },
  classification: { type: 'string', description: 'Admin, or regular' },
};

/** A Document's parent is a Folder. */
export const parentRelation = {
  resource: 'Document',
  key: 'parent',
  name: 'Parent',
  subject_resource: 'Folder',
};

/** Role derivations: a role on the parent folder grants a role on the document. */
export const roleDerivations = [
  { documentRole: 'owner', folderRole: 'admin' },
  { documentRole: 'editor', folderRole: 'editor' },
];

/**
 * @typedef {{ equals: string | { ref: string } }} Condition
 *
 * @typedef {object} ConditionSetDefinition
 * @property {string} key
 * @property {string} name
 * @property {string} description
 * @property {'userset' | 'resourceset'} type
 * @property {string} [resource_id]
 * @property {{ allOf: { allOf: Record<string, Condition>[] }[] }} conditions
 */

/** @type {ConditionSetDefinition[]} */
export const userSets = [
  {
    key: 'QA_department_rules',
    name: 'Q/A department rules',
    description: 'QA users with the Admin classification',
    type: 'userset',
    conditions: {
      allOf: [
        {
          allOf: [
            { 'user.department': { equals: 'QA' } },
            { 'user.classification': { equals: 'Admin' } },
          ],
        },
      ],
    },
  },
  {
    key: 'engineering_department_rules',
    name: 'Engineering Department Rules',
    description: 'Engineering users with the Admin classification',
    type: 'userset',
    conditions: {
      allOf: [
        {
          allOf: [
            { 'user.department': { equals: 'Engineering' } },
            { 'user.classification': { equals: 'Admin' } },
          ],
        },
      ],
    },
  },
];

/** @type {ConditionSetDefinition} */
export const departmentalHierarchy = {
  key: 'departmental_hierarchy',
  name: 'Departmental Hierarchy',
  description: "Documents of the user's own department",
  type: 'resourceset',
  resource_id: 'Document',
  conditions: {
    allOf: [{ allOf: [{ 'resource.department': { equals: { ref: 'user.department' } } }] }],
  },
};

/** Each user set may create and read the documents in the resource set. */
export const abacRules = userSets.flatMap((userSet) =>
  ['Document:create', 'Document:read'].map((permission) => ({
    user_set: userSet.key,
    resource_set: departmentalHierarchy.key,
    permission,
  })),
);
