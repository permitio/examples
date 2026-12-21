// Ports are unusual ones, so the visual test can run next to a demo stack on 3000, 4100 and 7766;
// each can be moved with its variable.
export const ports = {
  portal: process.env['VISUAL_PORTAL_PORT'] || '3310',
  systems: process.env['VISUAL_SYSTEMS_PORT'] || '4110',
  fakePermit: process.env['FAKE_PERMIT_PORT'] || '7710',
};

export const urls = {
  portal: `http://localhost:${ports.portal}`,
  systems: `http://localhost:${ports.systems}`,
  fakePermit: `http://localhost:${ports.fakePermit}`,
};
