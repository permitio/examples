import { z } from 'zod';
import { ELEMENTS, type ElementKey } from '@/lib/elements';
import type { ApiRequest, EnvironmentScope, PermitRestClient } from '@/setup/permit-rest';

type SettingValue = string | number | boolean | null;

/** The body of an Elements config create or update call. */
export interface ElementConfig {
  name: string;
  elements_type: 'user_management' | 'audit_log' | 'approval_flow';
  settings: Record<string, SettingValue>;
  email_notifications: boolean;
  roles_to_levels: Record<string, string[]>;
}

const COLORS = {
  isDarkMode: 0,
  primaryColor: '#7C3AED',
  backgroundColor: '#FFFFFF',
  darkPrimaryColor: '#A78BFA',
  darkBackgroundColor: '#18181B',
};

/** The three Elements of the demo, as the Permit dashboard would create them. */
export const ELEMENT_CONFIGS: Readonly<Record<ElementKey, ElementConfig>> = {
  [ELEMENTS.userManagement]: {
    name: 'Elements demo: User Management',
    elements_type: 'user_management',
    settings: {
      ...COLORS,
      name: 'Elements demo: User Management',
      title: 'Members',
      isShowTitle: 1,
      configureType: 'RBAC',
      isShowUserEmail: 1,
      isShowUserFullName: 1,
      // The form to add a user, and the text of its button.
      isShowUserField: 1,
      actionButtonText: 'Add User',
      multiRoleSupport: 'single',
      emailNotifications: 0,
      webhookNotification: 0,
      webhookUrl: '',
      webhookSecret: '',
      defaultRoleSelected: '',
      resourceTypeSelected: '',
      isShowReason: 1,
      requestedAccessTimeWindow: 1,
      approvalFlowIsShowUserEmail: 1,
      approvalFlowIsShowUserFullName: 1,
      approvalFlowElement: ELEMENTS.accessRequest,
    },
    email_notifications: false,
    // Admins manage editors and viewers; editors manage viewers; viewers only see the members.
    roles_to_levels: { LEVEL_1: ['admin'], LEVEL_2: ['editor'], LEVEL_3: ['viewer'] },
  },
  [ELEMENTS.auditLogs]: {
    name: 'Elements demo: Audit Logs',
    elements_type: 'audit_log',
    settings: {
      ...COLORS,
      name: 'Elements demo: Audit Logs',
      title: 'Audit Logs',
      isShowTitle: 1,
      isShowUserEmail: 1,
      isShowUserFullName: 0,
    },
    email_notifications: false,
    // Only admins read the tenant's audit log.
    roles_to_levels: { LEVEL_1: ['admin'] },
  },
  [ELEMENTS.accessRequest]: {
    name: 'Elements demo: Access Request',
    elements_type: 'approval_flow',
    settings: {
      ...COLORS,
      name: 'Elements demo: Access Request',
      title: 'Access Restricted',
      accessRequestFormTitle: 'Access Restricted',
      messageText: 'Hit the request access button and an admin of your tenant will review it.',
      actionButtonText: 'Request Access',
      isAccessJustification: 1,
      isRequireJustification: 0,
      justificationMessage: '',
      justificationPlaceholder: 'Reason',
      selectedUserManagementElement: ELEMENTS.userManagement,
    },
    email_notifications: false,
    roles_to_levels: {},
  },
};

const configPath = ({ project, environment }: EnvironmentScope) =>
  `/v2/elements/${project}/${environment}/config`;

/** Creates the Elements that do not exist yet and updates those that do. */
export function upsertRequests(
  scope: EnvironmentScope,
  configs: Readonly<Record<ElementKey, ElementConfig>>,
  existing: ReadonlySet<string>,
): ApiRequest[] {
  return Object.entries(configs).map(([key, config]) =>
    existing.has(key)
      ? { method: 'PATCH', path: `${configPath(scope)}/${key}`, body: config }
      : { method: 'POST', path: configPath(scope), body: { key, ...config } },
  );
}

/**
 * The User Management and Access Request elements point at each other by id, which exists only once
 * both are created.
 */
export function linkRequests(
  scope: EnvironmentScope,
  configs: Readonly<Record<ElementKey, ElementConfig>>,
  ids: Readonly<Record<string, string>>,
): ApiRequest[] {
  const userManagementId = ids[ELEMENTS.userManagement];
  const accessRequestId = ids[ELEMENTS.accessRequest];
  if (userManagementId === undefined || accessRequestId === undefined) {
    throw new Error('Permit did not return the ids of the User Management and Access Request');
  }
  const link = (key: ElementKey, settings: Record<string, SettingValue>): ApiRequest => ({
    method: 'PATCH',
    path: `${configPath(scope)}/${key}`,
    body: { ...configs[key], settings: { ...configs[key].settings, ...settings } },
  });
  return [
    link(ELEMENTS.userManagement, { approvalFlowElement: accessRequestId }),
    link(ELEMENTS.accessRequest, { selectedUserManagementElement: userManagementId }),
  ];
}

const listedElement = z.object({ key: z.string() });
const elementList = z
  .union([z.array(listedElement), z.object({ data: z.array(listedElement) })])
  .transform((list) => (Array.isArray(list) ? list : list.data));
const savedElement = z.object({ id: z.string(), key: z.string() });

/** Creates or updates the three Elements, then links User Management and Access Request. */
export async function configureElements(
  client: PermitRestClient,
  scope: EnvironmentScope,
): Promise<void> {
  const listed = await client.send({ method: 'GET', path: `${configPath(scope)}?per_page=100` });
  const existing = new Set(elementList.parse(listed.body).map(({ key }) => key));
  const ids: Record<string, string> = {};
  for (const request of upsertRequests(scope, ELEMENT_CONFIGS, existing)) {
    const { id, key } = savedElement.parse((await client.send(request)).body);
    ids[key] = id;
  }
  await client.sendAll(linkRequests(scope, ELEMENT_CONFIGS, ids));
}
