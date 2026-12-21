import { describe, expect, it } from 'vitest';
import { ACME, GLOBEX, MEMBERS } from '#mock/seed';
import { EventError, handleEvent, parseEvent, SignatureError, verifySignature } from '#src/webhook';
import { fakePermit } from '#test/fake-permit';
import { event, fakeStytch, signed, WEBHOOK_SECRET } from '#test/helpers';

const alice = MEMBERS[0]!;

describe('verifySignature', () => {
  it('returns the body of a delivery signed with the secret', () => {
    const body = event('organization', 'CREATE', ACME);
    const { raw, headers } = signed(body);
    expect(verifySignature(WEBHOOK_SECRET, raw, headers)).toEqual(body);
  });

  it('refuses another secret, a changed body, missing headers and an old delivery', () => {
    const { raw, headers } = signed(event('organization', 'CREATE', ACME));
    const other = `whsec_${Buffer.from('another-secret').toString('base64')}`;
    expect(() => verifySignature(other, raw, headers)).toThrow(SignatureError);
    expect(() => verifySignature(WEBHOOK_SECRET, raw.replace(ACME, GLOBEX), headers)).toThrow(
      SignatureError,
    );
    expect(() => verifySignature(WEBHOOK_SECRET, raw, {})).toThrow(SignatureError);
    const old = signed(event('organization', 'CREATE', ACME), {
      at: new Date(Date.now() - 10 * 60_000),
    });
    expect(() => verifySignature(WEBHOOK_SECRET, old.raw, old.headers)).toThrow(/too old/);
  });
});

describe('parseEvent', () => {
  it('reads the type, the subject and the organization of a member event', () => {
    const body = event('member', 'UPDATE', alice.member_id, {
      source: 'SCIM',
      member: { organization_id: ACME },
    });
    expect(parseEvent(body)).toEqual({
      eventId: body.event_id,
      type: 'scim.member.update',
      objectType: 'member',
      action: 'update',
      id: alice.member_id,
      organizationId: ACME,
    });
  });

  it("takes a deleted member's organization from details", () => {
    const body = event('member', 'DELETE', alice.member_id, { details: { organization_id: ACME } });
    expect(parseEvent(body).organizationId).toBe(ACME);
  });

  it.each([
    ['an array', []],
    ['null', null],
    ['no source', { ...event('member', 'CREATE', 'm'), source: undefined }],
    ['an empty id', event('member', 'CREATE', '')],
    ['a numeric action', { ...event('member', 'CREATE', 'm'), action: 1 }],
  ])('refuses %s', (_what, body) => {
    expect(() => parseEvent(body)).toThrow(EventError);
  });
});

describe('handleEvent', () => {
  const setup = () => {
    const { permit, state } = fakePermit();
    const stytch = fakeStytch();
    return { deps: { permit, stytch: stytch.client }, state, stytch };
  };
  const parsed = (...args: Parameters<typeof event>) => parseEvent(event(...args));

  it('reads a created member from Stytch and syncs it', async () => {
    const { deps, state } = setup();
    const outcome = await handleEvent(
      deps,
      parsed('member', 'CREATE', alice.member_id, { details: { organization_id: ACME } }),
    );
    expect(outcome).toBe(
      'created user alice@acme.example with stytch_member, stytch_admin in Acme Inc',
    );
    expect(state.rolesOf(alice.member_id, ACME)).toContain('stytch_admin');
  });

  it("uses Stytch's current roles, not the event's", async () => {
    const { deps, state, stytch } = setup();
    stytch.members.get(alice.member_id)!.roles = ['stytch_member'];
    await handleEvent(
      deps,
      parsed('member', 'UPDATE', alice.member_id, {
        member: { organization_id: ACME, roles: [{ role_id: 'stytch_admin' }] },
      }),
    );
    expect(state.rolesOf(alice.member_id, ACME)).toEqual(['stytch_member']);
  });

  it('skips a member Stytch no longer has, and refuses one with no organization', async () => {
    const { deps, state } = setup();
    expect(
      await handleEvent(
        deps,
        parsed('member', 'UPDATE', 'member-gone', { details: { organization_id: ACME } }),
      ),
    ).toBe('skipped: member-gone is no longer in Stytch');
    expect(state.users.size).toBe(0);
    await expect(handleEvent(deps, parsed('member', 'CREATE', alice.member_id))).rejects.toThrow(
      EventError,
    );
  });

  it('deletes a deleted member', async () => {
    const { deps, state } = setup();
    state.syncUser({ key: alice.member_id });
    expect(await handleEvent(deps, parsed('member', 'DELETE', alice.member_id))).toBe(
      `deleted user ${alice.member_id}`,
    );
    expect(await handleEvent(deps, parsed('member', 'DELETE', alice.member_id))).toBe(
      `user ${alice.member_id} was already gone`,
    );
  });

  it('creates, renames and deletes tenants for organizations', async () => {
    const { deps, state, stytch } = setup();
    expect(await handleEvent(deps, parsed('organization', 'CREATE', GLOBEX))).toBe(
      'created tenant Globex',
    );
    stytch.organizations.get(GLOBEX)!.organization_name = 'Globex Corporation';
    expect(await handleEvent(deps, parsed('organization', 'UPDATE', GLOBEX))).toBe(
      'updated tenant Globex Corporation',
    );
    expect(await handleEvent(deps, parsed('organization', 'DELETE', GLOBEX))).toBe(
      `deleted tenant ${GLOBEX}`,
    );
    expect(state.tenants.size).toBe(0);
  });

  it('ignores events for other objects and actions', async () => {
    const { deps, state } = setup();
    for (const e of [
      parseEvent({ ...event('member', 'CREATE', 'x'), object_type: 'saml_connection' }),
      parseEvent({ ...event('member', 'CREATE', alice.member_id), action: 'IMPERSONATE' }),
    ])
      expect(await handleEvent(deps, e)).toBe('ignored: the sync does not handle this event');
    expect(state.users.size).toBe(0);
  });
});
