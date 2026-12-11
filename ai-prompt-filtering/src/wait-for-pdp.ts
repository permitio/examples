import type { Permit } from 'permitio';
import type { Classification } from '#src/classification';
import { ACTION, DEMO_USERS, granted, RATE_TYPES, targetOf } from '#src/policy';
import { resourceOf } from '#src/permit';

/** The part of the Permit SDK the wait calls. Tests replace it. */
export type PermitBulkCheck = Pick<Permit, 'bulkCheck'>;
type CheckQuery = Parameters<Permit['bulkCheck']>[0][number];

/** The PDP still answers from another policy, or not at all, when the wait runs out. */
export class PdpNotReadyError extends Error {
  override name = 'PdpNotReadyError';
}

export interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
}

const DEFAULT_WAIT: WaitOptions = { timeoutMs: 60_000, intervalMs: 1_000 };

/** One request of each kind the classifiers can return: a hotel rate per rate type, and finance. */
export const PROBES: readonly Classification[] = [
  ...RATE_TYPES.map((rateType): Classification => ({
    resourceType: 'HotelType',
    resourceKey: 'probe',
    attributes: { rateType },
    action: ACTION,
  })),
  { resourceType: 'FinancialData', resourceKey: 'probe', attributes: {}, action: ACTION },
  { resourceType: 'FinancialAdvice', resourceKey: 'probe', attributes: {}, action: ACTION },
];

function labelOf(probe: Classification): string {
  const rateType = probe.attributes.rateType;
  return rateType === undefined ? probe.resourceType : `${probe.resourceType} ${rateType}`;
}

/**
 * Asks the PDP every probe for every test user in one bulk check, and lists each answer that
 * differs from GRANTS, such as `regular_user_1 read HotelType IATA: allowed, GRANTS denies`.
 */
export async function differencesFromGrants(permit: PermitBulkCheck): Promise<string[]> {
  const pairs = DEMO_USERS.flatMap((user) => PROBES.map((probe) => ({ user, probe })));
  const checks: CheckQuery[] = pairs.map(({ user, probe }) => ({
    user: user.key,
    action: probe.action,
    resource: resourceOf(probe),
  }));
  // Permit check, in bulk: every test user against every kind of request.
  const answers = await permit.bulkCheck(checks);
  const differences: string[] = [];
  pairs.forEach(({ user, probe }, i) => {
    const target = targetOf(probe.resourceType, probe.attributes.rateType);
    const expected = target !== undefined && granted(user.role, target);
    const allowed = answers[i] === true;
    if (allowed === expected) return;
    differences.push(
      `${user.key} ${probe.action} ${labelOf(probe)}: ${allowed ? 'allowed' : 'denied'}, ` +
        `GRANTS ${expected ? 'allows' : 'denies'}`,
    );
  });
  return differences;
}

/**
 * Waits until the PDP answers every probe as GRANTS says. The PDP gets a policy change a few
 * seconds after Permit stores it, so without this wait the first run is decided by the policy the
 * PDP had before setup ran.
 */
export async function waitForPdp(
  permit: PermitBulkCheck,
  log: (line: string) => void,
  { timeoutMs, intervalMs }: WaitOptions = DEFAULT_WAIT,
): Promise<void> {
  const total = DEMO_USERS.length * PROBES.length;
  const deadline = Date.now() + timeoutMs;
  const logged = new Set<string>();
  for (;;) {
    let problem: string;
    try {
      const differences = await differencesFromGrants(permit);
      if (differences.length === 0) return;
      problem = `${differences.length} of ${total} answers differ from GRANTS, such as ${differences[0]}`;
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
