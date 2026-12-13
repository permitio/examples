// Asks a real PDP the questions in DECISION_CASES, plus a ReBAC one, and fails on any answer that
// differs from the policy engine the tests use. Run it after setup, with the PDP up:
//   pnpm check:pdp   (reads PERMIT_API_KEY, PERMIT_API_URL and PERMIT_PDP_URL from .env)
import { TENANT } from '#shared/demo';
import { createPermit } from '#backend/middleware/permissions/permit';
import {
  assignRole,
  type CheckQuery,
  DECISION_CASES,
  demoState,
  isAllowed,
} from '#e2e/policy-engine';

const permit = createPermit(process.env);
const engine = demoState();

// ReBAC: an order instance whose Order#vendor is vendor1, as the backend creates for each order.
const orderKey = 'pdpcheck';
await permit.api.resourceInstances
  .create({ key: orderKey, resource: 'Order', tenant: TENANT })
  .catch((error: unknown) => {
    // A 409 means an earlier run created it.
    if ((error as { response?: { status?: number } }).response?.status !== 409) throw error;
  });
await permit.api.roleAssignments.assign({
  user: 'vendor1',
  role: 'vendor',
  resource_instance: `Order:${orderKey}`,
  tenant: TENANT,
});
assignRole(engine, 'vendor1', 'vendor', `Order:${orderKey}`);

const rebac = (user: string): CheckQuery => ({
  user: { key: user },
  action: 'fulfill',
  resource: { type: 'Order', key: orderKey, tenant: TENANT },
});
const cases = [
  ...DECISION_CASES.map(({ query, why }) => ({ query, why })),
  ...['vendor1', 'vendor2', 'admin1', 'customer1'].map((user) => ({
    query: rebac(user),
    why: 'ReBAC',
  })),
];

// The PDP picks up policy changes a few seconds after setup writes them.
const deadline = Date.now() + 60_000;
let mismatches: string[] = [];
do {
  mismatches = [];
  for (const { query, why } of cases) {
    const expected = isAllowed(engine, query);
    const actual = await permit.check(query.user, query.action, {
      tenant: TENANT,
      ...query.resource,
    });
    if (actual !== expected) {
      mismatches.push(`${why}: ${JSON.stringify(query)} expected ${expected}, PDP said ${actual}`);
    }
  }
  if (mismatches.length === 0) break;
  await new Promise((resolve) => setTimeout(resolve, 3000));
} while (Date.now() < deadline);

if (mismatches.length > 0) {
  console.error(mismatches.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`The PDP agrees with the policy engine on all ${cases.length} checks.`);
}
