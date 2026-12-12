import type { IResource } from 'permitio';
import { describe, expect, it, vi } from 'vitest';

import { type Enforcer, flatCheck, graphCheck, singleCheck, USER } from '#src/checks';
import type { Visit } from '#src/data';
import { fakeEnforcer } from '#test/fakes';

type ICheckQuery = Parameters<Enforcer['bulkCheck']>[0][number];

const visits: Visit[] = [
  { appointment_id: '1', practitioner_id: 'p1', diagnosis: ['d1', 'd2'], concealed: false },
  { appointment_id: '2', practitioner_id: 'p2', diagnosis: ['d1'], concealed: true },
];

const resourceOf = (query: ICheckQuery) => query.resource as IResource;

describe('flatCheck', () => {
  it('asks about the visit, each diagnosis and the practitioner in one bulk check', async () => {
    const bulkCheck = vi.fn(async (queries: ICheckQuery[]) => queries.map(() => true));
    await flatCheck(fakeEnforcer({ bulkCheck }), visits);
    expect(bulkCheck).toHaveBeenCalledTimes(2);
    const first = bulkCheck.mock.calls[0]?.[0] ?? [];
    expect(first.map((q) => q.user)).toEqual([USER, USER, USER, USER]);
    expect(first.map((q) => q.action)).toEqual(['read', 'read', 'read', 'read']);
    expect(first.map(resourceOf)).toEqual([
      { type: 'visit', tenant: 'default', attributes: visits[0] },
      { type: 'diagnosis', key: 'd1', tenant: 'default' },
      { type: 'diagnosis', key: 'd2', tenant: 'default' },
      { type: 'practitioner', key: 'p1', tenant: 'default' },
    ]);
  });

  it('allows a visit only when every answer allows', async () => {
    const answers = [
      [true, true, true, true],
      [false, true, true],
    ];
    const bulkCheck = vi.fn(async (queries: ICheckQuery[]) => {
      const visit = resourceOf(queries[0] as ICheckQuery).attributes?.['appointment_id'];
      return answers[Number(visit) - 1] ?? [];
    });
    const result = await flatCheck(fakeEnforcer({ bulkCheck }), visits);
    expect(result.decisions.map((d) => d.allowed)).toEqual([true, false]);
    expect(result.decisions[1]?.questions).toEqual([
      { label: 'visit 2', allowed: false },
      { label: 'diagnosis d1', allowed: true },
      { label: 'practitioner p2', allowed: true },
    ]);
    expect(result.pdpRequests).toBe(2);
  });

  it('denies when a single answer denies', async () => {
    const bulkCheck = async () => [true, true, false, true];
    const result = await flatCheck(fakeEnforcer({ bulkCheck }), [visits[0] as Visit]);
    expect(result.decisions[0]?.allowed).toBe(false);
  });

  it('fails when the PDP answers fewer checks than it was asked', async () => {
    const bulkCheck = async () => [true];
    await expect(flatCheck(fakeEnforcer({ bulkCheck }), visits)).rejects.toThrow(
      'The PDP answered 1 of the 4 checks for visit 1',
    );
  });
});

describe('graphCheck', () => {
  it('asks once for every visit and allows those with all three derived roles', async () => {
    const getUserPermissions = vi.fn(async () => ({
      'visit:1': {
        permissions: ['visit:read'],
        roles: ['diagnosis_visit_user', 'practitioner_visit_user', 'visit_user'],
      },
      'visit:2': { permissions: ['visit:read'], roles: ['visit_user', 'diagnosis_visit_user'] },
    }));
    const result = await graphCheck(fakeEnforcer({ getUserPermissions }), visits);
    expect(getUserPermissions).toHaveBeenCalledWith(USER, ['default'], ['visit:1', 'visit:2']);
    expect(result.decisions.map((d) => d.allowed)).toEqual([true, false]);
    expect(result.decisions[1]?.questions).toEqual([
      { label: 'visit_user', allowed: true },
      { label: 'diagnosis_visit_user', allowed: true },
      { label: 'practitioner_visit_user', allowed: false },
    ]);
    expect(result.pdpRequests).toBe(1);
  });

  it('ignores roles other than the three, and denies a visit the PDP left out', async () => {
    const getUserPermissions = async () => ({
      'visit:1': { permissions: ['visit:read'], roles: ['visit_user', 'user', 'admin'] },
    });
    const result = await graphCheck(fakeEnforcer({ getUserPermissions }), visits);
    expect(result.decisions.map((d) => d.allowed)).toEqual([false, false]);
  });
});

describe('singleCheck', () => {
  it('checks each visit once, with its attributes and an empty appointment_id', async () => {
    const check = vi.fn(async () => true);
    const result = await singleCheck(fakeEnforcer({ check }), visits);
    expect(check).toHaveBeenCalledWith(USER, 'read', {
      type: 'visit',
      tenant: 'default',
      attributes: {
        concealed: false,
        diagnosis: ['d1', 'd2'],
        practitioner_id: 'p1',
        appointment_id: '',
      },
    });
    expect(result.decisions.map((d) => d.allowed)).toEqual([true, true]);
    expect(result.pdpRequests).toBe(2);
  });

  it('returns what the PDP answers for each visit', async () => {
    const check = async (_user: unknown, _action: unknown, resource: unknown) =>
      (resource as IResource).attributes?.['concealed'] === false;
    const result = await singleCheck(fakeEnforcer({ check }), visits);
    expect(result.decisions).toEqual([
      { allowed: true, questions: [{ label: 'visit 1', allowed: true }] },
      { allowed: false, questions: [{ label: 'visit 2', allowed: false }] },
    ]);
  });
});
