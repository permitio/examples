import type { IResource, Permit } from 'permitio';
import type { Classification } from '#src/classification';

/** The part of the Permit SDK that `checkAccess` calls. Tests replace it. */
export type PermitCheck = Pick<Permit, 'check'>;

export type Log = (line: string) => void;

/** The Permit resource a classified request is checked against. */
export function resourceOf(request: Classification): IResource {
  const resource: IResource = { type: request.resourceType, key: request.resourceKey };
  // Send attributes only when the classifier returned any.
  if (Object.keys(request.attributes).length > 0) resource.attributes = { ...request.attributes };
  return resource;
}

/**
 * Asks the PDP whether `userId` may make the classified request, and logs the decision. A PDP that
 * is unreachable or rejects the API key makes `permit.check()` throw; the error is logged and
 * thrown again, so a connection failure never looks like a denial.
 */
export async function checkAccess(
  permit: PermitCheck,
  userId: string,
  request: Classification,
  log: Log,
): Promise<boolean> {
  log('Checking permission:');
  log(`  User: ${userId}`);
  log(`  Resource type: ${request.resourceType}`);
  log(`  Action: ${request.action}`);
  const resource = resourceOf(request);
  if (resource.attributes !== undefined)
    log(`  Attributes: ${JSON.stringify(resource.attributes)}`);

  let permitted: boolean;
  try {
    // Permit check: may this user read this resource type, with these attributes?
    permitted = await permit.check(userId, request.action, resource);
  } catch (err) {
    log(`  Permission check failed: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }

  if (permitted) log('  Access granted');
  else if (request.resourceType === 'HotelType')
    log('  Access denied: the user has no permission for this rate type');
  else if (request.resourceType === 'FinancialAdvice')
    log('  Access denied: the user is not authorized for financial advice');
  else log('  Access denied: insufficient permissions');
  return permitted;
}
