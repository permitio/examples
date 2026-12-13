import type { User } from '@supabase/supabase-js';
import AllPolls from '@/components/AllPolls';
import ErrorMessage from '@/components/ErrorMessage';
import NewPoll from '@/components/NewPoll';
import { usePolls } from '@/lib/use-polls';
import { useUser } from '@/lib/use-user';

function UserPolls({ user }: { user: User }) {
  const { polls, error } = usePolls(user.id);
  return (
    <main>
      <h1 className="sr-only">Manage your polls</h1>
      <NewPoll />
      {error !== '' && (
        <p role="alert" className="mb-8 text-red-600">
          Loading your polls failed: {error}
        </p>
      )}
      {polls === null ? (
        error === '' && <p>Loading...</p>
      ) : (
        <AllPolls title="Your Polls" polls={polls} />
      )}
    </main>
  );
}

/** The signed-in user's polls and the form for a new one. */
export default function Page() {
  const { user, loading } = useUser();
  if (loading) return <div>Loading...</div>;
  return user === null ? <ErrorMessage /> : <UserPolls user={user} />;
}
