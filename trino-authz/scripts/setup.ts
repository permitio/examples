import { describeError, runSetup } from '@/setup/setup';

// Run: pnpm demo:setup, or the Compose `setup` service. Each step prints one line.

try {
  await runSetup((line) => console.log(line));
  console.log('Setup done: the Trino policy and the demo users are in your Permit environment.');
} catch (error) {
  console.error(`Setup failed: ${describeError(error)}`);
  process.exitCode = 1;
}
