/** The Permit Elements setup configures and the app embeds, by page. */
export const ELEMENTS = {
  userManagement: 'elements-demo-user-management',
  auditLogs: 'elements-demo-audit-logs',
  accessRequest: 'elements-demo-access-request',
} as const;

export type ElementKey = (typeof ELEMENTS)[keyof typeof ELEMENTS];

/** The iframe URL of an element: `<embed URL>/<element>?envId=…&darkMode=…`. */
export function elementUrl(
  embedUrl: string,
  element: ElementKey,
  envId: string,
  darkMode: boolean,
): string {
  const query = new URLSearchParams({ envId, darkMode: String(darkMode) });
  return `${embedUrl}/${element}?${query.toString()}`;
}
