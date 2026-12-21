import { describe, expect, it, vi } from 'vitest';
import type { Classification } from '#src/classification';
import { checkAccess, resourceOf } from '#src/permit';
import { fakePermit } from '#test/fake-permit';

const iataRate: Classification = {
  resourceType: 'HotelType',
  resourceKey: 'marriott',
  attributes: { rateType: 'IATA' },
  action: 'read',
};
const advice: Classification = {
  resourceType: 'FinancialAdvice',
  resourceKey: 'investments',
  attributes: {},
  action: 'read',
};

describe('resourceOf', () => {
  it('sends a hotel rate with its rate type', () => {
    expect(resourceOf(iataRate)).toEqual({
      type: 'HotelType',
      key: 'marriott',
      attributes: { rateType: 'IATA' },
    });
  });

  it('sends no attributes when the classifier returned none', () => {
    expect(resourceOf(advice)).toEqual({ type: 'FinancialAdvice', key: 'investments' });
  });
});

describe('checkAccess', () => {
  it('asks Permit with the user, the action and the resource, and logs a grant', async () => {
    const permit = fakePermit();
    const log = vi.fn();
    expect(await checkAccess(permit, 'iata_agent_1', iataRate, log)).toBe(true);
    expect(permit.check).toHaveBeenCalledWith('iata_agent_1', 'read', {
      type: 'HotelType',
      key: 'marriott',
      attributes: { rateType: 'IATA' },
    });
    expect(log.mock.calls.map(([l]) => l)).toEqual([
      'Checking permission:',
      '  User: iata_agent_1',
      '  Resource type: HotelType',
      '  Action: read',
      '  Attributes: {"rateType":"IATA"}',
      '  Access granted',
    ]);
  });

  it.each([
    [iataRate, 'regular_user_1', '  Access denied: the user has no permission for this rate type'],
    [advice, 'regular_user_2', '  Access denied: the user is not authorized for financial advice'],
    [
      { ...advice, resourceType: 'FinancialData' } as const,
      'iata_agent_1',
      '  Access denied: insufficient permissions',
    ],
  ])('logs why %o is denied to %s', async (request, user, reason) => {
    const log = vi.fn();
    expect(await checkAccess(fakePermit(), user, request, log)).toBe(false);
    expect(log).toHaveBeenLastCalledWith(reason);
  });

  it('logs and rethrows a failed check, so it never reads as a denial', async () => {
    const permit = fakePermit();
    permit.check.mockRejectedValueOnce(new Error('Error in PDP: 401 Unauthorized'));
    const log = vi.fn();
    await expect(checkAccess(permit, 'iata_agent_1', iataRate, log)).rejects.toThrow(
      '401 Unauthorized',
    );
    expect(log).toHaveBeenLastCalledWith(
      '  Permission check failed: Error in PDP: 401 Unauthorized',
    );
  });
});
