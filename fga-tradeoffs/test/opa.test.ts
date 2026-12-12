import { describe, expect, it, vi } from 'vitest';

import { loadCustomRego, readCustomRego } from '#src/opa';

const respond = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

describe('readCustomRego', () => {
  it('reads the two versions of the custom module', async () => {
    expect(await readCustomRego('custom')).toContain('allowed_visit_diagnoses');
    const reset = await readCustomRego('reset');
    expect(reset).toContain('package permit.custom');
    expect(reset).toContain('default allow := false');
  });
});

describe('loadCustomRego', () => {
  it('PUTs the module to custom/root.rego with the API key', async () => {
    const fetchImpl = vi.fn(async () => respond(200, {}));
    await loadCustomRego('http://pdp:8181', 'key-1', 'package permit.custom', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL('http://pdp:8181/v1/policies/custom/root.rego'),
      {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain', Authorization: 'Bearer key-1' },
        body: 'package permit.custom',
      },
    );
  });

  it("fails with OPA's status and message, and not the key", async () => {
    const fetchImpl = async () => respond(400, 'rego_parse_error');
    const failure = loadCustomRego('http://pdp:8181', 'key-1', 'bad', fetchImpl);
    await expect(failure).rejects.toThrow('HTTP 400 rego_parse_error');
    await expect(failure).rejects.not.toThrow('key-1');
  });
});
