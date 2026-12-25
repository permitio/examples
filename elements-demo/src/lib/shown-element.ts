import type { ElementOptions } from '@permitio/permit-js';
import { ELEMENTS } from '@/lib/elements';
import type { PageKey } from '@/lib/pages';
import { DOCUMENTS } from '@/lib/personas';
import type { Selection } from '@/lib/selection';

/** Which element a page shows, and for what: the options that this element reads. */
export type ShownElement = Pick<
  ElementOptions,
  'element' | 'tenantKey' | 'resourceKey' | 'resourceInstanceKey'
>;

export function shownElement(
  page: PageKey,
  { tenant, scope }: Pick<Selection, 'tenant' | 'scope'>,
  approvalKey?: string,
): ShownElement {
  const isDocument = scope === 'document';
  const resourceInstanceKey = DOCUMENTS[tenant];
  switch (page) {
    case 'userManagement':
      return isDocument
        ? { element: ELEMENTS.documentMembers, resourceInstanceKey }
        : { element: ELEMENTS.userManagement };
    case 'accessRequest':
      // The tenant is where the element files the request.
      return isDocument
        ? {
            element: ELEMENTS.documentAccess,
            tenantKey: tenant,
            resourceKey: 'document',
            resourceInstanceKey,
          }
        : { element: ELEMENTS.accessRequest, tenantKey: tenant };
    case 'operationApproval':
      // Each operation has an approval of its own, which the app's server prepares.
      return {
        element: ELEMENTS.operationApproval,
        tenantKey: tenant,
        resourceInstanceKey: approvalKey,
      };
    case 'approvalManagement':
      return { element: ELEMENTS.approvalManagement };
    case 'auditLogs':
      return { element: ELEMENTS.auditLogs };
  }
}
