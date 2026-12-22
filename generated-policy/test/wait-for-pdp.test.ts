import { PermitPDPStatusError } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import { EXPECTED_DECISIONS } from '#src/model';
import {
  decisionsProbe,
  differencesFromExpected,
  PdpNotReadyError,
  PdpRejectedKeyError,
  type PermitChecker,
  waitUntilReady,
} from '#src/wait-for-pdp';

const EXPECTED = EXPECTED_DECISIONS.map((d) => d.allowed);
const FAST = { timeoutMs: 50, intervalMs: 1 };

function checker(...answers: (boolean[] | Error)[]) {
  const bulkCheck = vi.fn(async () => {
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (next === undefined) throw new Error('no answer');
    if (next instanceof Error) throw next;
    return next;
  });
  return { bulkCheck, permit: { bulkCheck } as unknown as PermitChecker };
}

describe('differencesFromExpected', () => {
  it('asks every expected check about a document in the default tenant', async () => {
    const { bulkCheck, permit } = checker(EXPECTED);
    expect(await differencesFromExpected(permit)).toEqual([]);
    expect(bulkCheck).toHaveBeenCalledOnce();
    const [queries] = bulkCheck.mock.calls[0] as unknown as [unknown[]];
    expect(queries).toHaveLength(EXPECTED_DECISIONS.length);
    expect(queries[1]).toEqual({
      user: 'alice@example.com',
      action: 'update',
      resource: {
        type: 'document',
        tenant: 'default',
        attributes: { status: 'draft', amount: 500 },
      },
    });
  });

  it('lists each answer that differs', async () => {
    const answers = [...EXPECTED];
    answers[5] = !answers[5];
    const { permit } = checker(answers);
    expect(await differencesFromExpected(permit)).toEqual([
      'bob@example.com approve {"status":"in_review","amount":25000}: denied, expected allowed',
    ]);
  });

  it('fails when the PDP answers fewer checks than it was asked', async () => {
    const { permit } = checker([true]);
    await expect(differencesFromExpected(permit)).rejects.toThrow(
      `the PDP answered 1 of ${EXPECTED_DECISIONS.length} checks`,
    );
  });
});

/** The error the SDK throws when the PDP answers `status`. */
const pdpAnswered = (status: number) =>
  new PermitPDPStatusError(`Permit.bulkCheck() got an unexpected status code: ${status}`, status);

describe('decisionsProbe', () => {
  it('is ready when every answer is as expected', async () => {
    expect(await decisionsProbe(checker(EXPECTED).permit)()).toBeUndefined();
  });

  it('counts the differences and names the first', async () => {
    const { permit } = checker(EXPECTED.map(() => false));
    expect(await decisionsProbe(permit)()).toMatch(
      /^5 of 10 answers differ, such as alice@example\.com read .*: denied, expected allowed$/,
    );
  });

  it.each([401, 403])('reports a key the PDP refuses with HTTP %i', async (status) => {
    const { permit } = checker(pdpAnswered(status));
    const probe = decisionsProbe(permit)();
    await expect(probe).rejects.toBeInstanceOf(PdpRejectedKeyError);
    await expect(probe).rejects.toThrow(`The PDP refused the API key (HTTP ${status})`);
  });

  it('passes other errors on as they are', async () => {
    const { permit } = checker(pdpAnswered(502));
    const probe = decisionsProbe(permit)();
    await expect(probe).rejects.not.toBeInstanceOf(PdpRejectedKeyError);
    await expect(probe).rejects.toThrow('status code: 502');
  });
});

describe('waitUntilReady', () => {
  it('returns once the PDP answers as expected, logging each problem once', async () => {
    const stale = EXPECTED.map(() => false);
    const { bulkCheck, permit } = checker(
      new Error('connect ECONNREFUSED'),
      stale,
      stale,
      EXPECTED,
    );
    const log = vi.fn();
    await waitUntilReady(decisionsProbe(permit), log, { timeoutMs: 5_000, intervalMs: 1 });
    expect(bulkCheck).toHaveBeenCalledTimes(4);
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      'waiting for the PDP: connect ECONNREFUSED',
      expect.stringMatching(/^waiting for the PDP: 5 of 10 answers differ, such as alice/),
    ]);
  });

  it('stops at once when the PDP refuses the key', async () => {
    const { bulkCheck, permit } = checker(pdpAnswered(403));
    const wait = waitUntilReady(decisionsProbe(permit), vi.fn(), {
      timeoutMs: 5_000,
      intervalMs: 1,
    });
    await expect(wait).rejects.toBeInstanceOf(PdpRejectedKeyError);
    expect(bulkCheck).toHaveBeenCalledOnce();
  });

  it('gives up with PdpNotReadyError and the last problem', async () => {
    const probe = vi.fn(async () => 'no generated module yet for senior_staff');
    const wait = waitUntilReady(probe, vi.fn(), FAST);
    await expect(wait).rejects.toBeInstanceOf(PdpNotReadyError);
    await expect(wait).rejects.toThrow(
      'The PDP was not ready within 0.05 s: no generated module yet for senior_staff',
    );
  });
});
