import type { Permit } from 'permitio';
import { EXPECTED_DECISIONS, RESOURCE_KEY, TENANT } from '#src/model';

/** The part of the Permit SDK the wait uses. Tests replace it. */
export type PermitChecker = Pick<Permit, 'bulkCheck'>;

/** The PDP still answers from another policy, or not at all, when the wait runs out. */
export class PdpNotReadyError extends Error {
  override name = 'PdpNotReadyError';
}

/** The PDP answered 401 or 403: its API key is not this one, and waiting will not change that. */
export class PdpRejectedKeyError extends Error {
  override name = 'PdpRejectedKeyError';
}

// The SDK keeps only axios's message, such as "Request failed with status code 403".
const REFUSED_KEY_STATUS = /status code (401|403)\b/;

export interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
}

const DEFAULT_WAIT: WaitOptions = { timeoutMs: 180_000, intervalMs: 2_000 };

/**
 * Asks the PDP every check in EXPECTED_DECISIONS in one bulk check, and lists each answer that
 * differs, such as `bob@example.com approve {"status":"draft","amount":500}: allowed, expected
 * denied`.
 */
export async function differencesFromExpected(permit: PermitChecker): Promise<string[]> {
  const answers = await permit
    .bulkCheck(
      EXPECTED_DECISIONS.map(({ user, action, document }) => ({
        user,
        action,
        resource: { type: RESOURCE_KEY, tenant: TENANT, attributes: { ...document } },
      })),
    )
    .catch((err: unknown) => {
      const status = err instanceof Error ? REFUSED_KEY_STATUS.exec(err.message)?.[1] : undefined;
      if (status === undefined) throw err;
      throw new PdpRejectedKeyError(
        `The PDP refused the API key (HTTP ${status}). Give the PDP and the export the same ` +
          `environment's key.`,
      );
    });
  if (answers.length !== EXPECTED_DECISIONS.length)
    throw new Error(`the PDP answered ${answers.length} of ${EXPECTED_DECISIONS.length} checks`);
  const word = (allowed: boolean) => (allowed ? 'allowed' : 'denied');
  return EXPECTED_DECISIONS.flatMap(({ user, action, document, allowed }, i) =>
    answers[i] === allowed
      ? []
      : [
          `${user} ${action} ${JSON.stringify(document)}: ${word(!allowed)}, expected ${word(allowed)}`,
        ],
  );
}

/** One look at the PDP: what is not ready yet, or undefined once all is. */
export type Probe = () => Promise<string | undefined>;

/** A probe that is ready once the PDP answers every check in EXPECTED_DECISIONS as expected. */
export function decisionsProbe(permit: PermitChecker): Probe {
  return async () => {
    const differences = await differencesFromExpected(permit);
    if (differences.length === 0) return undefined;
    return `${differences.length} of ${EXPECTED_DECISIONS.length} answers differ, such as ${differences[0]}`;
  };
}

/**
 * Runs the probe until it reports nothing missing. Permit compiles a policy change into Rego, and
 * the PDP loads the data and the modules a few seconds to a minute after setup writes it, so an
 * export before that would save what the PDP had before.
 */
export async function waitUntilReady(
  probe: Probe,
  log: (line: string) => void,
  { timeoutMs, intervalMs }: WaitOptions = DEFAULT_WAIT,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const logged = new Set<string>();
  for (;;) {
    let problem: string | undefined;
    try {
      problem = await probe();
      if (problem === undefined) return;
    } catch (err) {
      if (err instanceof PdpRejectedKeyError) throw err;
      problem = err instanceof Error ? err.message : String(err);
    }
    if (Date.now() >= deadline)
      throw new PdpNotReadyError(`The PDP was not ready within ${timeoutMs / 1000} s: ${problem}`);
    // Each problem is logged once: a PDP that loads the policy in steps can go back to an earlier
    // one.
    if (!logged.has(problem)) log(`waiting for the PDP: ${problem}`);
    logged.add(problem);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
