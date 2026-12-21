import type { Permit } from 'permitio';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  differencesFromGrants,
  PdpNotReadyError,
  PROBES,
  type PermitBulkCheck,
  waitForPdp,
} from '#src/wait-for-pdp';
import { demoRoles, fakePermit } from '#test/fake-permit';

type Checks = Parameters<Permit['bulkCheck']>[0];

/** A PDP that answers every check the same, as one without the policy would. */
function answersAll(allowed: boolean): PermitBulkCheck {
  return { bulkCheck: vi.fn(async (checks: Checks) => checks.map(() => allowed)) };
}

/** A PDP that still has regular_user_2 as an ai_advisor. */
function stillAdvisor(): PermitBulkCheck {
  const roles = demoRoles();
  roles.set('regular_user_2', ['viewer', 'ai_advisor']);
  return fakePermit(roles);
}

/** A PDP that answers call `n` from `rounds[n]`, and every call after them from `last`. */
function roundByRound(rounds: readonly PermitBulkCheck[], last: PermitBulkCheck) {
  let calls = 0;
  return {
    bulkCheck: vi.fn(async (checks: Checks) => {
      const round = rounds[calls] ?? last;
      calls += 1;
      return round.bulkCheck(checks);
    }),
  };
}

describe('differencesFromGrants', () => {
  it('asks every test user about every kind of request in one bulk check', async () => {
    const permit = fakePermit();
    expect(await differencesFromGrants(permit)).toEqual([]);
    expect(permit.bulkCheck).toHaveBeenCalledTimes(1);
    const checks = permit.bulkCheck.mock.calls[0]?.[0] ?? [];
    expect(checks).toHaveLength(4 * PROBES.length);
    expect(checks[0]).toEqual({
      user: 'iata_agent_1',
      action: 'read',
      resource: { type: 'HotelType', key: 'probe', attributes: { rateType: 'IATA' } },
    });
  });

  it('names an answer that GRANTS does not give', async () => {
    expect(await differencesFromGrants(stillAdvisor())).toEqual([
      'regular_user_2 read FinancialAdvice: allowed, GRANTS denies',
    ]);
  });

  it('names every grant a PDP without the policy denies', async () => {
    const differences = await differencesFromGrants(answersAll(false));
    // iata_agent and premium_user: two rate types each; each viewer: public rates and data.
    expect(differences).toHaveLength(8);
    expect(differences[0]).toBe('iata_agent_1 read HotelType IATA: denied, GRANTS allows');
  });
});

describe('waitForPdp', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const options = { timeoutMs: 10_000, intervalMs: 1_000 };

  it('returns at once when the PDP already answers as GRANTS says', async () => {
    const log = vi.fn();
    const permit = fakePermit();
    await waitForPdp(permit, log, options);
    expect(permit.bulkCheck).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('waits while the PDP answers from the policy it had before, logging that once', async () => {
    const log = vi.fn();
    const permit = roundByRound(Array(3).fill(answersAll(false)), fakePermit());
    const wait = waitForPdp(permit, log, options);
    await vi.advanceTimersByTimeAsync(3_000);
    await wait;
    expect(permit.bulkCheck).toHaveBeenCalledTimes(4);
    expect(log.mock.calls).toEqual([
      [
        'waiting for the PDP: 8 of 20 answers differ from GRANTS, such as ' +
          'iata_agent_1 read HotelType IATA: denied, GRANTS allows',
      ],
    ]);
  });

  it('fails with what the PDP still answers when the time runs out', async () => {
    const wait = waitForPdp(stillAdvisor(), vi.fn(), options);
    const failed = expect(wait).rejects.toThrow(
      new PdpNotReadyError(
        'The PDP did not apply the policy within 10 s: 1 of 20 answers differ from GRANTS, such ' +
          'as regular_user_2 read FinancialAdvice: allowed, GRANTS denies',
      ),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
  });

  it('keeps asking a PDP that does not answer, and says why when the time runs out', async () => {
    const log = vi.fn();
    const permit = {
      bulkCheck: vi.fn(async () =>
        Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:7766')),
      ),
    };
    const wait = waitForPdp(permit, log, options);
    const failed = expect(wait).rejects.toThrow(
      'The PDP did not apply the policy within 10 s: connect ECONNREFUSED 127.0.0.1:7766',
    );
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
    expect(permit.bulkCheck).toHaveBeenCalledTimes(11);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
