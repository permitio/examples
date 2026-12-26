import { describe, expect, it } from 'vitest';
import { findPersona, mayOpenTenant, PERSONAS, ROLE_PERMISSIONS } from '@/lib/personas';

describe('personas', () => {
  it('has a demo user for each case that the pages show', () => {
    expect(new Set(PERSONAS.map(({ key }) => key)).size).toBe(PERSONAS.length);
    expect(PERSONAS.filter(({ isInvited }) => isInvited)).toHaveLength(1);
    expect(PERSONAS.filter(({ hasExpiredJwt }) => hasExpiredJwt)).toHaveLength(1);
  });

  it('gives each role fewer permissions than the one above it', () => {
    expect(ROLE_PERMISSIONS.admin.length).toBeGreaterThan(ROLE_PERMISSIONS.editor.length);
    expect(ROLE_PERMISSIONS.editor.length).toBeGreaterThan(ROLE_PERMISSIONS.viewer.length);
  });

  it('finds a demo user by key, and nobody else', () => {
    expect(findPersona('carol@example.com')?.roles).toEqual({ default: 'viewer' });
    expect(findPersona('mallory@example.com')).toBeUndefined();
  });
});

describe('mayOpenTenant', () => {
  it('lets a demo user open only the tenants they have a role in', () => {
    expect(mayOpenTenant('bob@example.com', 'east')).toBe(true);
    expect(mayOpenTenant('carol@example.com', 'default')).toBe(true);
    expect(mayOpenTenant('carol@example.com', 'east')).toBe(false);
    expect(mayOpenTenant('alice@example.com', 'toString')).toBe(false);
  });

  it('lets a user of the OIDC provider open only the default tenant', () => {
    expect(mayOpenTenant('auth0|123', 'default')).toBe(true);
    expect(mayOpenTenant('auth0|123', 'east')).toBe(false);
  });
});
