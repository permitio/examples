import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertNoSecrets,
  dataFile,
  encodeKey,
  missingConditionSets,
  policyFiles,
  replaceFolder,
} from '#src/export-files';

describe('encodeKey', () => {
  it.each([
    ['finance_team', 'finance_5fteam'],
    ['__autogen_admin', '_5f_5fautogen_5fadmin'],
    ['product-manager', 'product_2dmanager'],
    ['plain42', 'plain42'],
  ])('spells %s as %s', (key, encoded) => {
    expect(encodeKey(key)).toBe(encoded);
  });
});

describe('policyFiles', () => {
  it('keeps Permit’s modules, sorted by path, each ending in a newline', () => {
    expect(
      policyFiles([
        { id: 'root.rego', raw: 'package permit.root\n' },
        {
          id: 'permit/generated/conditionset/a.rego',
          raw: 'package permit.generated.conditionset',
        },
      ]),
    ).toEqual([
      {
        path: 'permit/generated/conditionset/a.rego',
        content: 'package permit.generated.conditionset\n',
      },
      { path: 'root.rego', content: 'package permit.root\n' },
    ]);
  });

  it('leaves out the PDP’s system modules, which hold its API key', () => {
    const files = policyFiles([
      { id: 'home/permit/opa/basic-authz.rego', raw: '# authz\npackage system.authz\n' },
      { id: 'system.rego', raw: 'package system\n' },
      { id: 'systems.rego', raw: 'package systems\n' },
    ]);
    expect(files.map((f) => f.path)).toEqual(['systems.rego']);
  });

  it.each(['../escape.rego', '/etc/x.rego', 'a//b.rego', 'a/./b.rego', 'notes.txt'])(
    'refuses the module id %s',
    (id) => {
      expect(() => policyFiles([{ id, raw: 'package p\n' }])).toThrow(/is not a relative \.rego/);
    },
  );

  it('refuses a module without a package line', () => {
    expect(() => policyFiles([{ id: 'x.rego', raw: '# nothing\n' }])).toThrow(
      'Module x.rego has no package line',
    );
  });
});

describe('missingConditionSets', () => {
  it('lists the sets whose generated module is absent', () => {
    const files = [{ path: 'permit/generated/conditionset/finance_5fteam.rego', content: '' }];
    expect(missingConditionSets(files, ['finance_team', 'senior_staff'])).toEqual(['senior_staff']);
  });
});

describe('dataFile', () => {
  it('keeps the data Permit sent, with sorted keys and name lists', () => {
    const file = dataFile({
      users: { b: { roles: ['viewer', 'admin'] }, a: {} },
      permit: { root: { allow: false } },
      system: { authz: {} },
      resource_types: { document: { actions: ['update', 'read'], list: [{ z: 1 }, { y: 2 }] } },
    });
    expect(file.path).toBe('data.json');
    expect(JSON.parse(file.content)).toEqual({
      resource_types: { document: { actions: ['read', 'update'], list: [{ z: 1 }, { y: 2 }] } },
      users: { a: {}, b: { roles: ['admin', 'viewer'] } },
    });
    expect(Object.keys(JSON.parse(file.content))).toEqual(['resource_types', 'users']);
    expect(file.content.endsWith('}\n')).toBe(true);
  });
});

describe('assertNoSecrets', () => {
  const KEY = 'test-api-key-not-a-secret';

  it('passes files without a key', () => {
    expect(() => assertNoSecrets([{ path: 'a.rego', content: 'package a' }], KEY)).not.toThrow();
  });

  it.each([KEY, 'permit_key_' + 'Abc'])('stops on a file that holds %s', (secret) => {
    const files = [{ path: 'leak.rego', content: `x := "${secret}"` }];
    expect(() => assertNoSecrets(files, KEY)).toThrow(
      'leak.rego holds a Permit API key; nothing was written',
    );
  });
});

describe('replaceFolder', () => {
  it('replaces everything in the folder with the files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'generated-policy-'));
    await mkdir(join(dir, 'permit/old'), { recursive: true });
    await writeFile(join(dir, 'permit/old/stale.rego'), 'package stale\n');
    await writeFile(join(dir, 'stale.rego'), 'package stale\n');

    await replaceFolder(dir, [
      { path: 'root.rego', content: 'package permit.root\n' },
      { path: 'permit/generated/conditionset/a.rego', content: 'package c\n' },
    ]);

    expect((await readdir(dir, { recursive: true })).toSorted()).toEqual([
      'permit',
      'permit/generated',
      'permit/generated/conditionset',
      'permit/generated/conditionset/a.rego',
      'root.rego',
    ]);
    expect(await readFile(join(dir, 'root.rego'), 'utf8')).toBe('package permit.root\n');
  });

  it('creates the folder when it is missing', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'generated-policy-')), 'new');
    await replaceFolder(dir, [{ path: 'data.json', content: '{}\n' }]);
    expect(await readFile(join(dir, 'data.json'), 'utf8')).toBe('{}\n');
  });
});
