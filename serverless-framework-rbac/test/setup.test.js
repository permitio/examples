import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { tablesFrom } from '#scripts/create-local-tables';
import { abacRules, resourceConfig, userSets } from '#scripts/policy';
import { describeError, setupPermitPolicies, waitForPdp } from '#scripts/setup-permit-policies';

/**
 * A fake of the Permit API parts the setup uses, holding what has been written.
 *
 * @param {{ relationsAsPage?: boolean }} [options] answer the relation list the way permitio 2.7.7
 *   does, as a page rather than an array
 */
function fakeApi({ relationsAsPage = true } = {}) {
  /** @type {Set<string>} */
  const resources = new Set();
  /** @type {Set<string>} */
  const attributes = new Set();
  /** @type {Set<string>} */
  const relations = new Set();
  /** @type {Set<string>} */
  const sets = new Set();
  /** @type {Set<string>} */
  const rules = new Set();
  const keyed = (/** @type {Set<string>} */ keys) => [...keys].map((key) => ({ key }));
  const api = {
    resources: {
      list: vi.fn(async () => keyed(resources)),
      create: vi.fn(async (/** @type {{ key: string }} */ r) => void resources.add(r.key)),
      update: vi.fn(async () => {}),
    },
    resourceAttributes: {
      list: vi.fn(async () => keyed(attributes)),
      create: vi.fn(
        async (/** @type {string} */ _r, /** @type {{ key: string }} */ a) =>
          void attributes.add(a.key),
      ),
      update: vi.fn(async () => {}),
    },
    resourceRelations: {
      list: vi.fn(async () => (relationsAsPage ? { data: keyed(relations) } : keyed(relations))),
      create: vi.fn(
        async (/** @type {string} */ _r, /** @type {{ key: string }} */ rel) =>
          void relations.add(rel.key),
      ),
    },
    resourceRoles: { update: vi.fn(async () => {}) },
    conditionSets: {
      list: vi.fn(async () => keyed(sets)),
      create: vi.fn(async (/** @type {{ key: string }} */ s) => void sets.add(s.key)),
      update: vi.fn(async () => {}),
    },
    conditionSetRules: {
      // Like the API, it ignores the filters when they hold keys, and answers every rule.
      list: vi.fn(async () =>
        [...rules].map((rule) => {
          const [user_set, permission, resource_set] = rule.split('|');
          return { user_set, permission, resource_set };
        }),
      ),
      create: vi.fn(
        async (/** @type {{ user_set: string; permission: string; resource_set: string }} */ r) =>
          void rules.add(`${r.user_set}|${r.permission}|${r.resource_set}`),
      ),
    },
  };
  return /** @type {typeof api & import('#scripts/setup-permit-policies').PolicyApi} */ (
    /** @type {unknown} */ (api)
  );
}

