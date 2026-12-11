import type { ResourceCreate, RoleCreate, UserCreate } from 'permitio';

/**
 * The Permit policy for this example's Trino cluster: one catalog (`postgresql`), one schema
 * (`public`) and two tables (`projects`, `tasks`).
 *
 * The resources match what `permit env apply trino` creates from the same cluster: the same keys,
 * names and actions. The two tables also get the actions that turn on the row filters and the
 * column masks in trino-authz.yaml.
 */

export const TENANT = 'default';

const CATALOG = 'postgresql';
const SCHEMA = 'public';
export const TABLES = ['projects', 'tasks'] as const;
type Table = (typeof TABLES)[number];

export const SYSTEM_RESOURCE = 'trino_sys';
export const CATALOG_RESOURCE = `trino_catalog_${CATALOG}`;
export const SCHEMA_RESOURCE = `trino_schema_${CATALOG}_${SCHEMA}`;
export const tableResource = (table: Table) => `trino_table_${CATALOG}_${SCHEMA}_${table}`;

/** The row filter actions in trino-authz.yaml, per table. */
export const ROW_FILTER_ACTIONS: Record<Table, string[]> = {
  projects: ['filter_only_active'],
  tasks: ['filter_out_todo', 'filter_only_high'],
};

/** The action that turns on the column masks in trino-authz.yaml (the PDP's default). */
export const COLUMN_MASK_ACTION = 'AddColumnMask';

/** The Trino operations the CLI gives each table (and each column) resource. */
const TABLE_ACTIONS = [
  'ShowCreateTable',
  'CreateTable',
  'DropTable',
  'RenameTable',
  'SetTableProperties',
  'SetTableComment',
  'AddColumn',
  'AlterColumn',
  'DropColumn',
  'RenameColumn',
  'SelectFromColumns',
  'InsertIntoTable',
  'DeleteFromTable',
  'TruncateTable',
  'UpdateTableColumns',
  'ShowTables',
  'FilterTables',
  'ShowColumns',
  'FilterColumns',
  'SetTableAuthorization',
];

const actions = (keys: readonly string[]) =>
  Object.fromEntries(keys.map((key) => [key, { name: key }]));

export const resources: ResourceCreate[] = [
  {
    key: SYSTEM_RESOURCE,
    name: 'Trino System',
    description: 'Trino system-level resource for system-wide actions.',
    actions: actions([
      'ImpersonateUser',
      'ExecuteQuery',
      'ViewQueryOwnedBy',
      'FilterViewQueryOwnedBy',
      'KillQueryOwnedBy',
      'ReadSystemInformation',
      'WriteSystemInformation',
      'SetSystemSessionProperty',
      'GetRowFilters',
      'GetColumnMask',
    ]),
  },
  {
    key: CATALOG_RESOURCE,
    name: `Catalog: ${CATALOG}`,
    description: `Trino resource type: catalog. Trino catalog: ${CATALOG}`,
    actions: actions(['AccessCatalog', 'CreateCatalog', 'DropCatalog', 'FilterCatalogs']),
  },
  {
    key: SCHEMA_RESOURCE,
    name: `Schema: ${CATALOG}.${SCHEMA}`,
    description: `Trino resource type: schema. Schema ${SCHEMA} in catalog ${CATALOG}`,
    actions: actions([
      'CreateSchema',
      'DropSchema',
      'RenameSchema',
      'SetSchemaAuthorization',
      'ShowSchemas',
      'FilterSchemas',
      'ShowCreateSchema',
    ]),
  },
  ...TABLES.map((table) => ({
    key: tableResource(table),
    name: `Table: ${CATALOG}.${SCHEMA}.${table}`,
    description: `Trino resource type: table. TABLE ${table} in ${CATALOG}.${SCHEMA}`,
    actions: actions([...TABLE_ACTIONS, ...ROW_FILTER_ACTIONS[table], COLUMN_MASK_ACTION]),
  })),
];

const grant = (resource: string, keys: readonly string[]) =>
  keys.map((action) => `${resource}:${action}`);

/** What every role needs to run a query on the two tables and list them. */
const readTables = [
  ...grant(SYSTEM_RESOURCE, ['ExecuteQuery']),
  ...grant(CATALOG_RESOURCE, ['AccessCatalog', 'FilterCatalogs']),
  ...grant(SCHEMA_RESOURCE, ['ShowSchemas', 'FilterSchemas']),
  ...TABLES.flatMap((table) =>
    grant(tableResource(table), [
      'SelectFromColumns',
      'ShowTables',
      'FilterTables',
      'ShowColumns',
      'FilterColumns',
    ]),
  ),
];

export const roles: RoleCreate[] = [
  {
    key: 'admin',
    name: 'Admin',
    description: 'Every action on the catalog, the schema and both tables. No filters, no masks.',
    permissions: [
      ...grant(SYSTEM_RESOURCE, ['ExecuteQuery', 'ReadSystemInformation']),
      ...grant(CATALOG_RESOURCE, ['AccessCatalog', 'FilterCatalogs']),
      ...grant(SCHEMA_RESOURCE, ['ShowSchemas', 'FilterSchemas', 'ShowCreateSchema']),
      ...TABLES.flatMap((table) => grant(tableResource(table), TABLE_ACTIONS)),
    ],
  },
  {
    key: 'editor',
    name: 'Editor',
    description: 'Reads, creates and updates projects and tasks, but may not delete them.',
    permissions: [
      ...readTables,
      ...TABLES.flatMap((table) =>
        grant(tableResource(table), ['InsertIntoTable', 'UpdateTableColumns']),
      ),
    ],
  },
  {
    key: 'viewer',
    name: 'Viewer',
    description:
      'Reads active projects and tasks that are not to-do, with the descriptions masked.',
    permissions: [
      ...readTables,
      ...grant(tableResource('projects'), ['filter_only_active', COLUMN_MASK_ACTION]),
      ...grant(tableResource('tasks'), ['filter_out_todo', COLUMN_MASK_ACTION]),
    ],
  },
];

/** The demo users. Their keys are the Trino user names the app and the Trino CLI query as. */
export const users: UserCreate[] = [
  { key: 'admin', first_name: 'Ada', last_name: 'Admin', email: 'admin@example.com' },
  { key: 'alice', first_name: 'Alice', last_name: 'Viewer', email: 'alice@example.com' },
  { key: 'bob', first_name: 'Bob', last_name: 'Editor', email: 'bob@example.com' },
  { key: 'dave', first_name: 'Dave', last_name: 'No Role', email: 'dave@example.com' },
];

export const roleAssignments = [
  { user: 'admin', role: 'admin', tenant: TENANT },
  { user: 'alice', role: 'viewer', tenant: TENANT },
  { user: 'bob', role: 'editor', tenant: TENANT },
];
