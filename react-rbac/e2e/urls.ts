// Where playwright.config.ts starts each process for the browser tests.
// Below 32768: Linux may give any port from there up to an outgoing connection.
export const PDP_PORT = 21766;
export const SERVICE_PORT = 21400;
export const APP_PORT = 21300;

export const APP_URL = `http://127.0.0.1:${APP_PORT}`;
export const SERVICE_URL = `http://127.0.0.1:${SERVICE_PORT}`;
export const PDP_URL = `http://127.0.0.1:${PDP_PORT}`;
