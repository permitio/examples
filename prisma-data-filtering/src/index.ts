import { createApp } from '#src/app';
import { loadDatabaseUrl, loadPermitConfig, loadPort } from '#src/config';
import { createAuthorizedDatabase, createDatabase } from '#src/db';
import { describeError } from '#src/errors';

try {
  const port = loadPort();
  const permit = loadPermitConfig();
  const database = createAuthorizedDatabase(createDatabase(loadDatabaseUrl()), permit);
  createApp(database).listen(port, '0.0.0.0', () => {
    console.log(`Listening on port ${port}; asking the PDP at ${permit.pdpUrl}`);
  });
} catch (err) {
  console.error(`The app could not start: ${describeError(err)}`);
  process.exit(1);
}
