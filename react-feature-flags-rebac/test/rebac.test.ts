import { describe, expect, it } from 'vitest';
import { isAllowed, rolesOn, seedFacts } from '#e2e/rebac';

/**
 * What the PDP answers for the seed data, spelled out: the policy in setup/policy.ts as a table.
 * The live check against a local Permit gave the same answers (see the README).
 */
const EXPECTED: Record<string, readonly string[]> = {
  'admin@example.com': [
    'Category:finance list-documents',
    'Category:finance create-document',
    'Category:finance manage-members',
    'Category:hr list-documents',
    'Category:hr create-document',
    'Category:hr manage-members',
    'Document:budget_report read',
    'Document:budget_report edit',
    'Document:salary_report read',
    'Document:salary_report edit',
  ],
  'lisa@example.com': [
    'Category:finance list-documents',
    'Category:finance create-document',
    'Document:budget_report read',
    'Document:budget_report edit',
  ],
  'emma@example.com': ['Category:hr list-documents', 'Document:salary_report read'],
  'john@example.com': [],
};

const CHECKS = [
  'Category:finance list-documents',
  'Category:finance create-document',
  'Category:finance manage-members',
  'Category:hr list-documents',
  'Category:hr create-document',
  'Category:hr manage-members',
  'Document:budget_report read',
  'Document:budget_report edit',
  'Document:budget_report delete',
  'Document:salary_report read',
  'Document:salary_report edit',
  'Document:salary_report delete',
];

describe('the ReBAC evaluator over the seed data', () => {
  for (const [user, allowed] of Object.entries(EXPECTED)) {
    it(`allows ${user} exactly ${allowed.length} of the checks`, () => {
      const facts = seedFacts();
      const got = CHECKS.filter((check) => {
        const [resource = '', action = ''] = check.split(' ');
        return isAllowed(facts, user, action, resource);
      });
      expect(got).toEqual(allowed);
    });
  }

  it('derives document roles through the parent tuple only', () => {
    const facts = seedFacts();
    expect([...rolesOn(facts, 'lisa@example.com', 'Document:budget_report')]).toEqual(['Editor']);
    facts.tuples = facts.tuples.filter(({ object }) => object !== 'Document:budget_report');
    expect([...rolesOn(facts, 'lisa@example.com', 'Document:budget_report')]).toEqual([]);
  });

  it('denies in another tenant', () => {
    expect(
      isAllowed(seedFacts(), 'admin@example.com', 'read', 'Document:budget_report', 'acme'),
    ).toBe(false);
  });

  it('lets no role delete a document', () => {
    expect(isAllowed(seedFacts(), 'admin@example.com', 'delete', 'Document:budget_report')).toBe(
      false,
    );
  });
});
