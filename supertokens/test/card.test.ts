import { describe, expect, it, vi } from 'vitest';
import { DENIED_NOTICE, openCard } from '#lib/card';
import type { Answer } from '#lib/client';
import type { Action } from '#lib/policy';

const allowed: Answer = { kind: 'allowed' };
const denied: Answer = { kind: 'denied', message: 'NOT PERMITTED' };
const failed: Answer = { kind: 'error', message: 'Could not reach the Permit PDP.' };

function checker(answers: Record<Action, Answer>) {
  return vi.fn(async (action: Action) => answers[action]);
}

describe('openCard', () => {
  it('shows the card and the key to a Friend', async () => {
    const check = checker({ 'view-personal-info': allowed, 'view-gpg-key': allowed });

    await expect(openCard(check)).resolves.toEqual({
      expanded: true,
      canViewKey: true,
      error: null,
    });
    expect(check.mock.calls).toEqual([['view-personal-info'], ['view-gpg-key']]);
  });

  it('shows the card without the key to a Stranger, with no notice', async () => {
    const check = checker({ 'view-personal-info': allowed, 'view-gpg-key': denied });

    await expect(openCard(check)).resolves.toEqual({
      expanded: true,
      canViewKey: false,
      error: null,
    });
  });

  it('keeps the card closed and shows the 403 notice when view-personal-info is denied', async () => {
    const check = checker({ 'view-personal-info': denied, 'view-gpg-key': allowed });

    await expect(openCard(check)).resolves.toEqual({
      expanded: false,
      canViewKey: false,
      error: DENIED_NOTICE,
    });
    expect(check.mock.calls).toEqual([['view-personal-info']]);
  });

  it('keeps the card closed and shows the error when the first check fails', async () => {
    const check = checker({ 'view-personal-info': failed, 'view-gpg-key': allowed });

    await expect(openCard(check)).resolves.toEqual({
      expanded: false,
      canViewKey: false,
      error: failed.message,
    });
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('opens the card but hides the key and shows the error when the key check fails', async () => {
    const check = checker({ 'view-personal-info': allowed, 'view-gpg-key': failed });

    await expect(openCard(check)).resolves.toEqual({
      expanded: true,
      canViewKey: false,
      error: failed.message,
    });
  });
});
