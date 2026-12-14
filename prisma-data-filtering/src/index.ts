import { createApp } from '#src/app';
import { loadDatabaseUrl, loadHost, loadPermitConfig, loadPort } from '#src/config';
import { createAuthorizedDatabase, createDatabase } from '#src/db';
import { describeError } from '#src/errors';

try {
  const host = loadHost();
  const port = loadPort();
  const permit = loadPermitConfig();
  const database = createAuthorizedDatabase(createDatabase(loadDatabaseUrl()), permit);
  createApp(database).listen(port, host, () => {
    console.log(`Listening on ${host}:${port}; asking the PDP at ${permit.pdpUrl}`);
  });
} catch (err) {
  console.error(`The app could not start: ${describeError(err)}`);
  process.exit(1);
}
