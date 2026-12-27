import {
  adminOf,
  DOCUMENT_ACTIONS,
  DOCUMENT_ROLES,
  DOCUMENTS,
  ROLE_PERMISSIONS,
  ROLES,
  TENANTS,
  type Persona,
} from '@/lib/personas';
import type { ApiRequest, EnvironmentScope } from '@/setup/permit-rest';

const CONFLICT = [409] as const;

const capitalized = (word: string) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/**
 * The policy and the demo data, in the order they must be written: the `document` resource, the
 * three roles of a tenant and the two of one document with their permissions, the tenants, the
 * document of each, the users, then their roles, the owners of the documents last. Each call is an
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
  for (const [role, permissions] of Object.entries(DOCUMENT_ROLES)) {
    requests.push({
      method: 'POST',
      path: `${schema}/resources/document/roles`,
      body: { key: role, name: capitalized(role), permissions },
      accept: CONFLICT,
    });
  }
  for (const { key, name } of TENANTS) {
    requests.push({
      method: 'POST',
      path: `${facts}/tenants`,
      body: { key, name },
      accept: CONFLICT,
    });
    requests.push({
      method: 'POST',
      path: `${facts}/resource_instances`,
      body: { key: DOCUMENTS[key], resource: 'document', tenant: key },
      accept: CONFLICT,
    });
  }
  for (const { key, firstName, lastName } of personas) {
    requests.push({
      method: 'PUT',
      path: `${facts}/users/${encodeURIComponent(key)}`,
      body: { key, email: key, first_name: firstName, last_name: lastName },
    });
  }
  for (const { key, roles } of personas) {
    for (const [tenant, role] of Object.entries(roles)) {
      requests.push({
        method: 'POST',
        path: `${facts}/role_assignments`,
        body: { user: key, role, tenant },
        accept: CONFLICT,
      });
    }
  }
  for (const { key: tenant } of TENANTS) {
    requests.push({
      method: 'POST',
      path: `${facts}/role_assignments`,
      body: {
        user: adminOf(tenant),
        role: 'owner',
        resource_instance: `document:${DOCUMENTS[tenant]}`,
        tenant,
      },
      accept: CONFLICT,
    });
  }
  return requests;
}
