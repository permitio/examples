import { describe, expect, it } from 'vitest';

import { type Approach, APPROACHES, findApproach, runApproach } from '#src/approaches';
import { loadDataset } from '#src/data';
import { fakeApi, fakeEnforcer } from '#test/fakes';

const data = loadDataset();
const SHARED = ['advertised_practitioner', 'non_consealed_diagnosis', 'non_consealed_visit'];

function approach(id: string): Approach {
  const found = findApproach(id);
  if (!found) throw new Error(`no approach ${id}`);
  return found;
}

describe('APPROACHES', () => {
  it("lists the post's order: the three tradeoffs, then foreign keys", () => {
    expect(APPROACHES.map((a) => a.id)).toEqual(['flat', 'custom-rego', 'graph', 'foreign-key']);
  });

  it('loads the custom Rego only for the custom Rego approach', () => {
    expect(APPROACHES.map((a) => a.customRego)).toEqual(['reset', 'custom', 'reset', 'reset']);
  });

  it('expects the allowed_visit rule only for the foreign-key approach', () => {
    expect(approach('flat').ruleSets).toEqual(SHARED);
    expect(approach('foreign-key').ruleSets).toEqual([...SHARED, 'allowed_visit']);
  });

  it('finds nothing for an unknown id', () => {
    expect(findApproach('nope')).toBeUndefined();
  });
});

describe('runApproach', () => {
  function context() {
    const steps: string[] = [];
    const fake = fakeApi({ instances: { diagnosis: [{ key: 'old' }] } });
    const permit = fakeEnforcer({
      check: async () => {
        steps.push('check');
        return true;
      },
    });
    let clock = 1_000;
    return {
      steps,
      fake,
      ctx: {
        api: fake.api,
        permit,
        data,
        opaUrl: 'http://pdp:8181',
        apiKey: 'k',
        loadRego: async (name: string) => {
          steps.push(`rego ${name} after ${fake.calls.length} API calls`);
        },
        waitForPdp: async (expected: readonly string[]) => {
          steps.push(`wait ${expected.join(',')}`);
        },
        now: () => (clock += 100),
      },
    };
  }

  it('clears, loads the Rego, syncs, waits for the PDP, then checks', async () => {
    const { steps, fake, ctx } = context();
    const result = await runApproach(ctx, approach('foreign-key'));
    const methods = fake.calls.map((c) => c.method);
    // The clean-up comes first: one list per resource type, the delete, then the rule lookup.
    expect(methods.indexOf('resourceInstances.delete')).toBeLessThan(methods.indexOf('users.sync'));
    expect(methods.at(-1)).toBe('conditionSetRules.create');
    expect(steps[0]).toBe(`rego reset after ${methods.indexOf('users.assignRole') + 1} API calls`);
    expect(steps[1]).toBe(`wait ${[...SHARED, 'allowed_visit'].join(',')}`);
    expect(steps.slice(2)).toEqual(Array(6).fill('check'));
    expect(result).toMatchObject({
      id: 'foreign-key',
      clearWrites: 1,
      syncWrites: 11,
      pdpRequests: 6,
      syncMs: 100,
      checkMs: 100,
    });
    expect(result.decisions.map((d) => d.allowed)).toEqual(Array(6).fill(true));
  });

  it('loads custom.rego for the custom Rego approach', async () => {
    const { steps, ctx } = context();
    await runApproach(ctx, approach('custom-rego'));
    expect(steps[0]).toMatch(/^rego custom /);
    expect(steps[1]).toBe(`wait ${SHARED.join(',')}`);
  });

  it('stops before checking when the PDP never gets the rules', async () => {
    const { steps, ctx } = context();
    const failing = {
      ...ctx,
      waitForPdp: async () => {
        throw new Error('PDP not ready');
      },
    };
    await expect(runApproach(failing, approach('flat'))).rejects.toThrow('PDP not ready');
    expect(steps).not.toContain('check');
  });
});
