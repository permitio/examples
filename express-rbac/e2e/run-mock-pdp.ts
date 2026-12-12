// Runs e2e/mock-pdp.ts on 127.0.0.1 for the browser test: `node e2e/run-mock-pdp.ts <port>`.
import { createMockPdp } from '#e2e/mock-pdp';

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1) throw new Error('usage: node e2e/run-mock-pdp.ts <port>');

createMockPdp().listen(port, '127.0.0.1', () => {
  console.log(`Mock PDP listening on http://127.0.0.1:${port}`);
});
