import { type Checker, mayUser } from '@/lib/access';
import { describePermitError } from '@/lib/permit';

export interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Waits until the PDP lets `userKey` read blogs, which shows it has the policy setup just wrote.
 * Throws with the last answer or error when the time is up.
 */
export async function waitForPdp(
  permit: Checker,
  userKey: string,
  { timeoutMs, intervalMs, sleep = pause, now = Date.now }: WaitOptions,
): Promise<void> {
  const deadline = now() + timeoutMs;
  let last = 'no answer yet';
  for (;;) {
    try {
      if (await mayUser(permit, userKey, 'read')) return;
      last = `it denies ${userKey} read on blogs`;
    } catch (error) {
      last = describePermitError(error);
    }
    if (now() >= deadline) {
      throw new Error(`The PDP did not get the policy within ${timeoutMs / 1000} s: ${last}`);
    }
    await sleep(intervalMs);
  }
}
