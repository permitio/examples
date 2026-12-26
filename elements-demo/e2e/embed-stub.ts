/**
 * A test-only stand-in for the site Permit serves the Elements from, on another origin than the API
 * of `e2e/permit-stub.ts`:
 *
 * - `GET /<element>`: a placeholder for the element. It asks the API whose session the browser has,
 *   as an element does, and shows the user and tenant. With `elementsToken=true` it waits for a
 *   token from the page around it, confirms it, and asks with that token and no cookie.
 * - `GET /static/embed_error.html?error=…`: the page a refused login ends on. It gives the Elements
 *   SDK the reason, URL-encoded as it is in the page's address.
 */
import { createServer, type ServerResponse } from 'node:http';
import {
  EMBED_ERROR_PATH,
  EMBED_STUB_PORT,
  STUB_EMBED_URL,
  STUB_SESSION_URL,
} from '@e2e/stub-settings';
import { ELEMENTS } from '@/lib/elements';

const elementKeys: readonly string[] = Object.values(ELEMENTS);

const showSession = `
  async function showSession(request) {
    const response = await fetch(${JSON.stringify(STUB_SESSION_URL)}, request);
    const { user, tenant } = await response.json();
    document.querySelector('#session').textContent = response.ok
      ? 'Signed in as ' + user + ' in ' + tenant
      : 'No session';
  }
  if (new URLSearchParams(location.search).get('elementsToken') === 'true') {
    addEventListener('message', ({ source, origin, data }) => {
      if (source !== parent || data?.type !== 'permitToken') return;
      const received = { message: 'TokenReceivedSuccessfully', type: 'permitTokenReceived' };
      parent.postMessage(received, origin);
      const headers = { Authorization: 'Bearer ' + data.permitToken };
      showSession({ credentials: 'omit', headers });
    });
  } else {
    showSession({ credentials: 'include' });
  }`;

const passError = `
  const error = location.search.slice(1).split('error=')[1];
  parent.postMessage({ success: false, error }, '*');`;

function sendPage(response: ServerResponse, title: string, body: string) {
  response.writeHead(200, { 'Content-Type': 'text/html' });
  response.end(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`,
  );
}

createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', STUB_EMBED_URL);
  const element = pathname.slice(1);
  if (pathname === EMBED_ERROR_PATH) {
    return sendPage(response, 'Login refused', `<script>${passError}</script>`);
  }
  if (elementKeys.includes(element)) {
    const body =
      `<h1>Permit element stub: ${element}</h1><p id="session">Loading</p>` +
      `<script type="module">${showSession}</script>`;
    return sendPage(response, element, body);
  }
  console.warn(`[embed-stub] Not served: ${request.method} ${pathname}`);
  response.writeHead(404, { 'Content-Type': 'text/plain' });
  return response.end(`The stub does not serve ${pathname}`);
}).listen(EMBED_STUB_PORT, '127.0.0.1', () => {
  console.info(`[embed-stub] Listening on ${STUB_EMBED_URL}`);
});
