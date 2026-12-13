/** A user the picker offers: the Permit user key and a display name. */
export interface AppUser {
  key: string;
  name: string;
}

/** A user as the Permit API returns it; only the fields the picker shows. */
export interface PermitUser {
  key: string;
  first_name?: string | null | undefined;
  last_name?: string | null | undefined;
  email?: string | null | undefined;
}

/** The name the picker shows: first and last name, else the email, else the key. */
export function displayName(user: PermitUser): string {
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ');
  return name || user.email || user.key;
}

/** The picker's list: every user, by display name. */
export function toAppUsers(users: readonly PermitUser[]): AppUser[] {
  return users
    .map((user) => ({ key: user.key, name: displayName(user) }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}
