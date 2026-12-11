import { describe, expect, it } from 'vitest';
import { describeError, mayDo, PermitError, syncUserToPermit } from '#src/permit';
import { apiError, fakePermit } from '#test/fake-permit';

const friend = { id: 'u-friend', email: 'ada@permit.io' };
const stranger = { id: 'u-stranger', email: 'sam@example.com' };

describe('syncUserToPermit', () => {
  it('syncs the user keyed by its FusionAuth ID and assigns the role its email gives it', async () => {
    const permit = fakePermit();
    await expect(syncUserToPermit(permit.client, friend)).resolves.toBe('friend');
    expect(permit.users.sync).toHaveBeenCalledWith({ key: 'u-friend', email: 'ada@permit.io' });
    expect(permit.users.assignRole).toHaveBeenCalledWith({
      user: 'u-friend',
      role: 'friend',
      tenant: 'FusionAuth',
    });
  });

  it('gives every other address the stranger role', async () => {
    const permit = fakePermit();
    await expect(syncUserToPermit(permit.client, stranger)).resolves.toBe('stranger');
    expect([...(permit.assignments.get('u-stranger') ?? [])]).toEqual(['stranger']);
  });

  it('assigns nothing again when the user has its role already', async () => {
    const permit = fakePermit({ 'u-friend': ['friend'] });
    await syncUserToPermit(permit.client, friend);
    expect(permit.users.assignRole).not.toHaveBeenCalled();
    expect(permit.users.unassignRole).not.toHaveBeenCalled();
  });

  it('removes the other role when the email no longer gives it', async () => {
    const permit = fakePermit({ 'u-stranger': ['friend'] });
    await syncUserToPermit(permit.client, stranger);
    expect(permit.users.unassignRole).toHaveBeenCalledWith({
      user: 'u-stranger',
      role: 'friend',
      tenant: 'FusionAuth',
    });
    expect([...(permit.assignments.get('u-stranger') ?? [])]).toEqual(['stranger']);
  });

  it('names the user and Permit’s answer when a write fails', async () => {
    const permit = fakePermit();
    permit.users.assignRole.mockRejectedValueOnce(apiError(404, { message: 'tenant not found' }));
    const run = syncUserToPermit(permit.client, friend);
    await expect(run).rejects.toBeInstanceOf(PermitError);
    await expect(syncUserToPermit(permit.client, friend)).resolves.toBe('friend');
  });

  it('reports the HTTP status and body', async () => {
    const permit = fakePermit();
    permit.users.sync.mockRejectedValueOnce(apiError(422, { message: 'bad email' }));
    await expect(syncUserToPermit(permit.client, friend)).rejects.toThrow(
      'Could not sync ada@permit.io to Permit: Request failed (HTTP 422) {"message":"bad email"}',
    );
  });
});

describe('mayDo', () => {
  it('checks the action on the card in the FusionAuth tenant', async () => {
    const permit = fakePermit({ 'u-stranger': ['stranger'] });
    await expect(mayDo(permit.client, 'u-stranger', 'view-personal-info')).resolves.toBe(true);
    await expect(mayDo(permit.client, 'u-stranger', 'view-gpg-key')).resolves.toBe(false);
    expect(permit.check).toHaveBeenCalledWith('u-stranger', 'view-gpg-key', {
      type: 'card',
      tenant: 'FusionAuth',
    });
  });

  it('turns a PDP failure into a PermitError on one line', async () => {
    const permit = fakePermit();
    permit.check.mockRejectedValueOnce(new Error('connect\n  ECONNREFUSED pdp:7000'));
    await expect(mayDo(permit.client, 'u', 'view-gpg-key')).rejects.toThrow(
      "Permit's PDP did not answer: connect ECONNREFUSED pdp:7000",
    );
  });
});

describe('describeError', () => {
  it('describes a value that is not an Error', () => {
    expect(describeError('plain')).toBe('plain');
  });

  it('cuts a long response body', () => {
    expect(describeError(apiError(500, 'x'.repeat(900))).length).toBeLessThan(540);
  });
});
