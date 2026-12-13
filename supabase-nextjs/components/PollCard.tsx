import Link from 'next/link';
import { useState } from 'react';
import { getCountdown, type PollProps, voteCount } from '@/helpers';
import { usePermission } from '@/lib/use-permission';
import { createClient } from '@/utils/supabase/component';

/**
 * One poll in a list. The edit and delete buttons show only when Permit allows the signed-in user
 * to `update` and `delete` this poll, which the `creator` role on it does.
 */
const PollCard = ({ poll }: { poll: PollProps }) => {
  const canEdit = usePermission('update', poll.id);
  const canDelete = usePermission('delete', poll.id);
  const [error, setError] = useState('');

  const handleEdit = async () => {
    const question = window.prompt('New question', poll.question)?.trim();
    if (question === undefined || question === '' || question === poll.question) return;
    const { error } = await createClient().from('polls').update({ question }).eq('id', poll.id);
    setError(error === null ? '' : error.message);
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete "${poll.question}"?`)) return;
    const { error } = await createClient().from('polls').delete().eq('id', poll.id);
    setError(error === null ? '' : error.message);
  };

  return (
    <article
      className="relative p-4 bg-white rounded-md shadow-md border border-gray-200 hover:scale-105 transition-transform"
      data-testid="poll-card"
    >
      <h3 className="text-xl font-bold">
        <Link href={`/polls/${poll.id}`} className="after:absolute after:inset-0">
          {poll.question}
        </Link>
      </h3>
      <p>@{poll.creator_name}</p>

      <p className="font-mono text-sm text-gray-400 mt-4">
        {voteCount(poll)} votes · {getCountdown(poll.expires_at)}
      </p>

      {(canEdit === true || canDelete === true) && (
        <div className="relative z-10 flex justify-start gap-4 mt-4">
          {canEdit === true && (
            <button type="button" onClick={handleEdit} aria-label={`Edit "${poll.question}"`}>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
                <path d="m15 5 4 4" />
              </svg>
            </button>
          )}
          {canDelete === true && (
            <button type="button" onClick={handleDelete} aria-label={`Delete "${poll.question}"`}>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 6h18" />
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                <line x1="10" x2="10" y1="11" y2="17" />
                <line x1="14" x2="14" y1="11" y2="17" />
              </svg>
            </button>
          )}
        </div>
      )}

      {error !== '' && (
        <p role="alert" className="relative z-10 mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </article>
  );
};

export default PollCard;
