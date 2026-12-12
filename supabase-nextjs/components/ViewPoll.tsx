import { useEffect, useState } from 'react';
import {
  calculateTotalVotes,
  getCountdown,
  hasExpired,
  type ViewPollProps,
  voteCount,
} from '@/helpers';
import { usePermission } from '@/lib/use-permission';
import { useUser } from '@/lib/use-user';
import { createClient } from '@/utils/supabase/component';

/**
 * One poll with its options. The option buttons are enabled only when Permit allows the signed-in
 * user to `vote` on this poll, which it does for every poll the user did not create.
 */
const ViewPoll = ({ pollId }: { pollId: string }) => {
  const { user } = useUser();
  const userId = user?.id;
  const canVote = usePermission('vote', pollId);

  const [poll, setPoll] = useState<ViewPollProps | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [hasVoted, setHasVoted] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  // Bumped after the user votes, to read the poll again without waiting for Realtime.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const supabase = createClient();
    let live = true;

    const fetchPoll = async () => {
      const [pollAnswer, voteAnswer] = await Promise.all([
        supabase
          .from('polls')
          .select('*, options (id, text, votes (count))')
          .eq('id', pollId)
          .maybeSingle<ViewPollProps>(),
        supabase
          .from('votes')
          .select('id')
          .eq('poll_id', pollId)
          .eq('user_id', userId ?? '')
          .maybeSingle(),
      ]);
      if (!live) return;
      const failure = pollAnswer.error ?? voteAnswer.error;
      if (failure !== null) {
        setError(failure.message);
        return;
      }
      if (pollAnswer.data === null) setNotFound(true);
      else setPoll(pollAnswer.data);
      setHasVoted(voteAnswer.data !== null);
    };

    void fetchPoll();
    // Supabase Realtime: any vote on this poll refreshes the counts.
    const channel = supabase
      .channel(`poll-${pollId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'votes', filter: `poll_id=eq.${pollId}` },
        () => {
          void fetchPoll();
        },
      )
      .subscribe();
    return () => {
      live = false;
      void supabase.removeChannel(channel);
    };
  }, [pollId, userId, reload]);

  const handleVote = async (optionId: string) => {
    if (userId === undefined) return;
    setError('');
    // Supabase: RLS also refuses a second vote, a vote on an expired poll and one on your own.
    const { error } = await createClient()
      .from('votes')
      .insert({ poll_id: pollId, option_id: optionId, user_id: userId });
    if (error !== null) {
      setError(error.message);
      return;
    }
    setReload((count) => count + 1);
  };

  if (notFound) return <p>This poll does not exist.</p>;
  if (poll === null || hasVoted === null) return <div>Loading...</div>;

  const totalVotes = calculateTotalVotes(poll.options);
  const expired = hasExpired(poll.expires_at);
  const isCreator = poll.created_by === userId;

  return (
    <div className="max-w-screen-sm">
      <h1 className="text-2xl font-bold">{poll.question}</h1>
      <p>Creator: @{poll.creator_name}</p>
      <p className="font-mono text-sm text-gray-400 mt-4">
        {totalVotes} votes · {getCountdown(poll.expires_at)}
      </p>

      <ul className="border-t border-gray-200 mt-4 pt-4 space-y-4">
        {poll.options.map((option) => {
          const votes = voteCount(option);
          const percentage = totalVotes > 0 ? (votes / totalVotes) * 100 : 0;

          if (!hasVoted) {
            return (
              <li key={option.id} className="border rounded-md border-gray-200">
                <button
                  type="button"
                  onClick={() => void handleVote(option.id)}
                  disabled={canVote !== true || expired}
                  className="w-full text-left p-4 rounded-md hover:bg-slate-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {option.text}
                </button>
              </li>
            );
          }

          return (
            <li key={option.id} className="relative bg-slate-100 rounded-md p-2 overflow-hidden">
              <div
                className="absolute inset-0 bg-gray-400 transition-all duration-300"
                style={{ width: `${percentage}%` }}
              />
              <div className="relative flex items-center justify-between z-10 flex-wrap gap-4">
                <span>{option.text}</span>
                <span>
                  {votes} votes - {percentage.toFixed(0)}%
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      {!hasVoted && !expired && canVote === false && (
        <p className="mt-4 text-gray-600" data-testid="vote-denied">
          {isCreator
            ? 'You cannot vote on your own poll'
            : 'Permit did not allow you to vote on this poll'}
        </p>
      )}
      {hasVoted && <p className="mt-4 text-gray-600">You voted on this poll.</p>}
      {expired && (
        <p className="mt-4 text-gray-600">This poll has expired and no longer accepts votes</p>
      )}
      {error !== '' && (
        <p role="alert" className="mt-4 text-red-600">
          {error}
        </p>
      )}
    </div>
  );
};

export default ViewPoll;
