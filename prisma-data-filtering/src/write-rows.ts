import type { PrismaClient } from '#generated/client';
import { ACCOUNTS, DEALS, REGIONS } from '#src/demo-data';
import type { Log } from '#src/write-policy';

/** Writes the demo regions, accounts and deals to the database, as they are in src/demo-data.ts. */
export async function writeRows(database: PrismaClient, log: Log): Promise<void> {
  await database.$transaction([
    ...REGIONS.map(({ id, ...region }) =>
      database.region.upsert({ where: { id }, create: { id, ...region }, update: region }),
    ),
    ...ACCOUNTS.map(({ id, ...account }) =>
      database.account.upsert({ where: { id }, create: { id, ...account }, update: account }),
    ),
    ...DEALS.map(({ id, ...deal }) =>
      database.deal.upsert({ where: { id }, create: { id, ...deal }, update: deal }),
    ),
  ]);
  log(`wrote ${REGIONS.length} regions, ${ACCOUNTS.length} accounts and ${DEALS.length} deals`);
}
