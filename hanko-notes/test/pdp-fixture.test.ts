import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OWNED_NOTES_RULES, ROLES } from '#scripts/policy';

/** The end-to-end test's PDP mock answers from this fixture (e2e/pdp-mock/server.ts). */
interface Fixture {
  personas: Record<string, { role: string; decisions: Record<string, string> }>;
}

const fixturePath = resolve(import.meta.dirname, '..', 'e2e', 'pdp-mock', 'fixture.json');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture;
const ACTIONS = ['get', 'post', 'put', 'delete'];

/** What the policy grants `role` per action: always, on its own notes only, or never. */
function policyDecisions(role: string): Record<string, string> {
  const permissions = ROLES.find(({ key }) => key === role)?.permissions ?? [];
  const owned = OWNED_NOTES_RULES.filter(({ user_set }) => user_set === `__autogen_${role}`).map(
    ({ permission }) => permission,
  );
  return Object.fromEntries(
    ACTIONS.map((action) => {
      const permission = `notes:${action}`;
      if (permissions.includes(permission)) return [action, 'allow'];
      return [action, owned.includes(permission) ? 'owner' : 'deny'];
    }),
  );
}

describe('the PDP mock fixture', () => {
  it('has a persona for every role of the policy', () => {
    const roles = Object.values(fixture.personas).map(({ role }) => role);
    expect(roles.toSorted()).toEqual(ROLES.map(({ key }) => key).toSorted());
  });

  it.each(Object.entries(fixture.personas))(
    'gives %s the decisions scripts/policy.ts gives their role',
    (_email, { role, decisions }) => {
      expect(decisions).toEqual(policyDecisions(role));
    },
  );
});
