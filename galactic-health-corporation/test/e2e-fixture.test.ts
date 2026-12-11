import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAREGIVERS, GROUPS, PILOT_GROUPS } from '#scripts/seed';
import { groupKey } from '@/lib/groups';
import { PERSONAS } from '@/lib/personas';
import { instanceOf } from '@/lib/resources';

interface Assignment {
  user: string;
  role: string;
  resource_instance?: string;
}

/** The parts of the browser test's fixture (`e2e/permit-fixture.json`) that `setup` also writes. */
const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'e2e', 'permit-fixture.json'), 'utf8'),
) as {
  users: {
    key: string;
    email: string;
    first_name: string;
    last_name: string;
    attributes: object;
  }[];
  roleAssignments: Assignment[];
  resourceInstances: { resource: string; key: string; attributes: { name?: string } }[];
};

function groupInstanceKey(admin: string, name: string): string {
  const key = groupKey(admin, name);
  if (key === undefined) throw new Error(`Invalid group name "${name}"`);
  return key;
}

function sorted(assignments: Assignment[]): string[] {
  return assignments
    .map(({ user, role, resource_instance }) => `${user} ${role} ${resource_instance ?? ''}`)
    .toSorted();
}

describe('the browser test fixture', () => {
  it('holds the demo members setup creates', () => {
    expect(fixture.users).toEqual(
      PERSONAS.map((persona) => ({
        key: persona.id,
        email: persona.email,
        first_name: persona.firstName,
        last_name: persona.lastName,
        attributes: expect.objectContaining({
          phoneNumber: persona.phoneNumber,
          dateOfBirth: persona.dateOfBirth,
        }),
      })),
    );
  });

  it("holds the groups, pilot groups and caregiver grant of setup's seed", () => {
    const expected: Assignment[] = [
      ...PERSONAS.map((persona) => ({
        user: persona.id,
        role: 'owner',
        resource_instance: instanceOf('member', persona.id),
      })),
      ...GROUPS.flatMap(({ admin, name, members }) => {
        const instance = `member_group:${groupInstanceKey(admin, name)}`;
        return [
          { user: admin, role: 'admin', resource_instance: instance },
          ...members.map((member) => ({
            user: member,
            role: 'org_member',
            resource_instance: instance,
          })),
        ];
      }),
      ...PILOT_GROUPS.map(({ user, role }) => ({ user, role })),
      ...CAREGIVERS.map(({ owner, caregiver, resource }) => ({
        user: caregiver,
        role: 'caregiver',
        resource_instance: instanceOf(resource, owner),
      })),
    ];
    expect(sorted(fixture.roleAssignments)).toEqual(sorted(expected));
    expect(fixture.resourceInstances.map(({ key, attributes }) => [key, attributes.name])).toEqual(
      GROUPS.map(({ admin, name }) => [groupInstanceKey(admin, name), name]),
    );
  });
});
