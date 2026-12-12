import type { Request, Response } from 'express';
import type { Types } from 'mongoose';
import { inTransaction } from '#src/db';
import { HttpError } from '#src/lib/errors';
import { bodyOf, email, objectId, text } from '#src/lib/input';
import { signedInUser } from '#src/middleware/auth';
import Company, { type ICompany } from '#src/models/Company';
import Membership from '#src/models/Membership';
import User from '#src/models/User';
import { isMemberRole } from '#src/policy';
import assignRole from '#src/utils/permit/assignRole';
import createTenant from '#src/utils/permit/createTenant';
import getTenantRoles from '#src/utils/permit/getTenantRoles';
import syncUserToPermit from '#src/utils/permit/syncUser';

/**
 * Creates a company with the signed-in user as its first member: a tenant in Permit, keyed by the
 * company's `_id`, where the user gets `viewer` and `admin`. One transaction holds the company and
 * the membership, so both are rolled back if Permit refuses a write.
 */
export const createCompany = async (req: Request, res: Response) => {
  const user = signedInUser(req);
  const name = text(bodyOf(req.body), 'name', { max: 100 });

  const company = new Company({ name, createdBy: user._id });
  const membership = new Membership({ user: user._id, company: company._id, createdBy: user._id });
  await inTransaction(async (session) => {
    await company.save({ session });
    await createTenant({ key: company.id, name: company.name });
    await membership.save({ session });
    await syncUserToPermit(user, company.id);
    await assignRole({ user, tenantId: company.id, role: 'admin' });
  });

  res.status(201).json({
    message: 'Company created successfully',
    company: { id: company.id, name: company.name },
    membership: { id: membership.id, userId: user.id, companyId: company.id },
  });
};

/** The companies the signed-in user is a member of, with its roles in each, from the PDP. */
export const getCompaniesForUser = async (req: Request, res: Response) => {
  const user = signedInUser(req);
  const memberships = await Membership.find({ user: user._id })
    .sort({ createdAt: 1 })
    .populate<{ company: (ICompany & { _id: Types.ObjectId }) | null }>(
      'company',
      'name createdBy createdAt updatedAt',
    )
    .lean();
  const companies = memberships.flatMap(({ company }) =>
    company === null ? [] : [{ ...company, id: company._id.toString() }],
  );
  const roles = await getTenantRoles(
    user.id,
    companies.map((c) => c.id),
  );
  res.json(
    companies.map((c) => ({
      id: c.id,
      name: c.name,
      createdBy: String(c.createdBy),
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      roles: roles.get(c.id) ?? [],
    })),
  );
};

/**
 * Adds a user, named by `userId` or `email`, to a company as an `agent` or a `customer` (the
 * default). Only the company's admins may: the PDP's roles for the signed-in user decide.
 */
export const addMemberToCompany = async (req: Request, res: Response) => {
  const user = signedInUser(req);
  const body = bodyOf(req.body);
  const companyId = objectId(body['companyId'], 'companyId');
  const role = body['role'] ?? 'customer';
  if (!isMemberRole(role)) throw new HttpError(400, 'role must be agent or customer');

  const company = await Company.findById(companyId);
  if (company === null) throw new HttpError(404, 'Company not found');

  const roles = (await getTenantRoles(user.id, [companyId])).get(companyId) ?? [];
  if (!roles.includes('admin'))
    throw new HttpError(403, "Permission denied: only the company's admins may add members");

  const member =
    body['userId'] === undefined
      ? await User.findOne({ email: email(body) })
      : await User.findById(objectId(body['userId'], 'userId'));
  if (member === null) throw new HttpError(404, 'User not found');
  if (await Membership.exists({ user: member._id, company: company._id }))
    throw new HttpError(409, 'The user is a member of this company already');

  const membership = new Membership({
    user: member._id,
    company: company._id,
    createdBy: user._id,
  });
  await inTransaction(async (session) => {
    await membership.save({ session });
    await assignRole({ user: member, role, tenantId: company.id });
  });

  res.status(201).json({
    message: 'Member added successfully',
    membership: { id: membership.id, userId: member.id, companyId: company.id, role },
  });
};
