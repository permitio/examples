import { describe, expect, it } from 'vitest';
import { findPersona, PERSONAS, personaFrom, ROLE_PERMISSIONS, ROLES } from '@/lib/personas';

describe('personas', () => {
  it('has one demo user per role, each with a unique key', () => {
    expect(PERSONAS.map(({ role }) => role)).toEqual([...ROLES]);
    expect(new Set(PERSONAS.map(({ key }) => key)).size).toBe(PERSONAS.length);
  });

  it('gives each role fewer permissions than the one above it', () => {
    expect(ROLE_PERMISSIONS.admin.length).toBeGreaterThan(ROLE_PERMISSIONS.editor.length);
    expect(ROLE_PERMISSIONS.editor.length).toBeGreaterThan(ROLE_PERMISSIONS.viewer.length);
  });

  it('finds a demo user by key, and nobody else', () => {
    expect(findPersona('carol@example.com')?.role).toBe('viewer');
    expect(findPersona('mallory@example.com')).toBeUndefined();
  });
});

describe('personaFrom', () => {
  it('takes the named demo user, or falls back to the first', () => {
    expect(personaFrom('bob@example.com').key).toBe('bob@example.com');
    expect(personaFrom('mallory@example.com').key).toBe('alice@example.com');
    expect(personaFrom(undefined).key).toBe('alice@example.com');
    expect(personaFrom(['bob@example.com', 'carol@example.com']).key).toBe('alice@example.com');
  });
});
