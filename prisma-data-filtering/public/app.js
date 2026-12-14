// The demo page: pick a demo user, and see the deals the API answers for it. The API asks Permit;
// this page only shows its answers. A masked field arrives as null.

/** @typedef {{ key: string; title: string; summary: string }} DemoUser */
/**
 * @typedef {{
 *   id: string;
 *   name: string;
 *   period: string;
 *   price: number | null;
 *   discount: number | null;
 *   account: string;
 *   region: string;
 * }} Deal
 */

const USER_HEADER = 'X-Demo-User';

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
  users: element('users', HTMLDivElement),
  status: element('status', HTMLParagraphElement),
  summary: element('summary', HTMLSpanElement),
  deals: element('deals', HTMLTableElement),
  empty: element('empty', HTMLParagraphElement),
  raw: element('raw', HTMLPreElement),
};

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

/**
 * @param {string} path
 * @param {string | undefined} user
 * @returns {Promise<unknown>}
 */
async function api(path, user) {
  /** @type {Record<string, string>} */
  const headers = user === undefined ? {} : { [USER_HEADER]: user };
  const response = await fetch(path, { headers });
  const body = /** @type {unknown} */ (await response.json());
  if (!response.ok) {
    const message =
      typeof body === 'object' && body !== null && 'error' in body
        ? String(body.error)
        : `HTTP ${response.status}`;
    throw new Error(message);
  }
  return body;
}

/**
 * A table cell with the value, or a "masked" mark when the API sent null.
 *
 * @param {number | null} value
 * @param {(value: number) => string} format
 * @param {string} field
 */
function maskedCell(value, format, field) {
  const cell = document.createElement('td');
  cell.className = 'number';
  if (value === null) {
    const mark = document.createElement('span');
    mark.className = 'masked';
    mark.textContent = 'Masked';
    mark.title = `Permit does not let this user read the ${field} of this deal`;
    cell.append(mark);
  } else {
    cell.textContent = format(value);
  }
  return cell;
}

/** @param {string} text */
function textCell(text) {
  const cell = document.createElement('td');
  cell.textContent = text;
  return cell;
}

/** @param {Deal[]} deals */
function showDeals(deals) {
  const body = view.deals.tBodies[0];
  if (body === undefined) throw new Error('The deals table has no body');
  body.replaceChildren(
    ...deals.map((deal) => {
      const row = document.createElement('tr');
      row.dataset['deal'] = deal.id;
      row.append(
        textCell(deal.name),
        textCell(deal.account),
        textCell(deal.region),
        textCell(deal.period),
        maskedCell(deal.price, (v) => money.format(v), 'price'),
        maskedCell(deal.discount, (v) => `${v}%`, 'discount'),
      );
      return row;
    }),
  );
  const priced = deals.filter((deal) => deal.price !== null).length;
  view.summary.textContent = deals.length === 0 ? '' : `${deals.length} shown, prices on ${priced}`;
  view.deals.hidden = deals.length === 0;
  view.empty.hidden = deals.length !== 0;
}

/** The user picked last: an answer for anyone else arrived late and is dropped. */
let picked = '';

/** @param {string} user */
async function pick(user) {
  picked = user;
  for (const button of view.users.querySelectorAll('button'))
    button.setAttribute('aria-checked', String(button.dataset['user'] === user));
  view.status.textContent = '';
  try {
    const answer = /** @type {{ deals: Deal[] }} */ (await api('/api/deals', user));
    if (user !== picked) return;
    view.raw.textContent = JSON.stringify(answer, null, 2);
    showDeals(answer.deals);
  } catch (error) {
    if (user !== picked) return;
    view.status.textContent = `Could not load the deals: ${String(error)}`;
    view.raw.textContent = '';
    showDeals([]);
    view.empty.hidden = true;
  }
}

async function start() {
  const { users } = /** @type {{ users: DemoUser[] }} */ (await api('/api/users', undefined));
  view.users.replaceChildren(
    ...users.map(({ key, title, summary }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', 'false');
      button.dataset['user'] = key;
      const name = document.createElement('strong');
      name.textContent = title;
      const detail = document.createElement('span');
      detail.textContent = `${key}: ${summary}`;
      button.append(name, detail);
      button.addEventListener('click', () => void pick(key));
      return button;
    }),
  );
  const first = users[0];
  if (first !== undefined) await pick(first.key);
}

start().catch((/** @type {unknown} */ error) => {
  view.status.textContent = `The page could not start: ${String(error)}`;
});
