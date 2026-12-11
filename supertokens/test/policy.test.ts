import { describe, expect, it } from 'vitest';
import { isAction, resource, roleForEmail, roles } from '#lib/policy';

describe('roleForEmail', () => {
  it.each([
    ['dev@permit.io', 'Friend'],
    ['dev@supertokens.com', 'Friend'],
    ['Dev@Permit.IO', 'Friend'],
    ['  dev@permit.io ', 'Friend'],
    ['dev@example.com', 'Stranger'],
    ['dev@notpermit.io', 'Stranger'],
    ['dev@permit.io.example.com', 'Stranger'],
    ['dev@mail.permit.io', 'Stranger'],
    ['permit.io', 'Stranger'],
    ['@permit.io', 'Stranger'],
    ['', 'Stranger'],
  ])('gives %j the %s role', (email, role) => {
    expect(roleForEmail(email)).toBe(role);
  });
});

describe('isAction', () => {
  it('accepts the card actions only', () => {
    expect(isAction('view-personal-info')).toBe(true);
    expect(isAction('view-gpg-key')).toBe(true);
    expect(isAction('delete')).toBe(false);
    expect(isAction(undefined)).toBe(false);
    expect(isAction(['view-gpg-key'])).toBe(false);
  });
});

describe('the policy', () => {
  it('lets a Friend do both card actions and a Stranger only view-personal-info', () => {
    const permissions = Object.fromEntries(roles.map((role) => [role.key, role.permissions]));
    expect(permissions).toEqual({
      Friend: ['card:view-personal-info', 'card:view-gpg-key'],
      Stranger: ['card:view-personal-info'],
    });
  });

  it('gives every permission an action the card resource has', () => {
    const actions = Object.keys(resource.actions).map((action) => `card:${action}`);
    for (const role of roles)
      expect(actions).toEqual(expect.arrayContaining(role.permissions ?? []));
  });
});
