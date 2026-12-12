import app from '#src/app';
import { loadPermitConfig, loadPort } from '#src/config';

const port = loadPort();
const { pdpUrl } = loadPermitConfig();

app.listen(port, () => {
  console.log(`Listening on port ${port}; asking the PDP at ${pdpUrl}`);
});
