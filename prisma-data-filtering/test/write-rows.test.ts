import { afterAll, describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL } from '#e2e/fixture';
import { createDatabase } from '#src/db';
import { ACCOUNTS, DEALS, REGIONS } from '#src/demo-data';
import { writeRows } from '#src/write-rows';

const database = createDatabase(TEST_DATABASE_URL);

afterAll(async () => {
  await database.$disconnect();
});

describe('writeRows', () => {
  it('writes the demo rows, and puts a changed row back when run again', async () => {
    const lines: string[] = [];
    await writeRows(database, (line) => lines.push(line));
    await database.deal.update({ where: { id: 'alder-spring' }, data: { price: 1 } });
    await writeRows(database, (line) => lines.push(line));

    expect(await database.region.count()).toBe(REGIONS.length);
    expect(await database.account.count()).toBe(ACCOUNTS.length);
    expect(await database.deal.findMany({ orderBy: { id: 'asc' } })).toEqual(
      [...DEALS].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(lines).toEqual([
      'wrote 2 regions, 4 accounts and 5 deals',
      'wrote 2 regions, 4 accounts and 5 deals',
    ]);
  });
});
