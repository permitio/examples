import { describe, expect, it, vi } from 'vitest';
import { waitForPdp } from '#scripts/wait-for-pdp';
import { fakePermit } from '#test/permit-fake';

/** A clock that moves forward only when the wait sleeps. */
function clock() {
  let time = 0;
  return {
    now: () => time,
    sleep: vi.fn(async (ms: number) => {
      time += ms;
    }),
  };
}

describe('waitForPdp', () => {
  it('returns once the PDP lets the user read, after errors and denies', async () => {
    const { fake } = fakePermit();
    fake.check
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const { now, sleep } = clock();
    await waitForPdp(fake, 'blog-user', { timeoutMs: 10_000, intervalMs: 1_000, now, sleep });
    expect(fake.check).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('fails with the last answer when the time is up', async () => {
    const { fake } = fakePermit();
    fake.check.mockResolvedValue(false);
    const { now, sleep } = clock();
    await expect(
      waitForPdp(fake, 'blog-user', { timeoutMs: 3_000, intervalMs: 1_000, now, sleep }),
    ).rejects.toThrow('within 3 s: it denies blog-user read on blogs');
  });
});
