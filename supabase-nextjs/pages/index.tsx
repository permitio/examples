import AllPolls from '@/components/AllPolls';
import { hasExpired } from '@/helpers';
import { usePolls } from '@/lib/use-polls';

/** Every poll, active and past. Anyone can see this page, signed in or not. */
export default function Home() {
  const { polls, error } = usePolls();

  return (
    <main>
      <h1 className="sr-only">VotesApp polls</h1>
      {error !== '' && (
        <p role="alert" className="mb-8 text-red-600">
          Loading the polls failed: {error}
        </p>
      )}
      {polls === null ? (
        error === '' && <p>Loading polls...</p>
      ) : (
        <>
          <AllPolls
            title="Active Polls"
            polls={polls.filter((poll) => !hasExpired(poll.expires_at))}
          />
          <AllPolls
            title="Past Polls"
            polls={polls.filter((poll) => hasExpired(poll.expires_at))}
          />
        </>
      )}
    </main>
  );
}
