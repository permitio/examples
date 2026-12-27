import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('starts `pnpm dev` without an env file next to --watch-path', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: { dev: string };
  };
  expect(scripts.dev).toContain('--watch-path=server');
  // With both, Node watches the env file's whole folder on macOS and Windows, and the files Vite
  // writes in node_modules restart the server without end.
  expect(scripts.dev).not.toContain('--env-file');
});
