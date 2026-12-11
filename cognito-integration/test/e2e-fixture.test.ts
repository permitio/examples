import { describe, expect, it } from 'vitest';
import { PERSONAS, ROLE_PERMISSIONS } from '#e2e/fixture';
import { ACTIONS, ROLES, roleAllows } from '#src/policy';

describe("the visual test's Permit stand-in", () => {
  it('knows the same roles as the policy', () => {
    expect(Object.keys(ROLE_PERMISSIONS).toSorted()).toEqual(ROLES.map((r) => r.key).toSorted());
  });

  it.each(ROLES.map((r) => r.key))('lets %s take the actions the policy gives it', (role) => {
    expect(ROLE_PERMISSIONS[role]).toEqual(ACTIONS.filter((a) => roleAllows(role, a)));
  });

  it('gives the personas only roles the policy has', () => {
    for (const persona of Object.values(PERSONAS))
      for (const role of persona.roles) expect(Object.hasOwn(ROLE_PERMISSIONS, role)).toBe(true);
  });
});
