/**
 * The demo data `src/setup.ts` writes, after the blog post's example: two companies (tenants) with
 * an admin, an agent and a customer each, and two tickets each. The IDs are fixed, so the Permit
 * keys stay the same when MongoDB starts empty again, and setup can run any number of times.
 */
import type { MemberRole } from '#src/policy';

/** Every demo user's password. The demo runs on your machine only. */
export const DEMO_PASSWORD = 'support-desk-demo';

export interface DemoUser {
  id: string;
  username: string;
  email: string;
}

export interface DemoCompany {
  id: string;
  name: string;
  /** The creator, the company's admin. */
  admin: DemoUser;
  members: readonly { user: DemoUser; role: MemberRole }[];
}

export interface DemoTicket {
  id: string;
  company: DemoCompany;
  createdBy: DemoUser;
  subject: string;
  description: string;
  status: 'open' | 'in-progress' | 'resolved';
}

const user = (id: string, username: string, domain: string): DemoUser => ({
  id,
  username,
  email: `${username.split(' ')[0]?.toLowerCase() ?? username}@${domain}`,
});

const sara = user('000000000000000000000a01', 'Sara Admin', 'company-a.example');
const mark = user('000000000000000000000a02', 'Mark Agent', 'company-a.example');
const lisa = user('000000000000000000000a03', 'Lisa Customer', 'company-a.example');
const john = user('000000000000000000000b01', 'John Admin', 'company-b.example');
const emma = user('000000000000000000000b02', 'Emma Agent', 'company-b.example');
const david = user('000000000000000000000b03', 'David Customer', 'company-b.example');

export const DEMO_USERS = [sara, mark, lisa, john, emma, david] as const;

const companyA: DemoCompany = {
  id: '00000000000000000000c0a1',
  name: 'Company A',
  admin: sara,
  members: [
    { user: mark, role: 'agent' },
    { user: lisa, role: 'customer' },
  ],
};
const companyB: DemoCompany = {
  id: '00000000000000000000c0b1',
  name: 'Company B',
  admin: john,
  members: [
    { user: emma, role: 'agent' },
    { user: david, role: 'customer' },
  ],
};

export const DEMO_COMPANIES = [companyA, companyB] as const;

export const DEMO_TICKETS: readonly DemoTicket[] = [
  {
    id: '000000000000000000000101',
    company: companyA,
    createdBy: lisa,
    subject: 'Cannot sign in after the password reset',
    description: 'The reset email arrived, but the new password is rejected.',
    status: 'open',
  },
  {
    id: '000000000000000000000102',
    company: companyA,
    createdBy: mark,
    subject: 'Invoice shows the wrong plan',
    description: 'A customer on the yearly plan was billed monthly.',
    status: 'in-progress',
  },
  {
    id: '000000000000000000000201',
    company: companyB,
    createdBy: david,
    subject: 'CSV export times out',
    description: 'Exporting more than 10,000 rows never finishes.',
    status: 'open',
  },
  {
    id: '000000000000000000000202',
    company: companyB,
    createdBy: emma,
    subject: 'Dark mode setting is not saved',
    description: 'The setting goes back to light mode after each sign-in.',
    status: 'open',
  },
];
