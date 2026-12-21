/**
 * The Permit policy this example runs on, as data: the roles, resources, resource sets, grants and
 * test users that the tutorial "Filter AI prompts with OpenAI classification and Permit.io" builds
 * in the Permit dashboard. `src/setup.ts` writes it to a Permit environment.
 */
import type { ResourceCreate, RoleCreate } from 'permitio';

/** The tenant every check runs in: the SDK fills it in when a resource has none. */
export const TENANT = 'default';

export const ACTION = 'read' as const;

/** The values the classifier may give a hotel rate's `rateType`. */
export const RATE_TYPES = ['IATA', 'premium', 'public'] as const;
export type RateType = (typeof RATE_TYPES)[number];

export const RESOURCE_TYPES = ['HotelType', 'FinancialData', 'FinancialAdvice'] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

export const RESOURCES = [
  {
    key: 'HotelType',
    name: 'Hotel rate',
    actions: { read: {} },
    attributes: {
      rateType: {
        type: 'string',
        description: 'Which rate the prompt asks for: IATA, premium or public',
      },
    },
  },
  { key: 'FinancialData', name: 'Financial data', actions: { read: {} } },
  { key: 'FinancialAdvice', name: 'Financial advice', actions: { read: {} } },
] as const satisfies readonly (ResourceCreate & { key: ResourceType })[];

/** One ABAC resource set per rate type: a `HotelType` whose `rateType` equals it. */
export const RESOURCE_SETS = [
  { key: 'iata_rates', name: 'IATA rates', rateType: 'IATA' },
  { key: 'premium_rates', name: 'Premium rates', rateType: 'premium' },
  { key: 'public_rates', name: 'Public rates', rateType: 'public' },
] as const satisfies readonly { key: string; name: string; rateType: RateType }[];
export type ResourceSetKey = (typeof RESOURCE_SETS)[number]['key'];

export const ROLES = [
  { key: 'iata_agent', name: 'IATA agent', description: 'Sees IATA hotel rates' },
  { key: 'premium_user', name: 'Premium user', description: 'Sees premium hotel rates' },
  { key: 'ai_advisor', name: 'AI advisor', description: 'Receives AI-generated financial advice' },
  { key: 'viewer', name: 'Viewer', description: 'Sees public data' },
] as const satisfies readonly RoleCreate[];
export type RoleKey = (typeof ROLES)[number]['key'];

/** What a role may read: a whole resource type, or a resource set of `HotelType`. */
export type Target = Exclude<ResourceType, 'HotelType'> | ResourceSetKey;

/** The tutorial's grid: `read` is checked for these role and target pairs, and no others. */
export const GRANTS: Record<RoleKey, readonly Target[]> = {
  viewer: ['public_rates', 'FinancialData'],
  premium_user: ['premium_rates', 'public_rates'],
  iata_agent: ['iata_rates', 'public_rates'],
  ai_advisor: ['FinancialAdvice'],
};

/** The test users the scenarios check, with the one role each holds in the default tenant. */
export const DEMO_USERS = [
  { key: 'iata_agent_1', role: 'iata_agent' },
  { key: 'premium_user_001', role: 'premium_user' },
  { key: 'regular_user_1', role: 'viewer' },
  { key: 'regular_user_2', role: 'viewer' },
] as const satisfies readonly { key: string; role: RoleKey }[];

/** The resource sets are targets of their own; the other resource types are targeted whole. */
export function isResourceSet(target: Target): target is ResourceSetKey {
  return RESOURCE_SETS.some((set) => set.key === target);
}

/** The target a request falls in: its resource type, or for a hotel rate its rate's set. */
export function targetOf(resourceType: ResourceType, rateType?: RateType): Target | undefined {
  if (resourceType !== 'HotelType') return resourceType;
  return RESOURCE_SETS.find((set) => set.rateType === rateType)?.key;
}

/** Whether a user with `role` may read `target`, as GRANTS says. */
export function granted(role: RoleKey, target: Target): boolean {
  return GRANTS[role].includes(target);
}
