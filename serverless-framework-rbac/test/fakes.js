// In-memory stand-ins for the two services the functions call: DynamoDB (src/lib/db.js) and
// Permit (src/init_permit.js). The handler tests swap them in with vi.mock.
import { vi } from 'vitest';

/** @typedef {import('#src/lib/db').User} User */
/** @typedef {import('#src/lib/db').Folder} Folder */
/** @typedef {import('#src/lib/db').Document} Document */

export const store = {
  /** @type {Map<string, User>} */
  users: new Map(),
  /** @type {Map<string, Folder | Document>} by `PK|SK` */
  items: new Map(),
  reset() {
    this.users.clear();
    this.items.clear();
  },
};

export const db = {
  createUser: vi.fn(async (/** @type {User} */ user) => {
    if (store.users.has(user.email)) return false;
    store.users.set(user.email, user);
    return true;
  }),
  deleteUser: vi.fn(async (/** @type {string} */ email) => {
    store.users.delete(email);
  }),
  getUser: vi.fn(async (/** @type {string} */ email) => store.users.get(email)),
  putItem: vi.fn(async (/** @type {Folder | Document} */ item) => {
    store.items.set(`${item.PK}|${item.SK}`, item);
  }),
  getFolder: vi.fn(async (/** @type {string} */ id) => store.items.get(`FOLDER#${id}|FOLDER`)),
  getDocument: vi.fn(async (/** @type {string} */ id) =>
    [...store.items.values()].find((item) => item.SK !== 'FOLDER' && item.id === id),
  ),
};

/** The Permit client's calls the functions make. `check` allows nothing until a test says otherwise. */
export const permit = {
  check: vi.fn(
    async (
      /** @type {unknown} */ _user,
      /** @type {string} */ _action,
      /** @type {unknown} */ _resource,
    ) => false,
  ),
  api: {
    users: { sync: vi.fn(async (/** @type {unknown} */ _user) => ({})) },
    resourceInstances: { create: vi.fn(async (/** @type {unknown} */ _instance) => ({})) },
    roleAssignments: { assign: vi.fn(async (/** @type {unknown} */ _assignment) => ({})) },
    relationshipTuples: { create: vi.fn(async (/** @type {unknown} */ _tuple) => ({})) },
  },
};
