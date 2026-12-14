// The app as the browser test runs it: the real createApp and permit-prisma, asking the stand-in
// PDP (or a real PDP and Permit API, through PERMIT_PDP_URL, PERMIT_API_URL and PERMIT_API_KEY),
// with its own database, which gets the demo rows at start. Not in the Docker image.
import { pushSchema } from '#e2e/database';
import { E2E_DATABASE_URL, PORTS } from '#e2e/fixture';
import { createApp } from '#src/app';
import { loadPermitConfig } from '#src/config';
import { createAuthorizedDatabase, createDatabase } from '#src/db';
import { writeRows } from '#src/write-rows';

const STAND_IN = `http://127.0.0.1:${PORTS.pdp}`;
process.env['PERMIT_API_KEY'] ??= 'e2e-stand-in';
process.env['PERMIT_API_URL'] ??= STAND_IN;
process.env['PERMIT_PDP_URL'] ??= STAND_IN;

pushSchema(E2E_DATABASE_URL);
const database = createDatabase(E2E_DATABASE_URL);
await writeRows(database, (line) => console.log(line));

createApp(createAuthorizedDatabase(database, loadPermitConfig())).listen(
  PORTS.app,
  '127.0.0.1',
  () => {
    console.log(`App listening on http://127.0.0.1:${PORTS.app}`);
  },
);
