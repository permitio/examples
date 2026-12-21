import type { TestProject } from 'vitest/node';
import { createMockPdp } from '#e2e/mock-pdp';
import { MOCK_PDP_PORT } from '#test/ports';

/** Starts the mock PDP the app's checks go to during `pnpm test`. */
export default async function setup(_project: TestProject): Promise<() => Promise<void>> {
  const server = createMockPdp();
  await new Promise<void>((resolve) => server.listen(MOCK_PDP_PORT, '127.0.0.1', resolve));
  return () => new Promise((resolve) => server.close(() => resolve()));
}
