import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Creates the database at `url` if it is missing, and its tables from prisma/schema.prisma, with
 * `prisma db push`.
 */
export function pushSchema(url: string): void {
  execFileSync('node_modules/.bin/prisma', ['db', 'push'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}
