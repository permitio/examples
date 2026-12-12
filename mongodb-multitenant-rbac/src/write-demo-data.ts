import bcrypt from 'bcryptjs';
import type { Permit } from 'permitio';
import {
  DEMO_COMPANIES,
  DEMO_PASSWORD,
  DEMO_TICKETS,
  DEMO_USERS,
  type DemoUser,
} from '#src/demo-data';
import Company from '#src/models/Company';
import Membership from '#src/models/Membership';
import Ticket from '#src/models/Ticket';
import User from '#src/models/User';
import { DEFAULT_TENANT, TICKET, TICKET_VIEWER } from '#src/policy';
import { type Log, step } from '#src/write-policy';

type Api = Permit['api'];

/** The parts of the Permit SDK's API client the demo data setup uses. Tests replace it. */
export interface DemoApi {
  users: Pick<Api['users'], 'sync' | 'getAssignedRoles' | 'assignRole'>;
  tenants: Pick<Api['tenants'], 'list' | 'create'>;
  resourceInstances: Pick<Api['resourceInstances'], 'list' | 'create'>;
}

/** One role a demo user holds: in a tenant, or on one ticket when `instance` is set. */
interface Assignment {
  user: DemoUser;
  role: string;
  tenant: string;
  instance?: string;
}

/**
 * The role assignments the app itself would have made for the demo data: `viewer` in `default` at
 * sign-up, `viewer` and `admin` for a company's creator, `agent` or `customer` for a member, and
 * `Ticket#viewer` for a ticket's creator.
 */
export function demoAssignments(): Assignment[] {
  const assignments: Assignment[] = DEMO_USERS.map((user) => ({
    user,
    role: 'viewer',
    tenant: DEFAULT_TENANT,
  }));
  for (const company of DEMO_COMPANIES) {
    assignments.push({ user: company.admin, role: 'viewer', tenant: company.id });
    assignments.push({ user: company.admin, role: 'admin', tenant: company.id });
    for (const { user, role } of company.members)
      assignments.push({ user, role, tenant: company.id });
  }
  for (const ticket of DEMO_TICKETS)
    assignments.push({
      user: ticket.createdBy,
      role: TICKET_VIEWER.key,
      tenant: ticket.company.id,
      instance: `${TICKET}:${ticket.id}`,
    });
  return assignments;
}

/** Writes the demo users, companies, memberships and tickets to MongoDB. Safe to run again. */
async function writeMongo(log: Log): Promise<void> {
  const password = await bcrypt.hash(DEMO_PASSWORD, 12);
  let added = 0;
  for (const user of DEMO_USERS) {
    const fields = { username: user.username, email: user.email, password };
    const result = await User.updateOne(
      { _id: user.id },
      { $setOnInsert: fields },
      { upsert: true },
    );
    added += result.upsertedCount;
  }
  for (const company of DEMO_COMPANIES) {
    const fields = { name: company.name, createdBy: company.admin.id };
    const result = await Company.updateOne(
      { _id: company.id },
      { $setOnInsert: fields },
      { upsert: true },
    );
    added += result.upsertedCount;
    const members = [company.admin, ...company.members.map((m) => m.user)];
    for (const member of members) {
      const membership = await Membership.updateOne(
        { user: member.id, company: company.id },
        { $setOnInsert: { createdBy: company.admin.id } },
        { upsert: true },
      );
      added += membership.upsertedCount;
    }
  }
  for (const ticket of DEMO_TICKETS) {
    const fields = {
      subject: ticket.subject,
      description: ticket.description,
      status: ticket.status,
      createdBy: ticket.createdBy.id,
      company: ticket.company.id,
    };
    const result = await Ticket.updateOne(
      { _id: ticket.id },
      { $setOnInsert: fields },
      { upsert: true },
    );
    added += result.upsertedCount;
  }
  log(`MongoDB: ${added} demo documents added, the rest were there already`);
}

/** Writes the demo users, tenants, ticket instances and role assignments to Permit. */
async function writePermit(api: DemoApi, log: Log): Promise<void> {
  for (const user of DEMO_USERS) {
    const [firstName = user.username, ...rest] = user.username.split(' ');
    // Permit write: the user (api.users.sync), created or updated.
    await step(`sync user ${user.email}`, () =>
      api.users.sync({
        key: user.id,
        email: user.email,
        first_name: firstName,
        last_name: rest.join(' '),
      }),
    );
  }
  log(`Permit: synced ${DEMO_USERS.length} users`);

  // Permit read: the tenants (api.tenants.list).
  const tenants = await step('list tenants', () => api.tenants.list({ perPage: 100 }));
  for (const company of DEMO_COMPANIES) {
    if (tenants.some((t) => t.key === company.id)) continue;
    // Permit write: a tenant for the company (api.tenants.create).
    await step(`create tenant ${company.name}`, () =>
      api.tenants.create({ key: company.id, name: company.name }),
    );
    log(`Permit: created tenant ${company.name} (${company.id})`);
  }

  for (const company of DEMO_COMPANIES) {
    // Permit read: the tickets in the company's tenant (api.resourceInstances.list).
    const instances = await step(`list tickets of ${company.name}`, () =>
      api.resourceInstances.list({ resource: TICKET, tenant: company.id, perPage: 100 }),
    );
    for (const ticket of DEMO_TICKETS.filter((t) => t.company === company)) {
      if (instances.some((i) => i.key === ticket.id)) continue;
      // Permit write: the ticket's resource instance (api.resourceInstances.create).
      await step(`create ${TICKET}:${ticket.id}`, () =>
        api.resourceInstances.create({ key: ticket.id, resource: TICKET, tenant: company.id }),
      );
      log(`Permit: created ${TICKET}:${ticket.id} in ${company.name}`);
    }
  }

  let assigned = 0;
  const held = new Map<string, Set<string>>();
  for (const a of demoAssignments()) {
    const scope = `${a.user.id}@${a.tenant}`;
    let roles = held.get(scope);
    if (roles === undefined) {
      // Permit read: the user's roles in the tenant (api.users.getAssignedRoles).
      const current = await step(`list roles of ${a.user.email}`, () =>
        api.users.getAssignedRoles({ user: a.user.id, tenant: a.tenant, perPage: 100 }),
      );
      roles = new Set(current.map((r) => `${r.role}@${r.resource_instance ?? ''}`));
      held.set(scope, roles);
    }
    const id = `${a.role}@${a.instance ?? ''}`;
    if (roles.has(id)) continue;
    // Permit write: a role assignment (api.users.assignRole).
    await step(`give ${a.user.email} ${a.role} on ${a.instance ?? a.tenant}`, () =>
      api.users.assignRole({
        user: a.user.id,
        role: a.role,
        tenant: a.tenant,
        ...(a.instance === undefined ? {} : { resource_instance: a.instance }),
      }),
    );
    roles.add(id);
    assigned += 1;
  }
  log(`Permit: ${assigned} role assignments added, the rest were there already`);
}

/**
 * Writes the demo data to MongoDB and to Permit, as if the users had signed up and used the app.
 * Run it after writePolicy: the roles must exist.
 */
export async function writeDemoData(api: DemoApi, log: Log): Promise<void> {
  await writeMongo(log);
  await writePermit(api, log);
}
