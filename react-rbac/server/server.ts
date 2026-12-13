// Starts the permission service on PERMISSIONS_PORT (default 4000).
// Run: pnpm dev:server (with .env), pnpm start:server, or the server service in docker-compose.yml.
import { pathToFileURL } from 'node:url';
import { Permit } from 'permitio';
import { createService } from '#server/app';

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(
      `${name} is not set. Run the example with Docker Compose, or see .env.example.`,
    );
  }
  return value;
}

/**
 * The service's Permit client. Every check goes to the PDP at PERMIT_PDP_URL, which answers from
 * the policy it syncs from your Permit environment. The SDK's own logging is off: the service logs
 * each failed check itself, with what it was asking.
 */
export function createPermit(env: NodeJS.ProcessEnv): Permit {
  return new Permit({
    token: required(env, 'PERMIT_API_KEY'),
    pdp: required(env, 'PERMIT_PDP_URL'),
    log: { level: 'silent' },
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env['PERMISSIONS_PORT'] || 4000);
  const appOrigin = process.env['APP_ORIGIN'] || 'http://localhost:3000';
  const service = createService({ permit: createPermit(process.env), appOrigin });
  const server = service.listen(port, (error) => {
    if (error) throw error;
    console.log(`TaskFlow permission service on http://localhost:${port}, for ${appOrigin}`);
  });
  // Docker sends SIGTERM on `docker compose down`; close instead of waiting to be killed.
  process.on('SIGTERM', () => server.close());
}
