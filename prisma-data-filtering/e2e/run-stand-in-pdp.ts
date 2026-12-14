// The stand-in PDP as the browser test runs it, on its fixed port. Playwright starts it.
import { PORTS } from '#e2e/fixture';
import { PermitModel } from '#e2e/permit-model';
import { startStandInPdp } from '#e2e/stand-in-pdp';

const pdp = await startStandInPdp(new PermitModel(), PORTS.pdp);
console.log(`stand-in PDP listening on ${pdp.url}`);
