/**
 * The demo page: signs in as each demo user through `POST /demo/token`, sends the API's requests
 * with each token, and shows the status codes the API answers.
 *
 * @typedef {{ key: string; name: string; role: string; attributes: Record<string, boolean> }} DemoUser
 *
 * @typedef {{ method: string; path: string; published?: boolean }} ApiRequest
 *
 * @typedef {{ label: string; detail: string; token: string | undefined }} Column
 */

/** The rows of the table: the blog post's protected routes, and one public read. */
/** @type {readonly ApiRequest[]} */
const MATRIX = [
  { method: 'GET', path: '/post' },
  { method: 'POST', path: '/post', published: false },
  { method: 'POST', path: '/post', published: true },
  { method: 'PUT', path: '/post/1' },
  { method: 'DELETE', path: '/post/1' },
  { method: 'POST', path: '/author' },
  { method: 'PUT', path: '/author/1' },
  { method: 'DELETE', path: '/author/1' },
  { method: 'POST', path: '/comment' },
  { method: 'PUT', path: '/comment/1' },
  { method: 'DELETE', path: '/comment/1' },
];

/** @type {Record<number, string>} */
const STATUS_TEXT = {
  200: 'OK',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
};

/**
 * @template {Element} T
 * @param {string} selector
 * @param {new () => T} type
 * @returns {T}
 */
function element(selector, type) {
  const found = document.querySelector(selector);
  if (!(found instanceof type)) throw new Error(`The page has no ${selector}`);
  return found;
}

/** @param {ApiRequest} request */
function describeRequest({ method, path, published }) {
  return published === undefined
    ? `${method} ${path}`
    : `${method} ${path} {"published": ${published}}`;
}

/** @param {number} status */
function statusLabel(status) {
  return `${status} ${STATUS_TEXT[status] ?? ''}`.trim();
}

/** @param {number} status */
function outcome(status) {
  if (status >= 200 && status < 300) return 'allowed';
  if (status === 401 || status === 403) return 'denied';
  return 'error';
}

/**
 * @param {ApiRequest} request
 * @param {string | undefined} token
 * @returns {Promise<{ status: number; body: string }>}
 */
async function send({ method, path, published }, token) {
  /** @type {Record<string, string>} */
  const headers = {};
  if (token !== undefined) headers['Authorization'] = `Bearer ${token}`;
  /** @type {RequestInit} */
  const init = { method, headers };
  if (published !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify({ published });
  }
  const response = await fetch(path, init);
  return { status: response.status, body: await response.text() };
}

/** @param {string} username */
async function tokenFor(username) {
  const response = await fetch('/demo/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
  if (!response.ok) throw new Error(`No token for ${username}: HTTP ${response.status}`);
  const { token } = /** @type {{ token: string }} */ (await response.json());
  return token;
}

/** @param {readonly Column[]} columns */
async function fillMatrix(columns) {
  const table = element('#matrix', HTMLTableElement);
  const head = table.tHead?.rows[0];
  const body = table.tBodies[0];
  if (head === undefined || body === undefined) throw new Error('The table has no head or body');
  for (const column of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = column.label;
    const detail = document.createElement('small');
    detail.textContent = column.detail;
    th.append(detail);
    head.append(th);
  }
  for (const request of MATRIX) {
    const row = body.insertRow();
    const th = document.createElement('th');
    th.scope = 'row';
    const code = document.createElement('code');
    code.textContent = describeRequest(request);
    th.append(code);
    row.append(th);
    const cells = columns.map(() => row.insertCell());
    const results = await Promise.all(columns.map((column) => send(request, column.token)));
    results.forEach(({ status }, i) => {
      const cell = cells[i];
      if (cell === undefined) return;
      cell.textContent = statusLabel(status);
      cell.dataset['status'] = String(status);
      cell.className = outcome(status);
    });
  }
}

/** @param {readonly Column[]} columns */
function wireForm(columns) {
  const form = element('#request-form', HTMLFormElement);
  const user = element('#user', HTMLSelectElement);
  columns.forEach((column, i) => user.add(new Option(column.label, String(i))));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const column = columns[Number(user.value)];
    const body = element('#body', HTMLSelectElement).value;
    /** @type {ApiRequest} */
    const request = {
      method: element('#method', HTMLSelectElement).value,
      path: element('#path', HTMLSelectElement).value,
      ...(body === '' ? {} : { published: body === 'true' }),
    };
    send(request, column?.token).then(({ status, body: text }) => {
      const result = element('#result', HTMLOutputElement);
      result.hidden = false;
      result.className = outcome(status);
      element('#result-request', HTMLSpanElement).textContent =
        `${column?.label ?? ''}: ${describeRequest(request)}`;
      element('#result-status', HTMLElement).textContent = statusLabel(status);
      element('#result-body', HTMLElement).textContent = text;
    }, showError);
  });
}

/** @param {unknown} err */
function showError(err) {
  const result = element('#result', HTMLOutputElement);
  result.hidden = false;
  result.className = 'error';
  element('#result-status', HTMLElement).textContent =
    err instanceof Error ? err.message : String(err);
}

async function main() {
  const response = await fetch('/demo/users');
  const users = /** @type {DemoUser[]} */ (await response.json());
  /** @type {Column[]} */
  const columns = await Promise.all(
    users.map(async (user) => ({
      label: user.name,
      detail: user.attributes['approved'] ? `${user.role}, approved` : user.role,
      token: await tokenFor(user.key),
    })),
  );
  columns.push({ label: 'No token', detail: 'signed out', token: undefined });
  wireForm(columns);
  await fillMatrix(columns);
  document.body.dataset['ready'] = 'true';
}

main().catch(showError);
