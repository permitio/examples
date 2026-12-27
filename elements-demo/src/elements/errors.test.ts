import { describe, expect, it } from 'vitest';
import { adviceFor } from '@/elements/errors';
import { invitationErrorText } from '@/elements/invitation';

describe('adviceFor', () => {
  it('says what to do, also for a code of a later version', () => {
    expect(adviceFor('USER_NOT_FOUND')).toContain('assign a role in the tenant');
    expect(adviceFor('A_LATER_CODE')).toBe('See the message.');
  });
});

describe('invitationErrorText', () => {
  it.each([
    [{ code: 'INVALID_OPTIONS' }, 'This invitation link is not valid.'],
    [{ code: 'APPROVE_REFUSED', status: 403 }, 'Permit refused the invitation.'],
  ])('tells the user what is wrong after %o', (error, text) => {
    expect(invitationErrorText(error)).toBe(text);
  });

  it.each([
    { code: 'APPROVE_REFUSED', status: 503 },
    { code: 'REQUEST_FAILED' },
    { code: 'TIMEOUT' },
    { code: 'INVALID_RESPONSE', status: 200 },
  ])('does not say that nothing happened after %o', (error) => {
    expect(invitationErrorText(error)).toContain('We could not confirm the approval.');
  });
});
