// The demo page: sign in, then list, create, resolve and delete tickets through the app's API. The
// API asks Permit; this page only shows its answers.

/** @typedef {{ id: string; username: string; email: string }} User */
/** @typedef {{ token: string; user: User }} Session */
/** @typedef {{ id: string; name: string; roles: string[] }} Company */
/**
 * @typedef {{
 *   id: string;
 *   subject: string;
 *   status: string;
 *   company: { id: string; name: string | null };
 *   createdBy: { id: string; username: string | null };
 * }} Ticket
 */

const SESSION_KEY = 'session';
/** The demo users' password, which setup gives them (src/demo-data.ts). */
export const DEMO_PASSWORD = 'support-desk-demo';

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function element(id, type) {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`The page has no #${id}`);
  return found;
}

const view = {
  status: element('status', HTMLParagraphElement),
  signedOut: element('signed-out', HTMLElement),
  signedIn: element('signed-in', HTMLElement),
  username: element('username', HTMLElement),
  email: element('email', HTMLElement),
  companies: element('companies', HTMLUListElement),
  filter: element('filter', HTMLSelectElement),
  tickets: element('tickets', HTMLTableSectionElement),
  noTickets: element('no-tickets', HTMLParagraphElement),
  log: element('log', HTMLOListElement),
  loginForm: element('login-form', HTMLFormElement),
  registerForm: element('register-form', HTMLFormElement),
  ticketForm: element('ticket-form', HTMLFormElement),
  memberForm: element('member-form', HTMLFormElement),
  companyForm: element('company-form', HTMLFormElement),
  signOut: element('sign-out', HTMLButtonElement),
  refresh: element('refresh', HTMLButtonElement),
};

/** @param {string} message @param {'info' | 'error'} [kind] */
function showStatus(message, kind = 'info') {
  view.status.textContent = message;
  view.status.dataset['kind'] = kind;
}

/** @returns {Session | undefined} */
function loadSession() {
  const raw = sessionStorage.getItem(SESSION_KEY);
  return raw === null ? undefined : /** @type {Session} */ (JSON.parse(raw));
}

/**
 * Calls the API and answers the status and JSON body. A 401 ends the session.
 *
 * @param {string} method
 * @param {string} path
 * @param {unknown} [body]
 * @returns {Promise<{ status: number; ok: boolean; body: any }>}
 */
async function api(method, path, body) {
  /** @type {Record<string, string>} */
  const headers = {};
  const session = loadSession();
  if (session !== undefined) headers['Authorization'] = `Bearer ${session.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await response.json().catch(() => ({}));
  if (response.status === 401 && session !== undefined) {
    sessionStorage.removeItem(SESSION_KEY);
    showSignedOut();
    showStatus(`Signed out: ${json.error ?? 'session ended'}`, 'error');
  }
  return { status: response.status, ok: response.ok, body: json };
}

/**
 * Adds a line to the Responses list: green for an allowed call, red for a refused one.
 *
 * @param {string} call
 * @param {{ status: number; ok: boolean; body: any }} result
 */
function logResponse(call, result) {
  const item = document.createElement('li');
  item.dataset['allowed'] = String(result.ok);
  item.textContent = `${call}: ${result.status} ${result.body.message ?? result.body.error ?? ''}`;
  view.log.prepend(item);
}

/** @param {HTMLFormElement} form @returns {Record<string, string>} */
function formValues(form) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const [name, value] of new FormData(form)) values[name] = String(value);
  return values;
}

/** @param {{ email: string; password: string }} credentials */
async function signIn(credentials) {
  const result = await api('POST', '/api/auth/login', credentials);
  if (!result.ok) {
    showStatus(result.body.error ?? `Sign-in failed (${result.status})`, 'error');
    return;
  }
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(result.body));
  await showSignedIn();
}

function showSignedOut() {
  view.signedIn.hidden = true;
  view.signedOut.hidden = false;
  view.log.replaceChildren();
}

/** @param {Company[]} companies */
function showCompanies(companies) {
  view.companies.replaceChildren(
    ...companies.map((company) => {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = company.name;
      const roles = document.createElement('span');
      roles.textContent = company.roles.join(', ') || 'no role';
      item.append(name, roles);
      return item;
    }),
  );
  if (companies.length === 0) {
    const item = document.createElement('li');
    item.textContent = 'None yet: create one below, or ask an admin to add you.';
    view.companies.append(item);
  }
  for (const form of [view.ticketForm, view.memberForm]) {
    const select = form.elements.namedItem('companyId');
    if (!(select instanceof HTMLSelectElement)) continue;
    select.replaceChildren(...companies.map((company) => new Option(company.name, company.id)));
  }
}

/**
 * @param {string} label
 * @param {() => Promise<void>} action
 */
function button(label, action) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'small';
  b.textContent = label;
  b.addEventListener('click', () => {
    action().catch((err) => showStatus(String(err), 'error'));
  });
  return b;
}

/** @param {Ticket[]} tickets */
function showTickets(tickets) {
  view.tickets.replaceChildren(
    ...tickets.map((ticket) => {
      const row = document.createElement('tr');
      row.dataset['ticketId'] = ticket.id;
      for (const text of [
        ticket.subject,
        ticket.company.name ?? ticket.company.id,
        ticket.createdBy.username ?? ticket.createdBy.id,
      ]) {
        const cell = document.createElement('td');
        cell.textContent = text;
        row.append(cell);
      }
      const status = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge ${ticket.status}`;
      badge.textContent = ticket.status;
      status.append(badge);
      const actions = document.createElement('td');
      actions.className = 'row-actions';
      actions.append(
        button('Resolve', async () => {
          const result = await api('PUT', `/api/tickets/${ticket.id}`, { status: 'resolved' });
          logResponse(`PUT /api/tickets/${ticket.id} (resolve "${ticket.subject}")`, result);
          if (result.ok) await refreshTickets();
        }),
        button('Delete', async () => {
          const result = await api('DELETE', `/api/tickets/${ticket.id}`);
          logResponse(`DELETE /api/tickets/${ticket.id} ("${ticket.subject}")`, result);
          if (result.ok) await refreshTickets();
        }),
      );
      row.append(status, actions);
      return row;
    }),
  );
  view.noTickets.hidden = tickets.length > 0;
}

