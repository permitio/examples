// The dashboard: reads /api/members and /api/deliveries every few seconds and renders them. Every
// value goes into the page as text, never as HTML.

const REFRESH_MS = 3000;

/**
 * @typedef {{
 *   user: string;
 *   email: string;
 *   name: string;
 *   tenant: string;
 *   tenantName: string;
 *   roles: string[];
 *   decisions: Record<string, boolean>;
 * }} MemberRow
 *
 * @typedef {{ at: string; type: string; subject: string; outcome: string; ok: boolean }} Delivery
 */

/**
 * @param {string} id
 * @returns {HTMLElement}
 */
function byId(id) {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`The page has no #${id}`);
  return found;
}

/**
 * @param {string} tag
 * @param {string} text
 * @param {string} [className]
 */
function el(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className !== undefined) node.className = className;
  return node;
}

/** @param {string} path */
async function getJson(path) {
  const res = await fetch(path, { headers: { accept: 'application/json' } });
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return body;
}

/** @param {{ actions: string[]; members: MemberRow[] }} data */
function renderMembers({ actions, members }) {
  const table = byId('members');
  const body = table.querySelector('tbody');
  if (body === null) return;
  body.replaceChildren(
    ...members.map((m) => {
      const row = document.createElement('tr');
      row.dataset['user'] = m.user;
      const who = document.createElement('td');
      who.append(el('div', m.name || m.email, 'name'), el('div', m.email, 'muted'));
      const roles = document.createElement('td');
      roles.append(...m.roles.map((r) => el('span', r, 'role')));
      row.append(who, el('td', m.tenantName), roles);
      for (const action of actions) {
        const allowed = m.decisions[action] === true;
        const cell = document.createElement('td');
        cell.dataset['action'] = action;
        cell.append(el('span', allowed ? 'Allowed' : 'Denied', allowed ? 'allow' : 'deny'));
        row.append(cell);
      }
      return row;
    }),
  );
  table.hidden = members.length === 0;
  byId('no-members').hidden = members.length > 0;
}

/** @param {Delivery[]} deliveries */
function renderDeliveries(deliveries) {
  const list = byId('deliveries');
  list.replaceChildren(
    ...deliveries.map((d) => {
      const item = document.createElement('li');
      item.className = d.ok ? 'ok' : 'failed';
      const time = el('time', new Date(d.at).toLocaleTimeString());
      time.setAttribute('datetime', d.at);
      item.append(time, el('code', d.type), el('span', d.outcome, 'outcome'));
      return item;
    }),
  );
  list.hidden = deliveries.length === 0;
  byId('no-deliveries').hidden = deliveries.length > 0;
}

async function refresh() {
  const status = byId('status');
  try {
    const [members, deliveries] = await Promise.all([
      getJson('/api/members'),
      getJson('/api/deliveries'),
    ]);
    renderMembers(members);
    renderDeliveries(deliveries);
    status.textContent = '';
    status.className = '';
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    status.textContent = `Could not load the dashboard: ${reason}`;
    status.className = 'error';
  }
}

void refresh();
setInterval(refresh, REFRESH_MS);
