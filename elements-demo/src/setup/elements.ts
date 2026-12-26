import { z } from 'zod';
import { ELEMENTS, type ElementKey } from '@/lib/elements';
import type { ApiRequest, EnvironmentScope, PermitRestClient } from '@/setup/permit-rest';

type SettingValue = string | number | boolean | null;

/** The body of an Elements config create or update call. */
export interface ElementConfig {
  name: string;
  elements_type:
    | 'user_management'
    | 'audit_log'
    | 'approval_flow'
    | 'operation_approval'
    | 'approval_management';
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

const USER_MANAGEMENT = {
  ...COLORS,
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
};

const ACCESS_REQUEST = {
  ...COLORS,
  title: 'Access Restricted',
  accessRequestFormTitle: 'Access Restricted',
  messageText: 'Hit the request access button and an admin of your tenant will review it.',
  actionButtonText: 'Request Access',
  isAccessJustification: 1,
  isRequireJustification: 0,
  justificationMessage: '',
  justificationPlaceholder: 'Reason',
};

/** The Elements of the demo, as the Permit dashboard would create them. */
export const ELEMENT_CONFIGS: Readonly<Record<ElementKey, ElementConfig>> = {
  [ELEMENTS.userManagement]: {
    name: 'Elements demo: User Management',
    elements_type: 'user_management',
    settings: {
      ...USER_MANAGEMENT,
      name: 'Elements demo: User Management',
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
      ...ACCESS_REQUEST,
      name: 'Elements demo: Access Request',
      selectedUserManagementElement: ELEMENTS.userManagement,
    },
    email_notifications: false,
    roles_to_levels: {},
  },
  // The same two for one document: they manage the roles on a resource instance.
  [ELEMENTS.documentMembers]: {
    name: 'Elements demo: Document Members',
    elements_type: 'user_management',
    settings: {
      ...USER_MANAGEMENT,
      name: 'Elements demo: Document Members',
      title: 'Members of the document',
      configureType: 'REBAC',
      resourceTypeSelected: 'document',
      approvalFlowElement: ELEMENTS.documentAccess,
    },
    email_notifications: false,
    // Owners of the document manage its contributors.
    roles_to_levels: { LEVEL_1: ['owner'], LEVEL_3: ['contributor'] },
  },
  [ELEMENTS.documentAccess]: {
    name: 'Elements demo: Document Access',
    elements_type: 'approval_flow',
    settings: {
      ...ACCESS_REQUEST,
      name: 'Elements demo: Document Access',
      messageText: 'Hit the request access button and the owner of the document will review it.',
      selectedUserManagementElement: ELEMENTS.documentMembers,
    },
    email_notifications: false,
    roles_to_levels: {},
  },
  // Permit adds the `_Reviewer_` and `_Approved_` roles to `document` with this element.
  [ELEMENTS.operationApproval]: {
    name: 'Elements demo: Operation Approval',
    elements_type: 'operation_approval',
    settings: {
      ...COLORS,
      name: 'Elements demo: Operation Approval',
      title: 'Approval Required',
      resource: 'document',
      messageText: 'Deleting this document needs the approval of an admin of your tenant.',
      actionButtonText: 'Request Approval',
      isRequireJustification: 1,
      justificationPlaceholder: 'Reason',
      emailNotifications: 0,
      webhookNotification: 0,
    },
    email_notifications: false,
    roles_to_levels: {},
  },
  [ELEMENTS.approvalManagement]: {
    name: 'Elements demo: Approval Management',
    elements_type: 'approval_management',
    settings: {
      ...COLORS,
      name: 'Elements demo: Approval Management',
      title: 'Approval Management',
      isShowDate: 1,
      isShowReason: 1,
      isShowUserEmail: 1,
      secondaryColor: '#E5484D',
      darkSecondaryColor: '#E5484D',
    },
    email_notifications: false,
    roles_to_levels: {},
  },
};

/** Each User Management element, with the Access Request element whose requests it shows. */
const LINKED = [
  [ELEMENTS.userManagement, ELEMENTS.accessRequest],
  [ELEMENTS.documentMembers, ELEMENTS.documentAccess],
] as const;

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
 * A User Management element shows the requests of its Access Request element. They point at each
 * other by id, which exists only once both are created.
 */
export function linkRequests(
  scope: EnvironmentScope,
  configs: Readonly<Record<ElementKey, ElementConfig>>,
  ids: Readonly<Record<string, string>>,
): ApiRequest[] {
  const link = (key: ElementKey, settings: Record<string, SettingValue>): ApiRequest => ({
    method: 'PATCH',
    path: `${configPath(scope)}/${key}`,
    body: { ...configs[key], settings: { ...configs[key].settings, ...settings } },
  });
  return LINKED.flatMap(([members, request]) => {
    const membersId = ids[members];
    const requestId = ids[request];
    if (membersId === undefined || requestId === undefined) {
      throw new Error(`Permit did not return the ids of ${members} and ${request}`);
    }
    return [
      link(members, { approvalFlowElement: requestId }),
      link(request, { selectedUserManagementElement: membersId }),
    ];
  });
}

const listedElement = z.object({ key: z.string() });
const elementList = z
  .union([z.array(listedElement), z.object({ data: z.array(listedElement) })])
  .transform((list) => (Array.isArray(list) ? list : list.data));
const savedElement = z.object({ id: z.string(), key: z.string() });

/** Creates or updates the Elements, then links each User Management with its Access Request. */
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
