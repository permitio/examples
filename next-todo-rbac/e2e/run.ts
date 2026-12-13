/**
 * `pnpm test:e2e`: starts the mock Permit server and the built app (`pnpm build` first), runs the
 * Cypress suite headless against them, then stops both. Extra arguments go to `cypress run`, for
 * example `pnpm test:e2e --browser chrome`.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { APP_PORT, APP_URL, PERMIT_URL } from '#e2e/env';
import { startMockPermit } from '#e2e/mock-permit';

const READY_TIMEOUT_MS = 60_000;

/** Waits until the app answers the users list, which also proves it reaches the mock Permit. */
async function waitForApp(app: ChildProcess): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (app.exitCode !== null) throw new Error(`the app exited with code ${app.exitCode}`);
    try {
      const response = await fetch(`${APP_URL}/api/users`);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`the app did not answer ${APP_URL}/api/users within ${READY_TIMEOUT_MS} ms`);
}

async function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const child = spawn(command, args, { env, stdio: 'inherit' });
  const [code] = (await once(child, 'exit')) as [number | null];
  return code ?? 1;
}

const mock = await startMockPermit();
const app = spawn('node_modules/.bin/next', ['start', '--port', String(APP_PORT)], {
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PERMIT_API_KEY: 'e2e-api-key',
    PERMIT_API_URL: PERMIT_URL,
    PERMIT_PDP_URL: PERMIT_URL,
  },
  stdio: 'inherit',
});

let exitCode = 1;
try {
  await waitForApp(app);
  exitCode = await run(
    'node_modules/.bin/cypress',
    ['run', '--config', `baseUrl=${APP_URL}`, ...process.argv.slice(2)],
    process.env,
  );
} catch (error) {
  console.error(`e2e run failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  app.kill();
  mock.close();
}
process.exitCode = exitCode;
