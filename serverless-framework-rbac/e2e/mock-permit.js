// A stand-in for Permit in the end-to-end test, so CI needs no Permit account. It serves the PDP's
// check (/allowed), the API key scope, and the facts the functions write (users, resource
// instances, role assignments, relationship tuples), and decides each check from
// scripts/policy.js: roles on the instance, roles derived through the `parent` folder, and the
// ABAC rules. Anything else gets a 404 and a line on stderr, so a new SDK call fails the test.
import { createServer } from 'node:http';
import {
  abacRules,
  departmentalHierarchy,
  parentRelation,
  resourceConfig,
  roleDerivations,
  userSets,
} from '#scripts/policy';
import { PORTS } from '#e2e/fixture';

/** @typedef {import('node:http').IncomingMessage} IncomingMessage */
/** @typedef {import('node:http').ServerResponse} ServerResponse */
/** @typedef {Record<string, unknown>} Json */
/** @typedef {import('#scripts/policy').ConditionSetDefinition} ConditionSetDefinition */

const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-project', environment_id: 'e2e-env' };
const FACTS = `/v2/facts/${SCOPE.project_id}/${SCOPE.environment_id}`;

/** @type {Map<string, Json>} user key → attributes */
const users = new Map();
/** @type {Map<string, Json>} `Type:key` → attributes */
const instances = new Map();
/** @type {Set<string>} `user|role|Type:key` */
const assignments = new Set();
/** @type {Map<string, string>} child `Type:key` → parent `Type:key` */
const parents = new Map();

/**
 * @param {unknown} value
 * @returns {value is Json}
 */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {Json} scope `{ user: {...}, resource: {...} }`
 * @param {string} path such as `user.department`
 * @returns {unknown}
 */
function lookup(scope, path) {
  const [head, key] = path.split('.');
  const object = head === undefined ? undefined : scope[head];
  return isObject(object) && key !== undefined ? object[key] : undefined;
}

/**
 * Whether every condition of a user set or resource set holds. The example's sets only use
 * `equals`, against a value or a `ref` to another attribute.
 *
 * @param {ConditionSetDefinition} set
 * @param {Json} scope
 * @returns {boolean}
 */
function matches(set, scope) {
  return set.conditions.allOf.every((group) =>
    group.allOf.every((condition) =>
      Object.entries(condition).every(([path, { equals }]) => {
        const expected = typeof equals === 'string' ? equals : lookup(scope, equals.ref);
        return expected !== undefined && lookup(scope, path) === expected;
      }),
    ),
  );
}

/**
 * The user's roles on one instance: assigned directly, or derived from a role on its parent.
 *
 * @param {string} user
 * @param {string} instance `Type:key`
 * @returns {string[]}
 */
function rolesOn(user, instance) {
  const roles = [];
  for (const assignment of assignments) {
    const [who, role, on] = assignment.split('|');
    if (who === user && on === instance && role !== undefined) roles.push(role);
  }
  const parent = parents.get(instance);
  if (instance.startsWith(`${parentRelation.resource}:`) && parent !== undefined) {
    const parentRoles = rolesOn(user, parent);
    for (const { documentRole, folderRole } of roleDerivations) {
      if (parentRoles.includes(folderRole)) roles.push(documentRole);
    }
  }
  return roles;
}

/**
 * Answers one check the way a PDP running the example's policy would.
 *
 * @param {unknown} input
 * @returns {boolean}
 */
function decide(input) {
  if (!isObject(input) || !isObject(input['user']) || !isObject(input['resource'])) {
    throw new Error('A check needs user, action and resource');
  }
  const { key: user, attributes: userAttributes } = input['user'];
  const { type, key, attributes: resourceAttributes } = input['resource'];
  const action = input['action'];
  if (typeof user !== 'string' || typeof type !== 'string' || typeof action !== 'string') {
    return false;
  }
  if (type !== 'Document' && type !== 'Folder') return false;
  const instance = typeof key === 'string' ? `${type}:${key}` : undefined;

  if (instance !== undefined) {
    const permissions = rolesOn(user, instance).flatMap(
      (role) => resourceConfig[type].roles[role]?.permissions ?? [],
    );
    if (permissions.some((permission) => permission === action)) return true;
  }

  const scope = {
    user: { ...users.get(user), ...(isObject(userAttributes) ? userAttributes : {}) },
    resource: {
      ...(instance === undefined ? {} : instances.get(instance)),
      ...(isObject(resourceAttributes) ? resourceAttributes : {}),
    },
  };
  return abacRules.some((rule) => {
    const userSet = userSets.find((set) => set.key === rule.user_set);
    return (
      rule.permission === `${type}:${action}` &&
      rule.resource_set === departmentalHierarchy.key &&
      userSet !== undefined &&
      matches(userSet, scope) &&
      matches(departmentalHierarchy, scope)
    );
  });
}

/**
 * @param {IncomingMessage} req
 * @returns {Promise<unknown>}
 */
async function body(req) {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text === '' ? undefined : JSON.parse(text);
}

/**
 * @param {ServerResponse} res
 * @param {number} status
 * @param {unknown} payload
 */
function send(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

/**
 * @param {IncomingMessage} req
 * @param {ServerResponse} res
 */
async function route(req, res) {
  const path = new URL(req.url ?? '/', 'http://mock').pathname;
  const call = `${req.method} ${path}`;
  if (call === 'GET /healthy') return send(res, 200, { status: 'ok' });
  if (!/^Bearer \S+$/.test(req.headers.authorization ?? '')) {
    return send(res, 401, { error: 'Send the API key as Authorization: Bearer <key>' });
  }
  if (call === 'GET /v2/api-key/scope') return send(res, 200, SCOPE);
  if (call === 'POST /allowed') return send(res, 200, { allow: decide(await body(req)) });

  const fields = await body(req);
  if (!isObject(fields)) return send(res, 400, { error: `${call} needs a JSON body` });
  const user = new RegExp(`^${FACTS}/users/([^/]+)$`).exec(path)?.[1];
  if (req.method === 'PUT' && user !== undefined) {
    const key = decodeURIComponent(user);
    const created = !users.has(key);
    users.set(key, isObject(fields['attributes']) ? fields['attributes'] : {});
    return send(res, created ? 201 : 200, { ...fields, key, id: key });
  }
  if (call === `POST ${FACTS}/resource_instances`) {
    const { resource, key, attributes } = fields;
    instances.set(`${String(resource)}:${String(key)}`, isObject(attributes) ? attributes : {});
    return send(res, 201, { ...fields, id: key });
  }
  if (call === `POST ${FACTS}/role_assignments`) {
    const { user: who, role, resource_instance: instance } = fields;
    assignments.add(`${String(who)}|${String(role)}|${String(instance)}`);
    return send(res, 201, fields);
  }
  if (call === `POST ${FACTS}/relationship_tuples`) {
    const { subject, relation, object } = fields;
    if (relation !== parentRelation.key) return send(res, 400, { error: 'Unknown relation' });
    parents.set(String(object), String(subject));
    return send(res, 201, fields);
  }

  console.error(`mock-permit: no stand-in for ${call}`);
  return send(res, 404, { error: `The mock has no ${call}` });
}

createServer((req, res) => {
  route(req, res).catch((/** @type {unknown} */ error) => {
    console.error('mock-permit:', error);
    send(res, 400, { error: String(error) });
  });
}).listen(PORTS.permit, '127.0.0.1', () => {
  console.log(`mock-permit listening on port ${PORTS.permit}`);
});
