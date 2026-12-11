import { describe, expect, it } from 'vitest';
import { ELEMENTS, elementUrl } from '@/lib/elements';

describe('elementUrl', () => {
  it('builds the iframe URL with the environment and the theme', () => {
    expect(elementUrl('https://embed.permit.io', ELEMENTS.auditLogs, 'env1', true)).toBe(
      'https://embed.permit.io/elements-demo-audit-logs?envId=env1&darkMode=true',
    );
    expect(elementUrl('http://localhost:3000/embed', ELEMENTS.userManagement, 'e', false)).toBe(
      'http://localhost:3000/embed/elements-demo-user-management?envId=e&darkMode=false',
    );
  });
});
