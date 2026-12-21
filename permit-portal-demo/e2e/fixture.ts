/** One check as the SDK sends it to the PDP's /allowed, or as one item of /allowed/bulk. */
export interface PdpCheck {
  user: { key: string };
  action: string;
  resource: { type: string; key?: string; tenant?: string };
}

/** A user-permissions query as the SDK sends it to the PDP's /user-permissions. */
export interface PdpPermissionsQuery {
  user: { key: string };
  tenants?: string[];
}

/**
 * What fake-permit answers from. `checks` maps `user action type:key tenant` to the PDP's decision;
 * `permissions` maps `user tenant,…` to the PDP's permission map; `api` maps `METHOD /path?query`
 * to Permit API's answer.
 */
export interface Fixture {
  checks: Record<string, boolean>;
  permissions: Record<string, unknown>;
  api: Record<string, { status: number; body: unknown }>;
}

export const emptyFixture = (): Fixture => ({ checks: {}, permissions: {}, api: {} });

/**
 * A check's fixture key. The user's attributes (the demo clock's `current_time`) and the resource's
 * attributes are left out: they are the same on every page load of the seeded demo.
 */
export const checkKey = ({ user, action, resource }: PdpCheck): string =>
  `${user.key} ${action} ${resource.type}:${resource.key ?? '*'} ${resource.tenant ?? 'default'}`;

export const permissionsKey = ({ user, tenants = [] }: PdpPermissionsQuery): string =>
  `${user.key} ${[...tenants].sort().join(',')}`;

export const apiKey = (method: string, url: string): string => `${method} ${url}`;

/**
 * The ways Permit writes one id: the API key's scope gives the hex form, and error messages the
 * dashed UUID form.
 */
export function idForms(id: string): string[] {
  const hex = id.replaceAll('-', '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return [id];
  const dashed = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20)]
    .concat(hex.slice(20))
    .join('-');
  return [hex, dashed];
}

/** Replaces every id in `ids` with its placeholder, anywhere in a string or a JSON value. */
export function normalizeIds<T>(value: T, ids: ReadonlyMap<string, string>): T {
  if (ids.size === 0) return value;
  let text = JSON.stringify(value);
  if (text === undefined) return value;
  for (const [id, placeholder] of ids) text = text.split(id).join(placeholder);
  return JSON.parse(text) as T;
}

const sortedRecord = <V>(record: Record<string, V>): Record<string, V> =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));

/** The fixture with its keys in order, so a re-recording diffs cleanly. */
export const sortedFixture = (f: Fixture): Fixture => ({
  checks: sortedRecord(f.checks),
  permissions: sortedRecord(f.permissions),
  api: sortedRecord(f.api),
});
