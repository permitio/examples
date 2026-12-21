import { describe, expect, it } from 'vitest';
import { isAction, roleForEmail, roles } from '#src/policy';

describe('roleForEmail', () => {
  it.each([
    ['ada@permit.io', 'friend'],
    ['grace@fusionauth.io', 'friend'],
    ['  Mixed.Case@PERMIT.IO ', 'friend'],
    ['sam@example.com', 'stranger'],
    // A look-alike domain is not one of the friend domains.
    ['eve@notpermit.io', 'stranger'],
    ['eve@permit.io.example.com', 'stranger'],
    ['permit.io', 'stranger'],
    ['@permit.io', 'stranger'],
    ['', 'stranger'],
  ])('%s is a %s', (email, role) => {
    expect(roleForEmail(email)).toBe(role);
  });
});

describe('isAction', () => {
  it('accepts the card’s two actions only', () => {
    expect(isAction('view-personal-info')).toBe(true);
    expect(isAction('view-gpg-key')).toBe(true);
    expect(isAction('delete')).toBe(false);
    expect(isAction(undefined)).toBe(false);
  });
});

describe('roles', () => {
  it('lets a friend see everything and a stranger only the personal info', () => {
    expect(Object.fromEntries(roles.map((r) => [r.key, r.permissions]))).toEqual({
      friend: ['card:view-personal-info', 'card:view-gpg-key'],
      stranger: ['card:view-personal-info'],
    });
  });
});
