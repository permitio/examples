import { useRouter } from 'next/router';
import ErrorMessage from '@/components/ErrorMessage';
import ViewPoll from '@/components/ViewPoll';
import { useUser } from '@/lib/use-user';

/** One poll, for signed-in users only. */
export default function Page() {
  const { query, isReady } = useRouter();
  const { user, loading } = useUser();

  if (loading || !isReady) return <div>Loading...</div>;
  if (user === null) return <ErrorMessage />;
  const pollId = typeof query['id'] === 'string' ? query['id'] : undefined;
  if (pollId === undefined) return <p>This poll does not exist.</p>;
  return <ViewPoll key={pollId} pollId={pollId} />;
}
