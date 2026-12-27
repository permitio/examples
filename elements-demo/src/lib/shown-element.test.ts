import { describe, expect, it } from 'vitest';
import { ELEMENTS } from '@/lib/elements';
import { PAGE_KEYS } from '@/lib/pages';
import { shownElement } from '@/lib/shown-element';

const inTenant = { tenant: 'default', scope: 'tenant' } as const;
const inDocument = { tenant: 'east', scope: 'document' } as const;

describe('shownElement', () => {
  it('shows another element on each page', () => {
    const shown = PAGE_KEYS.map((page) => shownElement(page, inTenant).element);
    expect(new Set(shown).size).toBe(PAGE_KEYS.length);
  });

  it('names the document of the tenant for access to one document', () => {
    expect(shownElement('userManagement', inDocument)).toEqual({
      element: ELEMENTS.documentMembers,
      resourceInstanceKey: 'east-handbook',
    });
    expect(shownElement('accessRequest', inDocument)).toEqual({
      element: ELEMENTS.documentAccess,
      tenantKey: 'east',
      resourceKey: 'document',
      resourceInstanceKey: 'east-handbook',
    });
  });

  it('names no document for access to the whole tenant', () => {
    expect(shownElement('userManagement', inTenant)).toEqual({ element: ELEMENTS.userManagement });
    expect(shownElement('accessRequest', inTenant)).toEqual({
      element: ELEMENTS.accessRequest,
      tenantKey: 'default',
    });
  });

  it('shows the approval that the server prepared', () => {
    expect(shownElement('operationApproval', inTenant, 'delete-1')).toEqual({
      element: ELEMENTS.operationApproval,
      tenantKey: 'default',
      resourceInstanceKey: 'delete-1',
    });
  });
});
