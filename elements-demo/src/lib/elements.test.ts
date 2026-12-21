import { describe, expect, it } from 'vitest';
import { ELEMENTS, elementUrl } from '@/lib/elements';

describe('elementUrl', () => {
  it('builds the iframe URL with the environment and the theme', () => {
    expect(
      elementUrl({
        embedUrl: 'https://embed.permit.io',
        element: ELEMENTS.auditLogs,
        envId: 'env1',
        tenant: 'default',
        darkMode: true,
      }),
    ).toBe('https://embed.permit.io/elements-demo-audit-logs?envId=env1&darkMode=true');
    expect(
      elementUrl({
        embedUrl: 'http://localhost:3000',
        element: ELEMENTS.userManagement,
        envId: 'e',
        tenant: 'default',
        darkMode: false,
      }),
    ).toBe('http://localhost:3000/elements-demo-user-management?envId=e&darkMode=false');
  });

  it('names the tenant for the Access Request element, which files the request in it', () => {
    expect(
      elementUrl({
        embedUrl: 'https://embed.permit.io',
        element: ELEMENTS.accessRequest,
        envId: 'env1',
        tenant: 'acme corp',
        darkMode: false,
      }),
    ).toBe(
      'https://embed.permit.io/elements-demo-access-request?envId=env1&darkMode=false&tenantKey=acme+corp',
    );
  });
});
