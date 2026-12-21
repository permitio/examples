import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeError } from '#lib/errors';
import { runSetup } from '#lib/setup';
import { fake, resetFake } from '#test/fake-permit';
import { apiError } from '#test/permit-errors';

vi.mock('permitio', async (importOriginal) =>
  (await import('#test/fake-permit')).withFakePermit(await importOriginal()),
);

let log: string[] = [];
const run = () => runSetup((line) => log.push(line));

beforeEach(() => {
  resetFake();
  log = [];
});

describe('runSetup in an empty environment', () => {
  it('creates the tenant, the card resource and both roles', async () => {
    await run();

    expect(fake.api.tenants.create).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'SuperTokens', name: 'SuperTokens' }),
    );
    expect(fake.api.resources.create).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'card',
        actions: {
          'view-personal-info': { name: 'View personal info' },
          'view-gpg-key': { name: 'View GPG key' },
        },
      }),
    );
    expect(fake.api.roles.create.mock.calls.map(([role]) => [role.key, role.permissions])).toEqual([
      ['Friend', ['card:view-personal-info', 'card:view-gpg-key']],
      ['Stranger', ['card:view-personal-info']],
    ]);
    expect(log).toEqual([
      'created tenant SuperTokens',
      'created resource card',
      'created role Friend',
      'created role Stranger',
    ]);
  });

  it('creates the resource before the roles that refer to its actions', async () => {
    await run();

    const resourceOrder = fake.api.resources.create.mock.invocationCallOrder[0] ?? Infinity;
    const roleOrder = Math.min(...fake.api.roles.create.mock.invocationCallOrder);
    expect(resourceOrder).toBeLessThan(roleOrder);
  });

  it('writes nothing to users: users come from sign-up', async () => {
    await run();

    expect(fake.api.users.sync).not.toHaveBeenCalled();
    expect(fake.api.users.assignRole).not.toHaveBeenCalled();
  });
});

describe('runSetup on a second run', () => {
  beforeEach(() => {
    fake.api.tenants.create.mockRejectedValue(apiError(409));
    fake.api.resources.create.mockRejectedValue(apiError(409));
    fake.api.roles.create.mockRejectedValue(apiError(409));
  });

  it('updates what exists to match the policy, without the keys', async () => {
    await run();

    expect(fake.api.tenants.update).toHaveBeenCalledWith('SuperTokens', {
      name: 'SuperTokens',
      description: 'The users who signed up through the SuperTokens example',
    });
    expect(fake.api.resources.update).toHaveBeenCalledWith(
      'card',
      expect.not.objectContaining({ key: expect.anything() }),
    );
    expect(fake.api.roles.update).toHaveBeenCalledWith(
      'Stranger',
      expect.objectContaining({ permissions: ['card:view-personal-info'] }),
    );
    expect(log).toEqual([
      'updated tenant SuperTokens',
      'updated resource card',
      'updated role Friend',
      'updated role Stranger',
    ]);
  });

  it('names the object when an update fails', async () => {
    fake.api.roles.update.mockRejectedValue(apiError(422, { message: 'bad permission' }));

    const error = await run().catch((caught: unknown) => caught);

    expect(describeError(error)).toBe(
      'Could not update role Friend\n' +
        '  caused by: Request failed with status code 422 (HTTP 422) {"message":"bad permission"}',
    );
  });
});

describe('runSetup when Permit refuses', () => {
  it('stops at the first create that fails for another reason than a conflict', async () => {
    fake.api.tenants.create.mockRejectedValue(apiError(401, { message: 'bad key' }));

    const error = await run().catch((caught: unknown) => caught);

    expect(describeError(error)).toMatch(/Could not create tenant SuperTokens[\s\S]*HTTP 401/);
    expect(fake.api.tenants.update).not.toHaveBeenCalled();
    expect(fake.api.resources.create).not.toHaveBeenCalled();
  });
});
