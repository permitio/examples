/**
 * A stand-in for the Permit SDK at its boundary: every call the app or setup makes is a vi.fn that
 * resolves by default. Tests make one reject to take an error path.
 */
import type { Permit } from 'permitio';
import { vi } from 'vitest';

export function fakePermit() {
  const fake = {
    check: vi.fn<Permit['check']>(async () => true),
    api: {
      resources: { create: vi.fn(async () => ({})), update: vi.fn(async () => ({})) },
      roles: { create: vi.fn(async () => ({})), update: vi.fn(async () => ({})) },
      tenants: { create: vi.fn(async () => ({})), update: vi.fn(async () => ({})) },
      users: {
        sync: vi.fn(async () => ({})),
        getAssignedRoles: vi.fn(async (): Promise<Array<{ role: string }>> => []),
        assignRole: vi.fn(async () => ({})),
      },
    },
  };
  return { fake, permit: fake as unknown as Permit };
}

/** An error shaped like the SDK's failed API calls: an HTTP status and Permit's message. */
export function apiError(status: number, message: string): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: { message } },
  });
}
