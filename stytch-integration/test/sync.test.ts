import { describe, expect, it } from 'vitest';
import { ACME, GLOBEX, MEMBERS } from '#mock/seed';
import { PermitCallError } from '#src/permit';
import {
  deleteMember,
  deleteOrganization,
  splitName,
  syncMember,
  syncOrganization,
} from '#src/sync';
import { fakePermit } from '#test/fake-permit';
import { toStytchMember } from '#test/helpers';

const acme = { organization_id: ACME, organization_name: 'Acme Inc' };
const [alice, bob] = MEMBERS.map(toStytchMember) as [
  ReturnType<typeof toStytchMember>,
  ReturnType<typeof toStytchMember>,
];

describe('splitName', () => {
  it.each([
    ['Alice Adams', { first_name: 'Alice', last_name: 'Adams' }],
    ['  Mary Ann  van Dyke ', { first_name: 'Mary', last_name: 'Ann van Dyke' }],
    ['Cher', { first_name: 'Cher' }],
    ['', {}],
    ['   ', {}],
  ])('splits %j', (name, expected) => {
    expect(splitName(name)).toEqual(expected);
  });
});

describe('syncOrganization', () => {
  it('creates the tenant, keyed by organization ID, then leaves it alone', async () => {
    const { permit, state } = fakePermit();
    expect(await syncOrganization(permit, acme)).toBe('created');
    expect(state.tenants.get(ACME)).toEqual({ key: ACME, name: 'Acme Inc' });
    expect(await syncOrganization(permit, acme)).toBe('unchanged');
    expect(permit.api.tenants.update).not.toHaveBeenCalled();
  });

  it('renames the tenant when the organization is renamed', async () => {
    const { permit, state } = fakePermit();
    await syncOrganization(permit, acme);
    expect(await syncOrganization(permit, { ...acme, organization_name: 'Acme Corp' })).toBe(
      'updated',
    );
    expect(state.tenants.get(ACME)?.name).toBe('Acme Corp');
  });

  it('names an unnamed organization after its ID', async () => {
    const { permit, state } = fakePermit();
    await syncOrganization(permit, { organization_id: GLOBEX, organization_name: '' });
    expect(state.tenants.get(GLOBEX)?.name).toBe(GLOBEX);
  });

  it('reports a Permit failure other than 404 with what it was doing', async () => {
    const { permit } = fakePermit();
    permit.api.tenants.get.mockRejectedValueOnce(
      Object.assign(new Error('boom'), { response: { status: 500 } }),
    );
    await expect(syncOrganization(permit, acme)).rejects.toThrow(
      new PermitCallError(`read tenant ${ACME}: boom (HTTP 500)`),
    );
  });
});

describe('syncMember', () => {
  it("creates the user and assigns its Stytch roles in its organization's tenant", async () => {
    const { permit, state } = fakePermit();
    const result = await syncMember(permit, alice, acme);
    expect(result).toEqual({
      created: true,
      roles: ['stytch_member', 'stytch_admin'],
      assigned: ['stytch_member', 'stytch_admin'],
      unassigned: [],
      skipped: [],
    });
    expect(state.users.get(alice.member_id)).toEqual({
      key: alice.member_id,
      email: 'alice@acme.example',
      first_name: 'Alice',
      last_name: 'Adams',
    });
    expect(state.rolesOf(alice.member_id, ACME).sort()).toEqual(['stytch_admin', 'stytch_member']);
    expect(state.rolesOf(alice.member_id, 'default')).toEqual([]);
  });

  it('takes away a role the member lost in Stytch, and changes nothing on a repeat', async () => {
    const { permit, state } = fakePermit();
    await syncMember(permit, alice, acme);
    const demoted = { ...alice, roles: [{ role_id: 'stytch_member' }] };
    expect(await syncMember(permit, demoted, acme)).toMatchObject({
      created: false,
      assigned: [],
      unassigned: ['stytch_admin'],
    });
    expect(state.rolesOf(alice.member_id, ACME)).toEqual(['stytch_member']);
    expect(await syncMember(permit, demoted, acme)).toMatchObject({ assigned: [], unassigned: [] });
  });

  it('skips Stytch roles that Permit has no role for', async () => {
    const { permit, state } = fakePermit();
    const member = { ...bob, roles: [{ role_id: 'stytch_member' }, { role_id: 'billing' }] };
    expect(await syncMember(permit, member, acme)).toMatchObject({
      roles: ['stytch_member'],
      skipped: ['billing'],
    });
    expect(state.rolesOf(bob.member_id, ACME)).toEqual(['stytch_member']);
  });

  it('assigns a role listed twice once', async () => {
    const { permit } = fakePermit();
    const member = { ...bob, roles: [{ role_id: 'stytch_member' }, { role_id: 'stytch_member' }] };
    await syncMember(permit, member, acme);
    expect(permit.api.users.assignRole).toHaveBeenCalledTimes(1);
  });

  it('wraps a failed role assignment in a PermitCallError', async () => {
    const { permit } = fakePermit();
    permit.api.users.assignRole.mockRejectedValueOnce(new Error('no'));
    await expect(syncMember(permit, bob, acme)).rejects.toBeInstanceOf(PermitCallError);
  });
});

describe('deleteMember and deleteOrganization', () => {
  it('delete what is there and report what is already gone', async () => {
    const { permit, state } = fakePermit();
    await syncMember(permit, alice, acme);
    expect(await deleteMember(permit, alice.member_id)).toBe('deleted');
    expect(state.users.has(alice.member_id)).toBe(false);
    expect(await deleteMember(permit, alice.member_id)).toBe('absent');
    expect(await deleteOrganization(permit, ACME)).toBe('deleted');
    expect(await deleteOrganization(permit, ACME)).toBe('absent');
  });

  it('let other failures through', async () => {
    const { permit } = fakePermit();
    permit.api.users.delete.mockRejectedValueOnce(
      Object.assign(new Error('down'), { response: { status: 503 } }),
    );
    await expect(deleteMember(permit, 'member-x')).rejects.toThrow(/delete user member-x: down/);
  });
});
