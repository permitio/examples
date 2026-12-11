import { DOCUMENT_ACTIONS, ROLE_PERMISSIONS, ROLES, TENANT, type Persona } from '@/lib/personas';
import type { ApiRequest, EnvironmentScope } from '@/setup/permit-rest';

const CONFLICT = [409] as const;

const capitalized = (word: string) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/**
 * The policy and the demo data, in the order they must be written: the `document` resource, the
 * three roles with their permissions, the tenant, the users, then their roles. Each call is an
 * upsert or treats "already exists" (409) as done, so setup can run again. A role that already
 * exists keeps the permissions it has.
 */
export function seedRequests(
  { project, environment }: EnvironmentScope,
  personas: readonly Persona[],
): ApiRequest[] {
  const schema = `/v2/schema/${project}/${environment}`;
  const facts = `/v2/facts/${project}/${environment}`;
  const requests: ApiRequest[] = [
    {
      method: 'POST',
      path: `${schema}/resources`,
      body: {
        key: 'document',
        name: 'Document',
        actions: Object.fromEntries(DOCUMENT_ACTIONS.map((action) => [action, {}])),
      },
      accept: CONFLICT,
    },
  ];
  for (const role of ROLES) {
    requests.push({
      method: 'POST',
      path: `${schema}/roles`,
      body: {
        key: role,
        name: capitalized(role),
        permissions: ROLE_PERMISSIONS[role].map((action) => `document:${action}`),
      },
      accept: CONFLICT,
    });
  }
  requests.push({
    method: 'POST',
    path: `${facts}/tenants`,
    body: { key: TENANT.key, name: TENANT.name },
    accept: CONFLICT,
  });
  for (const { key, email, firstName, lastName } of personas) {
    requests.push({
      method: 'PUT',
      path: `${facts}/users/${encodeURIComponent(key)}`,
      body: { key, email, first_name: firstName, last_name: lastName },
    });
  }
  for (const { key, role } of personas) {
    requests.push({
      method: 'POST',
      path: `${facts}/role_assignments`,
      body: { user: key, role, tenant: TENANT.key },
      accept: CONFLICT,
    });
  }
  return requests;
}
