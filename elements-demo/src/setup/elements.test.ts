import { describe, expect, it } from 'vitest';
import { ELEMENTS } from '@/lib/elements';
import { DOCUMENT_ROLES, ROLES } from '@/lib/personas';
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

  it('has each kind of element', () => {
    const kinds = Object.values(ELEMENT_CONFIGS).map((config) => config.elements_type);
    expect(new Set(kinds)).toEqual(
      new Set([
        'user_management',
        'audit_log',
        'approval_flow',
        'operation_approval',
        'approval_management',
      ]),
    );
  });

  it('manages the roles on a document in the elements for one document', () => {
    const { settings, roles_to_levels: levels } = ELEMENT_CONFIGS[ELEMENTS.documentMembers];
    expect(settings).toMatchObject({ configureType: 'REBAC', resourceTypeSelected: 'document' });
    expect(Object.values(levels).flat()).toEqual(Object.keys(DOCUMENT_ROLES));
  });

  it('lets only admins read the audit log', () => {
    expect(ELEMENT_CONFIGS[ELEMENTS.auditLogs].roles_to_levels).toEqual({ LEVEL_1: ['admin'] });
  });
});

describe('upsertRequests', () => {
  it('creates the elements that do not exist and updates the ones that do', () => {
    const requests = upsertRequests(scope, ELEMENT_CONFIGS, new Set([ELEMENTS.auditLogs]));
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual(
      Object.values(ELEMENTS).map((key) =>
        key === ELEMENTS.auditLogs ? `PATCH ${base}/${key}` : `POST ${base}`,
      ),
    );
    expect(requests[0]?.body).toMatchObject({
      key: ELEMENTS.userManagement,
      elements_type: 'user_management',
    });
  });
});

describe('linkRequests', () => {
  it('points each User Management and its Access Request at each other by id', () => {
    const requests = linkRequests(scope, ELEMENT_CONFIGS, {
      [ELEMENTS.userManagement]: 'um-id',
      [ELEMENTS.accessRequest]: 'ar-id',
      [ELEMENTS.documentMembers]: 'dm-id',
      [ELEMENTS.documentAccess]: 'da-id',
    });
    expect(requests.map(({ path }) => path)).toEqual([
      `${base}/${ELEMENTS.userManagement}`,
      `${base}/${ELEMENTS.accessRequest}`,
      `${base}/${ELEMENTS.documentMembers}`,
      `${base}/${ELEMENTS.documentAccess}`,
    ]);
    expect(requests[0]?.body).toMatchObject({ settings: { approvalFlowElement: 'ar-id' } });
    expect(requests[1]?.body).toMatchObject({
      settings: { selectedUserManagementElement: 'um-id' },
    });
    expect(requests[2]?.body).toMatchObject({ settings: { approvalFlowElement: 'da-id' } });
    expect(requests[3]?.body).toMatchObject({
      settings: { selectedUserManagementElement: 'dm-id' },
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

  it('creates them all in a fresh environment, then links them', async () => {
    const { client, sent } = fakeRestClient(answer({ data: [] }));
    await configureElements(client, scope);
    const creates = Object.values(ELEMENTS).map(() => 'POST');
    expect(sent.map(({ method }) => method)).toEqual([
      'GET',
      ...creates,
      'PATCH',
      'PATCH',
      'PATCH',
      'PATCH',
    ]);
    expect(sent.at(-2)?.body).toMatchObject({
      settings: { approvalFlowElement: `${ELEMENTS.documentAccess}-id` },
    });
  });

  it('only updates on a second run', async () => {
    const listed = Object.values(ELEMENTS).map((key) => ({ id: `${key}-id`, key }));
    const { client, sent } = fakeRestClient(answer(listed));
    await configureElements(client, scope);
    expect(sent.filter(({ method }) => method === 'POST')).toEqual([]);
  });
});
