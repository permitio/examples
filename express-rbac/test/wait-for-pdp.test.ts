import { describe, expect, test, vi } from 'vitest';
import { decide } from '#src/policy';
import {
  type BulkChecker,
  differencesFromPolicy,
  PdpNotReadyError,
  probes,
  waitForPdp,
} from '#src/wait-for-pdp';

type Checks = Parameters<BulkChecker['bulkCheck']>[0];

/** A PDP that answers as the policy does, after `staleRounds` rounds of answering `stale`. */
function pdp(staleRounds: number, stale: (index: number) => boolean) {
  let round = 0;
  const bulkCheck = vi.fn(async (checks: Checks) => {
    round += 1;
    return checks.map((check, i) => {
      if (round <= staleRounds) return stale(i);
      const { user, action, resource } = check as {
        user: string;
        action: string;
        resource: { type: string; attributes: Record<string, unknown> };
      };
      return decide(user, action, resource);
    });
  });
  return { bulkCheck } as unknown as BulkChecker & { bulkCheck: typeof bulkCheck };
}

const FAST = { timeoutMs: 200, intervalMs: 1 };

describe('probes', () => {
  test('cover every demo user, resource and action, with published missing, true and false', () => {
    expect(probes()).toHaveLength(4 * 3 * 5 * 3);
    expect(probes()).toContainEqual({
      user: 'writer@permit-blog.app',
      action: 'post',
      resource: { type: 'post', attributes: { published: false } },
    });
  });
});

describe('differencesFromPolicy', () => {
  test('names each answer that differs from the policy', async () => {
    const differences = await differencesFromPolicy(pdp(1, () => false));
    expect(differences).toContain('admin@permit-blog.app get on post: denied, the policy allows');
    expect(differences).toContain(
      'writer@permit-blog.app post on post {"published":false}: denied, the policy allows',
    );
    expect(differences).not.toContainEqual(
      expect.stringContaining('commenter@permit-blog.app put'),
    );
  });
});

describe('waitForPdp', () => {
  test('returns once the PDP answers as the policy says, logging each problem once', async () => {
    const permit = pdp(3, () => false);
    const log = vi.fn();
    await waitForPdp(permit, log, FAST);
    expect(permit.bulkCheck).toHaveBeenCalledTimes(4);
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.[0]).toMatch(/^waiting for the PDP: \d+ of 180 answers differ/);
  });

  test('keeps waiting through PDP errors', async () => {
    const permit = pdp(0, () => false);
    permit.bulkCheck.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const log = vi.fn();
    await waitForPdp(permit, log, FAST);
    expect(log).toHaveBeenCalledWith('waiting for the PDP: connect ECONNREFUSED');
  });

  test('gives up with PdpNotReadyError when the PDP never agrees', async () => {
    const permit = pdp(Number.POSITIVE_INFINITY, () => true);
    await expect(waitForPdp(permit, vi.fn(), FAST)).rejects.toThrow(PdpNotReadyError);
    await expect(waitForPdp(permit, vi.fn(), FAST)).rejects.toThrow(
      /did not apply the policy within 0\.2 s: \d+ of 180 answers differ/,
    );
  });
});
