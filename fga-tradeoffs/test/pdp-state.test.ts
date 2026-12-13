import { describe, expect, it, vi } from 'vitest';

import {
  encodeKey,
  missingInPdp,
  PdpNotReadyError,
  ruleSetsInPdp,
  waitForPdp,
} from '#src/pdp-state';

const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

interface OpaState {
  modules: string[];
  rules: Record<string, unknown>;
  userRoles: string[];
}

/** A fake of the PDP's OPA, serving the three reads missingInPdp makes from `state`. */
function fakeOpa(state: OpaState) {
  return vi.fn(async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    if (path.startsWith('/v1/policies/'))
      return state.modules.includes(path.slice('/v1/policies/'.length))
        ? respond(200, { result: {} })
        : respond(404, {});
    if (path === '/v1/data/condition_set_rules/__autogen_user')
      return respond(200, { result: state.rules });
    if (path === '/v1/data/role_assignments')
      return respond(200, {
        result: { 'user:fga_user': { '__tenant:default': state.userRoles } },
      });
    return respond(500, {});
  });
}

const module = (set: string) => `permit/generated/conditionset/${encodeKey(set)}.rego`;
const ready = (): OpaState => ({
  modules: [module('__autogen_user'), module('a')],
  rules: { a: { visit: ['read'] }, b: {} },
  userRoles: ['user'],
});

describe('encodeKey', () => {
  it('spells every character other than a letter or a digit as _ and its hex code', () => {
    expect(encodeKey('non_consealed_visit')).toBe('non_5fconsealed_5fvisit');
    expect(encodeKey('__autogen_user')).toBe('_5f_5fautogen_5fuser');
    expect(encodeKey('a-b.c')).toBe('a_2db_2ec');
  });
});

describe('ruleSetsInPdp', () => {
  it('lists the sets with a rule and skips the empty entries deletes leave', async () => {
    const fetchImpl = fakeOpa({
      ...ready(),
      rules: { z: { visit: ['read'] }, y: {}, a: { x: [] } },
    });
    expect(await ruleSetsInPdp('http://pdp:8181', 'k', fetchImpl)).toEqual(['a', 'z']);
  });

  it('treats a PDP without the user role yet as having no rules', async () => {
    expect(await ruleSetsInPdp('http://pdp:8181', 'k', async () => respond(200, {}))).toEqual([]);
  });
});

describe('missingInPdp', () => {
  it('finds nothing missing once the modules, the rules and the role are there', async () => {
    const fetchImpl = fakeOpa(ready());
    expect(await missingInPdp('http://pdp:8181', 'key-1', ['a'], fetchImpl)).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledWith(new URL(`http://pdp:8181/v1/policies/${module('a')}`), {
      headers: { Authorization: 'Bearer key-1' },
    });
  });

  it('lists each thing the PDP lacks', async () => {
    const fetchImpl = fakeOpa({
      modules: [module('a')],
      rules: { b: { visit: ['read'] } },
      userRoles: [],
    });
    expect(await missingInPdp('http://pdp:8181', 'k', ['a'], fetchImpl)).toEqual([
      `the Rego module ${module('__autogen_user')}`,
      'rules on exactly [a] (it has [b])',
      'the user role of fga_user',
    ]);
  });

  it('counts an extra rule as not ready', async () => {
    const state = ready();
    state.rules['b'] = { visit: ['read'] };
    expect(await missingInPdp('http://pdp:8181', 'k', ['a'], fakeOpa(state))).toEqual([
      'rules on exactly [a] (it has [a, b])',
    ]);
  });

  it('fails on an OPA error other than a missing module', async () => {
    await expect(
      missingInPdp('http://pdp:8181', 'k', [], async () => respond(401, {})),
    ).rejects.toThrow('HTTP 401');
  });
});

describe('waitForPdp', () => {
  const options = { timeoutMs: 50, intervalMs: 1 };

  it('returns once nothing is missing', async () => {
    const state: OpaState = { ...ready(), userRoles: [] };
    const base = fakeOpa(state);
    let calls = 0;
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      if (++calls > 4) state.userRoles = ['user'];
      return base(input);
    });
    await waitForPdp('http://pdp:8181', 'k', ['a'], options, fetchImpl);
    expect(calls).toBe(8);
  });

  it('gives up naming what is missing', async () => {
    const fetchImpl = fakeOpa({ ...ready(), userRoles: [] });
    await expect(waitForPdp('http://pdp:8181', 'k', ['a'], options, fetchImpl)).rejects.toThrow(
      new PdpNotReadyError(
        'The PDP was not ready within 0.05 s: it lacks the user role of fga_user. Check that ' +
          'setup ran against the environment of PERMIT_API_KEY.',
      ),
    );
  });

  it('keeps trying through OPA errors and reports the last one', async () => {
    await expect(
      waitForPdp('http://pdp:8181', 'k', ['a'], options, async () => respond(401, {})),
    ).rejects.toThrow('HTTP 401');
  });
});
