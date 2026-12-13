import type { Permit } from 'permitio';
import {
  ACTIONS,
  type CheckedResource,
  decide,
  DEMO_USERS,
  PUBLISHED,
  RESOURCES,
} from '#src/policy';

/** The part of the Permit client the wait uses. */
export type BulkChecker = Pick<Permit, 'bulkCheck'>;

/** The PDP still answers from another policy, or not at all, when the wait runs out. */
export class PdpNotReadyError extends Error {
  override name = 'PdpNotReadyError';
}

export interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
}

const DEFAULT_WAIT: WaitOptions = { timeoutMs: 90_000, intervalMs: 1_000 };

interface Probe {
  user: string;
  action: string;
  resource: CheckedResource;
}

/** Every demo user, action and resource, with `published` missing, true and false. */
export function probes(): Probe[] {
  const variants = [{}, { [PUBLISHED]: true }, { [PUBLISHED]: false }];
  return DEMO_USERS.flatMap((user) =>
    RESOURCES.flatMap((type) =>
      ACTIONS.flatMap((action) =>
        variants.map((attributes) => ({ user: user.key, action, resource: { type, attributes } })),
      ),
    ),
  );
}

function describeProbe({ user, action, resource }: Probe): string {
  const attributes = Object.keys(resource.attributes).length
    ? ` ${JSON.stringify(resource.attributes)}`
    : '';
  return `${user} ${action} on ${resource.type}${attributes}`;
}

/**
 * Asks the PDP every probe in one bulk check and lists each answer that differs from `decide`, such
 * as `writer@permit-blog.app post on post {"published":false}: denied, the policy allows`.
 */
export async function differencesFromPolicy(permit: BulkChecker): Promise<string[]> {
  const all = probes();
  // Permit check: every probe in one request (permit.bulkCheck).
  const answers = await permit.bulkCheck(all);
  return all.flatMap((probe, i) => {
    const expected = decide(probe.user, probe.action, probe.resource);
    if (answers[i] === expected) return [];
    const answer = answers[i] ? 'allowed' : 'denied';
    return [`${describeProbe(probe)}: ${answer}, the policy ${expected ? 'allows' : 'denies'}`];
  });
}

/**
 * Waits until the PDP answers every probe as the policy says. The PDP gets a policy change a few
 * seconds after Permit stores it, so without this wait the app's first requests are decided by the
 * policy the PDP had before setup ran.
 */
export async function waitForPdp(
  permit: BulkChecker,
  log: (line: string) => void,
  { timeoutMs, intervalMs }: WaitOptions = DEFAULT_WAIT,
): Promise<void> {
  const total = probes().length;
  const deadline = Date.now() + timeoutMs;
  const logged = new Set<string>();
  for (;;) {
    let problem: string;
    try {
      const differences = await differencesFromPolicy(permit);
      if (differences.length === 0) return;
      problem = `${differences.length} of ${total} answers differ, such as ${differences[0]}`;
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    }
    if (Date.now() >= deadline)
      throw new PdpNotReadyError(
        `The PDP did not apply the policy within ${timeoutMs / 1000} s: ${problem}`,
      );
    // A PDP that loads the policy in steps can go back to an earlier state; each is logged once.
    if (!logged.has(problem)) log(`waiting for the PDP: ${problem}`);
    logged.add(problem);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
