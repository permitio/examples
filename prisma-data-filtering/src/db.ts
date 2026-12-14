import createPermitClientExtension from '@permitio/permit-prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '#generated/client';
import type { PermitConfig } from '#src/config';
import { MASKED_DEAL_FIELDS } from '#src/policy';

/** A Prisma Client for the database, without Permit: setup writes the rows through it. */
export function createDatabase(databaseUrl: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}

/**
 * The database client the app reads through: every query runs as a user, and Permit decides what it
 * returns.
 *
 * - `enableDataFiltering`: a `findMany` returns only the rows the user may `read`. The extension asks
 *   the PDP once for the user's permissions and adds `id IN (...)` to the query.
 * - `fieldMasking`: in every record a query returns, `price` and `discount` are `null` unless the
 *   user may `read_price` and `read_discount` on that deal. One permission lookup covers the whole
 *   result. With no user, or when the lookup fails, both fields are masked.
 * - `enableAutomaticChecks`: every other query is checked first: a `findUnique` the user may not
 *   `read` fails with `PermitError`.
 */
export function createAuthorizedDatabase(database: PrismaClient, permit: PermitConfig) {
  return database.$extends(
    createPermitClientExtension({
      permitConfig: { token: permit.apiKey, pdp: permit.pdpUrl, apiUrl: permit.apiUrl },
      enableAutomaticChecks: true,
      enableDataFiltering: true,
      fieldMasking: { Deal: { fields: { ...MASKED_DEAL_FIELDS } } },
    }),
  );
}

export type AuthorizedDatabase = ReturnType<typeof createAuthorizedDatabase>;
