import { PermitApiError } from 'permitio';
import { vi } from 'vitest';
import { type Facts, isAllowed, seedFacts } from '#e2e/rebac';
import type { PermitClient } from '#server/permit';

/** An error as the SDK throws it when Permit's API answers `status`. */
export function apiError(status: number): PermitApiError {
  const message = `Request failed with status code ${status}`;
  const axiosError = {
    isAxiosError: true,
    message,
    response: { status, data: { message: 'from Permit' } },
  };
  return new PermitApiError(
    message,
    axiosError as unknown as ConstructorParameters<typeof PermitApiError>[1],
  );
}

const asString = (resource: unknown) =>
  typeof resource === 'string'
    ? resource
    : `${(resource as { type: string }).type}:${(resource as { key?: string }).key ?? ''}`;

/**
 * Stands in for the SDK's `Permit` client at the server's boundary. Checks answer from the ReBAC
 * evaluator over the seed data (e2e/rebac.ts), like the PDP would; writes add to the PDP's facts
 * when `synced` is on (a test turns it off to play a PDP that has not caught up). Every method is a
 * spy, and a test can make any of them fail.
 */
export function fakePermit() {
  const facts: Facts = seedFacts();
  const fake = {
    facts,
    synced: true,
    check: vi.fn(async (user: unknown, action: string, resource: unknown) =>
      isAllowed(facts, String(user), action, asString(resource)),
    ),
    bulkCheck: vi.fn(async (queries: Array<{ user: unknown; action: string; resource: unknown }>) =>
      queries.map((q) => isAllowed(facts, String(q.user), q.action, asString(q.resource))),
    ),
    api: {
      resourceInstances: {
        create: vi.fn(async (instance: { resource: string; key: string }) => instance),
      },
      relationshipTuples: {
        create: vi.fn(async (tuple: { subject: string; relation: string; object: string }) => {
          if (fake.synced) facts.tuples.push({ ...tuple });
          return tuple;
        }),
      },
      roleAssignments: {
        assign: vi.fn(
          async (assignment: { user: string; role: string; resource_instance?: string }) => {
            if (fake.synced) {
              facts.roles.push({
                ...assignment,
                resource_instance: assignment.resource_instance ?? '',
              });
            }
            return assignment;
          },
        ),
      },
    },
  };
  return fake;
}

export type FakePermit = ReturnType<typeof fakePermit>;
export const asClient = (fake: FakePermit) => fake as unknown as PermitClient;
