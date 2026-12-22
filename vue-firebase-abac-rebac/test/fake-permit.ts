import { PermitApiError } from 'permitio';
import { vi } from 'vitest';
import { PermitModel, type CheckInput, type RoleAssignment } from '#e2e/permit-model';
import type { PermitClient } from '#backend/middleware/permissions/permit';
import type { IdTokenVerifier } from '#backend/middleware/authentication';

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

const answer = async (status: number) => {
  if (status >= 400) throw apiError(status);
  return {};
};

/**
 * Stands in for the SDK's `Permit` client: `check` and the API writes the backend makes, as mocks
 * that answer from an in-memory model of Permit (e2e/permit-model.ts) as the setup script leaves
 * it. A test can read `model`, or make a call fail with `mockRejectedValueOnce`.
 */
export function fakePermit() {
  const model = new PermitModel();
  return {
    model,
    check: vi.fn(async (user: unknown, action: string, resource: unknown) =>
      model.allowed({
        user: typeof user === 'string' ? { key: user } : (user as CheckInput['user']),
        action,
        resource: resource as CheckInput['resource'],
      }),
    ),
    api: {
      resourceInstances: {
        create: vi.fn((instance: { resource: string; key: string }) =>
          answer(model.createInstance(instance.resource, instance.key)),
        ),
        delete: vi.fn((instance: string) => answer(model.deleteInstance(instance))),
      },
      roleAssignments: {
        assign: vi.fn((assignment: RoleAssignment) => answer(model.assign(assignment))),
      },
    },
  };
}

export type FakePermit = ReturnType<typeof fakePermit>;
export const asClient = (fake: FakePermit) => fake as unknown as PermitClient;

/**
 * Stands in for Firebase Admin's `verifyIdToken`: the token `test:<uid>` is valid for `<uid>`, and
 * any other token is rejected, as an expired or forged one would be.
 */
export function fakeAuth() {
  return {
    verifyIdToken: vi.fn(async (token: string) => {
      if (!token.startsWith('test:')) throw new Error('Decoding Firebase ID token failed.');
      return { uid: token.slice('test:'.length) };
    }),
  };
}

export const asVerifier = (fake: ReturnType<typeof fakeAuth>) => fake as unknown as IdTokenVerifier;