describe('setupPermitPolicies', () => {
  it('creates the whole policy on the first run', async () => {
    const api = fakeApi();
    const log = vi.fn();
    await setupPermitPolicies(api, log);
    expect(api.resources.create).toHaveBeenCalledTimes(Object.keys(resourceConfig).length);
    expect(api.resourceAttributes.create).toHaveBeenCalledWith('__user', {
      key: 'department',
      type: 'string',
      description: expect.any(String),
    });
    expect(api.resourceRelations.create).toHaveBeenCalledWith('Document', {
      key: 'parent',
      name: 'Parent',
      subject_resource: 'Folder',
    });
    expect(api.resourceRoles.update).toHaveBeenCalledWith('Document', 'owner', {
      granted_to: {
        users_with_role: [{ role: 'admin', on_resource: 'Folder', linked_by_relation: 'parent' }],
      },
    });
    expect(api.conditionSets.create).toHaveBeenCalledTimes(userSets.length + 1);
    expect(api.conditionSetRules.create).toHaveBeenCalledTimes(abacRules.length);
    expect(log).toHaveBeenCalledWith(
      'created rule engineering_department_rules may Document:read on departmental_hierarchy',
    );
  });

  it.each([true, false])(
    'creates nothing twice on the next run (relations as a page: %s)',
    async (relationsAsPage) => {
      const api = fakeApi({ relationsAsPage });
      await setupPermitPolicies(api, () => {});
      vi.clearAllMocks();
      await setupPermitPolicies(api, () => {});
      for (const create of [
        api.resources.create,
        api.resourceAttributes.create,
        api.resourceRelations.create,
        api.conditionSets.create,
        api.conditionSetRules.create,
      ]) {
        expect(create).not.toHaveBeenCalled();
      }
      expect(api.resources.update).toHaveBeenCalledTimes(2);
      // An update never sends the key, the type or the resource of a set: the API refuses them.
      expect(api.conditionSets.update).toHaveBeenCalledWith('departmental_hierarchy', {
        name: 'Departmental Hierarchy',
        description: expect.any(String),
        conditions: expect.any(Object),
      });
    },
  );

  it('names the step and the API error when a call fails', async () => {
    const api = fakeApi();
    const error = Object.assign(new Error('Request failed'), {
      response: { status: 422, data: { detail: 'bad condition' } },
    });
    api.conditionSets.create.mockRejectedValueOnce(error);
    await expect(setupPermitPolicies(api, () => {})).rejects.toThrow(
      'create condition set QA_department_rules: Request failed (HTTP 422) {"detail":"bad condition"}',
    );
  });
});

describe('describeError', () => {
  it('describes errors with and without a response', () => {
    expect(describeError(new Error('plain'))).toBe('plain');
    expect(describeError('text')).toBe('text');
  });
});

describe('waitForPdp', () => {
  it('retries until the PDP allows the probe', async () => {
    const check = vi
      .fn()
      .mockRejectedValueOnce(new Error('not ready'))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    await waitForPdp({ check }, { attempts: 5, delayMs: 1 });
    expect(check).toHaveBeenCalledTimes(3);
    expect(check).toHaveBeenLastCalledWith(
      { key: 'setup-probe', attributes: { department: 'QA', classification: 'Admin' } },
      'create',
      { type: 'Document', tenant: 'default', attributes: { department: 'QA' } },
    );
  });

  it('gives up with the reason', async () => {
    const denies = vi.fn().mockResolvedValue(false);
    await expect(waitForPdp({ check: denies }, { attempts: 2, delayMs: 1 })).rejects.toThrow(
      "The PDP hasn't applied the policy after 2 tries: it still denies",
    );
    const fails = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(waitForPdp({ check: fails }, { attempts: 2, delayMs: 1 })).rejects.toThrow(
      'ECONNREFUSED',
    );
  });
});

describe('tablesFrom', () => {
  it("reads serverless.yml's tables through `serverless print`", () => {
    const printed = JSON.parse(
      execFileSync('node_modules/.bin/serverless', ['print', '--format', 'json'], {
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'],
          PERMIT_SDK_TOKEN: 'unused',
          PERMIT_PDP_URL: 'http://unused',
          JWT_SECRET: 'unused',
        },
      }),
    );
    const tables = tablesFrom(printed);
    expect(tables.map((t) => t.TableName).sort()).toEqual([
      'document-manager-folderDocumentsTable-dev',
      'document-manager-usersTable-dev',
    ]);
    const documents = tables.find((t) => t.TableName?.includes('folderDocuments'));
    expect(documents?.KeySchema).toEqual([
      { AttributeName: 'PK', KeyType: 'HASH' },
      { AttributeName: 'SK', KeyType: 'RANGE' },
    ]);
    expect(documents?.GlobalSecondaryIndexes?.[0]?.IndexName).toBe('DocumentIndex');
    expect(documents).not.toHaveProperty('SSESpecification');
  }, 30_000);

  it('skips resources that are not tables', () => {
    expect(
      tablesFrom({ resources: { Resources: { Bucket: { Type: 'AWS::S3::Bucket' } } } }),
    ).toEqual([]);
    expect(tablesFrom({})).toEqual([]);
  });
});
