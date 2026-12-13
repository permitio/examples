import { useEffect, useState } from 'react';
import { POLL_LIST_COLUMNS, type PollProps } from '@/helpers';
import { createClient } from '@/utils/supabase/component';

/**
 * Polls from Supabase, newest first, kept current with Realtime: any change to `polls` or `votes`
 * fetches the list again. `createdBy` narrows it to one user's polls. Null while loading.
 */
export function usePolls(createdBy?: string): {
  polls: PollProps[] | null;
  error: string;
} {
  const [polls, setPolls] = useState<PollProps[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const supabase = createClient();
    let live = true;

    const fetchPolls = async () => {
      let query = supabase.from('polls').select(POLL_LIST_COLUMNS);
      if (createdBy !== undefined) query = query.eq('created_by', createdBy);
      const { data, error } = await query
        .order('created_at', { ascending: false })
        .overrideTypes<PollProps[], { merge: false }>();
      if (!live) return;
      if (error !== null) setError(error.message);
      else {
        setError('');
        setPolls(data);
      }
    };

    void fetchPolls();
    const channel = supabase
      .channel(`polls-${createdBy ?? 'all'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'polls' }, () => {
        void fetchPolls();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'votes' }, () => {
        void fetchPolls();
      })
      .subscribe();
    return () => {
      live = false;
      void supabase.removeChannel(channel);
    };
  }, [createdBy]);

  return { polls, error };
}
