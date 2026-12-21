import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { roles } from '#lib/policy';

test("the end-to-end test's Permit stand-in decides as the policy setup writes", () => {
  const fixture: unknown = JSON.parse(
    readFileSync(new URL('../e2e/permit-decisions.json', import.meta.url), 'utf8'),
  );
  const policy = Object.fromEntries(roles.map((role) => [role.key, role.permissions]));
  expect(fixture).toEqual(policy);
});
