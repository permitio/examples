import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/http';
import { permit } from '@/lib/permit';
import type { DemoUser } from '@/lib/types';

export const dynamic = 'force-dynamic';

const TENANT = 'default';

/** The users of the Permit environment and their roles, for the user switcher. */
export async function GET() {
  try {
    const { data } = await permit().api.users.list({ perPage: 100 });
    const users: DemoUser[] = data
      .map((user) => ({
        key: user.key,
        email: user.email ?? '',
        firstName: user.first_name ?? '',
        lastName: user.last_name ?? '',
        roles: (user.roles ?? []).filter((r) => r.tenant === TENANT).map((r) => r.role),
      }))
      .toSorted((a, b) => a.key.localeCompare(b.key));
    return NextResponse.json(users);
  } catch (error) {
    return errorResponse(error, 'list the users in Permit');
  }
}
