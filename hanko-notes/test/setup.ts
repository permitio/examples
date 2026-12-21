import { afterAll, beforeAll, vi } from 'vitest';
import { startFakeHanko } from '#test/hanko-fake';

// Every test file talks to the fake Permit client in test/permit-fake.ts instead of the real SDK.
vi.mock('permitio', async (original) => {
  const { withFakePermit } = await import('#test/permit-fake');
  return withFakePermit(await original<object>());
});

let stop: (() => Promise<void>) | undefined;

beforeAll(async () => {
  stop = await startFakeHanko();
});

afterAll(async () => {
  await stop?.();
});
