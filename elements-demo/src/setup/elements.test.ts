import { describe, expect, it } from 'vitest';
import { ELEMENTS } from '@/lib/elements';
import { ROLES } from '@/lib/personas';
import { configureElements, ELEMENT_CONFIGS, linkRequests, upsertRequests } from '@/setup/elements';
import type { ApiRequest } from '@/setup/permit-rest';
import { fakeRestClient } from '@/test/fake-rest';

const scope = { project: 'p1', environment: 'e1' };
const base = '/v2/elements/p1/e1/config';

describe('ELEMENT_CONFIGS', () => {
  it('puts every role in a User Management permission level', () => {
    const levels = Object.values(ELEMENT_CONFIGS[ELEMENTS.userManagement].roles_to_levels).flat();
    expect(levels.toSorted()).toEqual([...ROLES].toSorted());
  });

  it('gives User Management its form to add a user', () => {
    expect(ELEMENT_CONFIGS[ELEMENTS.userManagement].settings).toMatchObject({
      isShowUserField: 1,
      actionButtonText: 'Add User',
    });
  });

  it('lets only admins read the audit log', () => {
    expect(ELEMENT_CONFIGS[ELEMENTS.auditLogs].roles_to_levels).toEqual({ LEVEL_1: ['admin'] });
  });
});

describe('upsertRequests', () => {
  it('creates the elements that do not exist and updates the ones that do', () => {
    const requests = upsertRequests(scope, ELEMENT_CONFIGS, new Set([ELEMENTS.auditLogs]));
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      `POST ${base}`,
      `PATCH ${base}/${ELEMENTS.auditLogs}`,
      `POST ${base}`,
    ]);
    expect(requests[0]?.body).toMatchObject({
      key: ELEMENTS.userManagement,
      elements_type: 'user_management',
    });
  });
});

describe('linkRequests', () => {
  it('points User Management and Access Request at each other by id', () => {
    const requests = linkRequests(scope, ELEMENT_CONFIGS, {
      [ELEMENTS.userManagement]: 'um-id',
      [ELEMENTS.accessRequest]: 'ar-id',
    });
    expect(requests.map(({ path }) => path)).toEqual([
      `${base}/${ELEMENTS.userManagement}`,
      `${base}/${ELEMENTS.accessRequest}`,
    ]);
    expect(requests[0]?.body).toMatchObject({ settings: { approvalFlowElement: 'ar-id' } });
    expect(requests[1]?.body).toMatchObject({
      settings: { selectedUserManagementElement: 'um-id' },
    });
  });

  it('fails when Permit did not return both ids', () => {
    expect(() => linkRequests(scope, ELEMENT_CONFIGS, { [ELEMENTS.userManagement]: 'um' })).toThrow(
      'did not return the ids',
    );
  });
});

describe('configureElements', () => {
  const answer = (existing: unknown) => (request: ApiRequest) => {
    if (request.method === 'GET') return { status: 200, body: existing };
    const body = request.body as { key?: string };
    const key = body.key ?? request.path.split('/').at(-1) ?? '';
    return { status: 200, body: { id: `${key}-id`, key } };
  };

  it('creates all three in a fresh environment, then links them', async () => {
    const { client, sent } = fakeRestClient(answer({ data: [] }));
    await configureElements(client, scope);
    expect(sent.map(({ method }) => method)).toEqual([
      'GET',
      'POST',
      'POST',
      'POST',
      'PATCH',
      'PATCH',
    ]);
    expect(sent.at(-2)?.body).toMatchObject({
      settings: { approvalFlowElement: `${ELEMENTS.accessRequest}-id` },
    });
  });

  it('only updates on a second run', async () => {
    const listed = Object.values(ELEMENTS).map((key) => ({ id: `${key}-id`, key }));
    const { client, sent } = fakeRestClient(answer(listed));
    await configureElements(client, scope);
    expect(sent.filter(({ method }) => method === 'POST')).toEqual([]);
  });
});
