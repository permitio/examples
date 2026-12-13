import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PERSONAS } from '#shared/demo';

interface SeedAccount {
  localId: string;
  displayName: string;
  email: string;
  providerUserInfo: Array<{ providerId: string; rawId: string }>;
}

const seed = JSON.parse(
  readFileSync(new URL('../emulator/seed/auth_export/accounts.json', import.meta.url), 'utf8'),
) as { users: SeedAccount[] };

describe("the Auth emulator's demo accounts", () => {
  it('are the demo users, with the uids Permit knows them by', () => {
    expect(
      seed.users.map(({ localId, displayName }) => ({ uid: localId, name: displayName })),
    ).toEqual(PERSONAS.map(({ uid, name }) => ({ uid, name })));
  });

  it('are Google accounts, so the Google sign-in popup lists them', () => {
    for (const account of seed.users) {
      expect(account.email).toBe(`${account.localId}@example.com`);
      expect(account.providerUserInfo).toEqual([
        expect.objectContaining({ providerId: 'google.com', rawId: account.localId }),
      ]);
    }
  });
});
