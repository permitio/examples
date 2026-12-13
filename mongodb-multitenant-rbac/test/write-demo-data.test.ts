import bcrypt from 'bcryptjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_COMPANIES, DEMO_PASSWORD, DEMO_TICKETS, DEMO_USERS } from '#src/demo-data';
import Company from '#src/models/Company';
import Membership from '#src/models/Membership';
import Ticket from '#src/models/Ticket';
import User from '#src/models/User';
import { type DemoApi, demoAssignments, writeDemoData } from '#src/write-demo-data';
import { fake } from '#test/fake-permit';
import { useTestDatabase } from '#test/mongo';

useTestDatabase('demo');

const api = () => fake.permit.api as unknown as DemoApi;

beforeEach(() => {
  fake.reset();
});

describe('writeDemoData', () => {
  it('writes the demo companies, users and tickets to MongoDB and Permit', async () => {
    const log = vi.fn();
    await writeDemoData(api(), log);

    expect(await User.countDocuments()).toBe(DEMO_USERS.length);
    expect(await Company.countDocuments()).toBe(DEMO_COMPANIES.length);
    expect(await Membership.countDocuments()).toBe(6);
    expect(await Ticket.countDocuments()).toBe(DEMO_TICKETS.length);
    const sara = await User.findById(DEMO_USERS[0].id).select('+password');
    expect(await bcrypt.compare(DEMO_PASSWORD, sara?.password ?? '')).toBe(true);

    expect([...fake.model.users.keys()]).toEqual(DEMO_USERS.map((u) => u.id));
    for (const company of DEMO_COMPANIES)
      expect(fake.model.tenants.get(company.id)).toBe(company.name);
    expect(fake.model.instances.size).toBe(DEMO_TICKETS.length);
    expect(fake.model.assignments).toHaveLength(demoAssignments().length);
    expect(log.mock.calls.map(([line]) => line)).toContain(
      'Permit: 18 role assignments added, the rest were there already',
    );
  });

  it('changes nothing when run again', async () => {
    await writeDemoData(api(), () => undefined);
    const before = structuredClone(fake.model.assignments);
    const log = vi.fn();
    await writeDemoData(api(), log);

    expect(fake.model.assignments).toEqual(before);
    expect(fake.permit.api.tenants.create).toHaveBeenCalledTimes(2);
    expect(fake.permit.api.resourceInstances.create).toHaveBeenCalledTimes(DEMO_TICKETS.length);
    expect(await User.countDocuments()).toBe(DEMO_USERS.length);
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      'MongoDB: 0 demo documents added, the rest were there already',
      'Permit: synced 6 users',
      'Permit: 0 role assignments added, the rest were there already',
    ]);
  });

  it('leaves a ticket changed in the app as it is', async () => {
    await writeDemoData(api(), () => undefined);
    await Ticket.updateOne({ _id: DEMO_TICKETS[0]?.id }, { status: 'resolved' });
    await writeDemoData(api(), () => undefined);
    expect((await Ticket.findById(DEMO_TICKETS[0]?.id))?.status).toBe('resolved');
  });

  it('gives every user viewer in default and each creator Ticket#viewer on its ticket', () => {
    const assignments = demoAssignments();
    for (const user of DEMO_USERS)
      expect(assignments).toContainEqual({ user, role: 'viewer', tenant: 'default' });
    for (const ticket of DEMO_TICKETS)
      expect(assignments).toContainEqual({
        user: ticket.createdBy,
        role: 'viewer',
        tenant: ticket.company.id,
        instance: `Ticket:${ticket.id}`,
      });
  });

  it('names the step that failed', async () => {
    fake.permit.api.tenants.list.mockRejectedValueOnce(new Error('Permit is down'));
    await expect(writeDemoData(api(), () => undefined)).rejects.toThrow(
      'list tenants: Permit is down',
    );
  });
});
