import { Permit } from 'permitio';
import type { PermitConfig } from '#src/config';

/**
 * The calls the app makes to Permit: checks and the user's permissions go to the PDP, and the
 * writes of users, tenants and role assignments go to Permit's API. The SDK's `Permit` client fits
 * it; the tests pass a fake.
 */
/** What the PDP's `/user-permissions` answers: per tenant (`__tenant:<key>`) or instance. */
export type UserPermissions = Record<string, { permissions: string[]; roles?: string[] }>;

export interface AppPermit {
  check(user: string, action: string, resource: { type: string; tenant: string }): Promise<boolean>;
  getUserPermissions(user: string): Promise<UserPermissions>;
  api: {
    users: {
      sync(user: {
        key: string;
        email: string;
        first_name?: string;
        last_name?: string;
      }): Promise<unknown>;
      assignRole(assignment: { user: string; role: string; tenant: string }): Promise<unknown>;
    };
    tenants: {
      create(tenant: { key: string; name: string }): Promise<unknown>;
      update(key: string, tenant: { name: string }): Promise<unknown>;
      delete(key: string): Promise<void>;
    };
  };
}

/**
 * The app's Permit client. The writes go through the PDP too (`proxyFactsViaPdp`): the PDP passes
 * them on to Permit's API and answers once it has the change itself, for up to `factsSyncTimeout`
 * seconds. So the list a user just created, or was just given, is there on the next request,
 * without the sleep the original app needed.
 */
export function createPermit(config: PermitConfig): AppPermit {
  return new Permit({
    token: config.apiKey,
    apiUrl: config.apiUrl,
    pdp: config.pdpUrl,
    proxyFactsViaPdp: true,
    factsSyncTimeout: 10,
  });
}
