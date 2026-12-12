/**
 * The organizations and members the mock Stytch starts with. The IDs have the shape of a Stytch
 * test project's IDs; the people and companies are made up.
 */

export interface SeedOrganization {
  organization_id: string;
  organization_name: string;
}

export interface SeedMember {
  member_id: string;
  organization_id: string;
  email_address: string;
  name: string;
  /** Stytch gives every member `stytch_member`, so each list starts with it. */
  roles: string[];
}

export const ACME = 'organization-test-0f1c7a52-6a4e-4d3b-9a27-acde00000001';
export const GLOBEX = 'organization-test-0f1c7a52-6a4e-4d3b-9a27-acde00000002';

export const ORGANIZATIONS: readonly SeedOrganization[] = [
  { organization_id: ACME, organization_name: 'Acme Inc' },
  { organization_id: GLOBEX, organization_name: 'Globex' },
];

export const MEMBERS: readonly SeedMember[] = [
  {
    member_id: 'member-test-5e0b9d4a-2c71-4f88-b1d3-acde0000000a',
    organization_id: ACME,
    email_address: 'alice@acme.example',
    name: 'Alice Adams',
    roles: ['stytch_member', 'stytch_admin'],
  },
  {
    member_id: 'member-test-5e0b9d4a-2c71-4f88-b1d3-acde0000000b',
    organization_id: ACME,
    email_address: 'bob@acme.example',
    name: 'Bob Baker',
    roles: ['stytch_member'],
  },
  {
    member_id: 'member-test-5e0b9d4a-2c71-4f88-b1d3-acde0000000c',
    organization_id: ACME,
    email_address: 'carol@acme.example',
    name: 'Carol Chen',
    roles: ['stytch_member', 'editor'],
  },
  {
    member_id: 'member-test-5e0b9d4a-2c71-4f88-b1d3-acde0000000d',
    organization_id: GLOBEX,
    email_address: 'dave@globex.example',
    name: 'Dave Diaz',
    roles: ['stytch_member', 'stytch_admin'],
  },
];
