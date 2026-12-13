// The mock Permit server as its own process: playwright.config.ts starts it and stops it.
import { startMockPermit } from '#e2e/mock-permit';

await startMockPermit();
