/**
 * The example end to end: `docker compose run app` starts the PDP and the setup, runs the five
 * scenarios in the app's container, and this test reads what the app prints. In CI the PDP is the
 * stand-in of e2e/compose.yml. `COMPOSE_FILE` and `COMPOSE_PROJECT_NAME` choose the stack, the way
 * Docker Compose reads them; the default is docker-compose.yml with e2e/compose.yml.
 */
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { beforeAll, describe, expect, it } from 'vitest';
import { SCENARIOS } from '#src/scenarios';

const EXPECTED: Record<string, 'ALLOWED' | 'DENIED'> = {
  'IATA agent asks for an IATA rate': 'ALLOWED',
  'Viewer asks for an IATA rate': 'DENIED',
  'Premium user asks for a premium rate': 'ALLOWED',
  'Viewer asks for a portfolio value': 'ALLOWED',
  'Viewer asks for investment advice': 'DENIED',
};

/** Each scenario's description with the `Result:` line the app printed under it. */
function resultsOf(output: string): Record<string, string> {
  const results: Record<string, string> = {};
  let scenario: string | undefined;
  for (const line of output.split('\n')) {
    const heading = /^=== (.+) ===$/.exec(line);
    if (heading?.[1] !== undefined) scenario = heading[1];
    const result = /^Result: (\w+)$/.exec(line);
    if (result?.[1] !== undefined && scenario !== undefined) results[scenario] = result[1];
  }
  return results;
}

describe('the app in Docker Compose', () => {
  let run: SpawnSyncReturns<string>;
  let output = '';

  beforeAll(() => {
    run = spawnSync('docker', ['compose', 'run', '--build', '--rm', 'app'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        COMPOSE_FILE: process.env['COMPOSE_FILE'] ?? 'docker-compose.yml:e2e/compose.yml',
        PERMIT_API_KEY: process.env['PERMIT_API_KEY'] ?? 'e2e',
      },
      maxBuffer: 16 * 1024 * 1024,
    });
    output = run.stdout;
  });

  it('runs every scenario and exits with code 0', () => {
    expect(run.error).toBeUndefined();
    expect(run.status, `stdout:\n${output}\nstderr:\n${run.stderr}`).toBe(0);
    expect(output).toContain('keyword rules classify the prompts instead of OpenAI');
    expect(Object.keys(resultsOf(output))).toEqual(SCENARIOS.map((s) => s.description));
  });

  it('allows and denies each scenario as the policy says', () => {
    expect(resultsOf(output)).toEqual(EXPECTED);
  });

  it('says why the denied requests were denied', () => {
    expect(output).toContain('Access denied: the user has no permission for this rate type');
    expect(output).toContain('Access denied: the user is not authorized for financial advice');
  });
});
