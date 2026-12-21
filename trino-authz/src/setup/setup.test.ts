import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resources, roleAssignments, roles, users } from '@/setup/policy';
import { describeError, runSetup } from '@/setup/setup';
import { apiError, fakePermitApi, type FakePermit } from '@/test/fake-permit';

let fake: FakePermit;

vi.mock('@/lib/permit', () => ({ permit: () => ({ api: fake.api }) }));

beforeEach(() => {
  fake = fakePermitApi();
});

const quiet = () => undefined;

describe('runSetup', () => {
  it('writes resources before roles, then users and their roles', async () => {
    const lines: string[] = [];

    await runSetup((line) => lines.push(line));

    expect(fake.log).toEqual([
      ...resources.map((r) => `create resource ${r.key}`),
      ...roles.map((r) => `create role ${r.key}`),
      ...users.map((u) => `sync user ${u.key}`),
      ...roleAssignments.map((a) => `assign ${a.role} to ${a.user}`),
    ]);
    expect(lines).toContain('created resource trino_table_postgresql_public_projects');
    expect(fake.assignments()).toEqual(roleAssignments);
  });

  it('updates what exists: the default roles of a new environment, and a second run', async () => {
    fake.seed.role('viewer');
    await runSetup(quiet);
    fake.log.length = 0;

    await runSetup(quiet);

    expect(fake.log).toEqual([
      ...resources.map((r) => `update resource ${r.key}`),
      ...roles.map((r) => `update role ${r.key}`),
      ...users.map((u) => `sync user ${u.key}`),
    ]);
    expect(fake.roles.get('viewer')?.['permissions']).toEqual(
      roles.find((r) => r.key === 'viewer')?.permissions,
    );
    expect(fake.assignments()).toEqual(roleAssignments);
  });

  it("puts the demo users' roles back to the ones in policy.ts", async () => {
    fake.seed.assignment({ user: 'dave', role: 'admin', tenant: 'default' });
    fake.seed.assignment({ user: 'alice', role: 'viewer', tenant: 'default' });

    await runSetup(quiet);

    expect(fake.log).toContain('unassign admin from dave');
    expect(fake.log).not.toContain('assign viewer to alice');
    expect(fake.assignments().filter((a) => a.user === 'dave')).toEqual([]);
  });

  it('stops at the first failed write and names it', async () => {
    fake.failOn('create role editor', apiError(422, { message: 'bad permission' }));

    const error = await runSetup(quiet).catch((e: unknown) => e);

    expect(describeError(error)).toBe(
      'Could not create role editor: Request failed with status code 422 ' +
        '(422: {"message":"bad permission"})',
    );
    expect(fake.log).not.toContain('sync user admin');
  });
});
