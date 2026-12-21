import { buildApp } from '#src/app';
import { loadHost, loadPermitConfig, loadPort } from '#src/config';

const port = loadPort();
const host = loadHost();
const { pdpUrl } = loadPermitConfig();
const server = buildApp();

try {
  await server.listen({ port, host });
  server.log.info(`asking the PDP at ${pdpUrl}`);
} catch (err) {
  server.log.error(err);
  process.exitCode = 1;
}
