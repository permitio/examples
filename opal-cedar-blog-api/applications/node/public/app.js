// @ts-check

const USERS = ['admin@blog.app', 'senior_writer@blog.app', 'writer@blog.app', 'user@blog.app'];
const REQUESTS = ['GET /article', 'POST /article/2', 'PUT /article/2', 'DELETE /article/2'];
const MATRIX_BODY = '{"published":true}';

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function byId(id, type) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`#${id} is missing from the page`);
  return element;
}

const statusLine = byId('status', HTMLParagraphElement);

/**
 * Sends one request to the blog API as `user`. GET requests never carry a body.
 *
 * @param {string} user
 * @param {string} request `METHOD /path`
 * @param {string} body JSON text, or '' for none
 */
async function send(user, request, body) {
  const [method = 'GET', path = '/'] = request.split(' ');
  /** @type {Record<string, string>} */
  const headers = { user };
  /** @type {RequestInit} */
  const init = { method, headers };
  if (body !== '' && method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    init.body = body;
  }
  const response = await fetch(path, init);
  return { status: response.status, text: await response.text() };
}

async function onSubmit(/** @type {SubmitEvent} */ event) {
  event.preventDefault();
  const user = byId('user', HTMLSelectElement).value;
  const request = byId('request', HTMLSelectElement).value;
  const body = byId('body', HTMLSelectElement).value;
  statusLine.textContent = '';
  try {
    const result = await send(user, request, body);
    const item = document.createElement('li');
    const allowed = result.status >= 200 && result.status < 300;
    item.dataset['allowed'] = String(allowed);
    const sent = body !== '' && !request.startsWith('GET ') ? ` ${body}` : '';
    item.textContent = `${request}${sent} as ${user}: ${result.status} ${result.text}`;
    byId('responses', HTMLOListElement).prepend(item);
  } catch (err) {
    statusLine.textContent = `Request failed: ${String(err)}`;
  }
}

async function runMatrix() {
  const table = byId('matrix', HTMLTableElement);
  const head = table.tHead;
  const rows = table.tBodies[0];
  if (head === null || rows === undefined) throw new Error('#matrix is missing its sections');
  statusLine.textContent = '';
  const headRow = document.createElement('tr');
  for (const label of ['User', ...REQUESTS]) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    headRow.append(cell);
  }
  head.replaceChildren(headRow);
  rows.replaceChildren();
  try {
    for (const user of USERS) {
      const row = document.createElement('tr');
      const userCell = document.createElement('th');
      userCell.scope = 'row';
      userCell.textContent = user;
      row.append(userCell);
      for (const request of REQUESTS) {
        const result = await send(user, request, MATRIX_BODY);
        const cell = document.createElement('td');
        const allowed = result.status >= 200 && result.status < 300;
        cell.dataset['allowed'] = String(allowed);
        cell.textContent = `${result.status} ${allowed ? 'Allowed' : 'Denied'}`;
        row.append(cell);
      }
      rows.append(row);
    }
    table.hidden = false;
  } catch (err) {
    statusLine.textContent = `Request failed: ${String(err)}`;
  }
}

async function refreshPolicies() {
  const container = byId('policies', HTMLDivElement);
  statusLine.textContent = '';
  try {
    const response = await fetch('/policies');
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    /** @type {{ id: string; content: string }[]} */
    const policies = await response.json();
    policies.sort((a, b) => a.id.localeCompare(b.id));
    container.replaceChildren(
      ...policies.map(({ id, content }) => {
        const figure = document.createElement('figure');
        const caption = document.createElement('figcaption');
        caption.textContent = id;
        const pre = document.createElement('pre');
        pre.textContent = content.trim();
        figure.append(caption, pre);
        return figure;
      }),
    );
  } catch (err) {
    statusLine.textContent = `Could not load the policies: ${String(err)}`;
  }
}

byId('request-form', HTMLFormElement).addEventListener('submit', onSubmit);
byId('run-matrix', HTMLButtonElement).addEventListener('click', runMatrix);
byId('refresh-policies', HTMLButtonElement).addEventListener('click', refreshPolicies);
void refreshPolicies();
