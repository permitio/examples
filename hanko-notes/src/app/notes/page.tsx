import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Notes } from '@/components/Notes';
import { authorize } from '@/lib/api';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/hanko';
import { listNotes } from '@/lib/notes';

/** The notes page. The first list is read on the server, with the same Permit check as the API. */
export default async function NotesPage() {
  const user = await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (user === null) redirect('/auth/login');
  const denied = await authorize(user, 'get');
  const notes = denied === undefined ? listNotes() : [];
  return <Notes userId={user.id} initialNotes={notes} initialError={denied?.message ?? ''} />;
}
