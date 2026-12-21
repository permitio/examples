/** The Permit Elements setup configures and the app embeds, by page. */
export const ELEMENTS = {
  userManagement: 'elements-demo-user-management',
  auditLogs: 'elements-demo-audit-logs',
  accessRequest: 'elements-demo-access-request',
} as const;

export type ElementKey = (typeof ELEMENTS)[keyof typeof ELEMENTS];

export interface ElementFrame {
  embedUrl: string;
  element: ElementKey;
  envId: string;
  tenant: string;
  darkMode: boolean;
}

/**
 * The iframe URL of an element: `<embed URL>/<element>?envId=…&darkMode=…`. The Access Request
 * element also takes `tenantKey`, the tenant it files the request in, as the dashboard's Generate
 * Code dialog adds it.
 */
export function elementUrl({ embedUrl, element, envId, tenant, darkMode }: ElementFrame): string {
  const query = new URLSearchParams({ envId, darkMode: String(darkMode) });
  if (element === ELEMENTS.accessRequest) query.set('tenantKey', tenant);
  return `${embedUrl}/${element}?${query.toString()}`;
}