async function refreshTickets() {
  const result = await api('GET', `/api/tickets?filter=${encodeURIComponent(view.filter.value)}`);
  if (result.ok) showTickets(result.body);
  else showStatus(result.body.error ?? `Could not list tickets (${result.status})`, 'error');
}

async function refreshCompanies() {
  const result = await api('GET', '/api/companies');
  if (result.ok) showCompanies(result.body);
  else showStatus(result.body.error ?? `Could not list companies (${result.status})`, 'error');
}

async function showSignedIn() {
  const session = loadSession();
  if (session === undefined) {
    showSignedOut();
    return;
  }
  view.username.textContent = session.user.username;
  view.email.textContent = session.user.email;
  view.signedOut.hidden = true;
  view.signedIn.hidden = false;
  showStatus('');
  await Promise.all([refreshCompanies(), refreshTickets()]);
}

/**
 * Sends a form to the API and logs the answer.
 *
 * @param {HTMLFormElement} form
 * @param {string} path
 * @param {() => Promise<void>} after
 */
function postForm(form, path, after) {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    (async () => {
      const result = await api('POST', path, formValues(form));
      logResponse(`POST ${path}`, result);
      if (result.ok) {
        form.reset();
        await after();
      }
    })().catch((err) => showStatus(String(err), 'error'));
  });
}

function main() {
  for (const persona of document.querySelectorAll('button[data-email]')) {
    if (!(persona instanceof HTMLButtonElement)) continue;
    persona.addEventListener('click', () => {
      const email = persona.dataset['email'] ?? '';
      signIn({ email, password: DEMO_PASSWORD }).catch((err) => showStatus(String(err), 'error'));
    });
  }
  view.loginForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const { email = '', password = '' } = formValues(view.loginForm);
    signIn({ email, password }).catch((err) => showStatus(String(err), 'error'));
  });
  view.registerForm.addEventListener('submit', (event) => {
    event.preventDefault();
    (async () => {
      const result = await api('POST', '/api/auth/register', formValues(view.registerForm));
      if (!result.ok) {
        showStatus(result.body.error ?? `Sign-up failed (${result.status})`, 'error');
        return;
      }
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(result.body));
      await showSignedIn();
    })().catch((err) => showStatus(String(err), 'error'));
  });
  view.signOut.addEventListener('click', () => {
    sessionStorage.removeItem(SESSION_KEY);
    showSignedOut();
  });
  view.refresh.addEventListener('click', () => {
    refreshTickets().catch((err) => showStatus(String(err), 'error'));
  });
  view.filter.addEventListener('change', () => {
    refreshTickets().catch((err) => showStatus(String(err), 'error'));
  });
  postForm(view.ticketForm, '/api/tickets', refreshTickets);
  postForm(view.memberForm, '/api/companies/members', refreshCompanies);
  postForm(view.companyForm, '/api/companies', refreshCompanies);

  showSignedIn().catch((err) => showStatus(String(err), 'error'));
}

main();
