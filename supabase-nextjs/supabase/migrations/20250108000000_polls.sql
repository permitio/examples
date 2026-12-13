-- The polling app's tables, their row level security (RLS) policies and Realtime publication.
-- `supabase start` applies this file to the local database.

create table public.polls (
  id uuid primary key default gen_random_uuid(),
  question text not null check (length(trim(question)) > 0),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  creator_name text not null,
  expires_at timestamptz not null
);

create table public.options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls (id) on delete cascade,
  text text not null check (length(trim(text)) > 0)
);

create table public.votes (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls (id) on delete cascade,
  option_id uuid not null references public.options (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (poll_id, user_id)
);

create index options_poll_id_idx on public.options (poll_id);
create index votes_option_id_idx on public.votes (option_id);
create index polls_created_by_idx on public.polls (created_by);

grant select on public.polls, public.options, public.votes to anon, authenticated;
grant insert, update, delete on public.polls to authenticated;
grant insert on public.options, public.votes to authenticated;

-- Polls: anyone can read them; a signed-in user creates polls in their own name and only the
-- creator can change or delete one.
alter table public.polls enable row level security;

create policy "Anyone can view polls" on public.polls
  for select using (true);

create policy "Authenticated users can create polls" on public.polls
  for insert to authenticated
  with check ((select auth.uid()) = created_by);

create policy "Creators can update their polls" on public.polls
  for update to authenticated
  using ((select auth.uid()) = created_by)
  with check ((select auth.uid()) = created_by);

create policy "Creators can delete their polls" on public.polls
  for delete to authenticated
  using ((select auth.uid()) = created_by);

-- Options: anyone can read them; only the poll's creator adds them.
alter table public.options enable row level security;

create policy "Anyone can view options" on public.options
  for select using (true);

create policy "Poll creators can add options" on public.options
  for insert to authenticated
  with check (
    exists (
      select 1 from public.polls
      where polls.id = options.poll_id
        and polls.created_by = (select auth.uid())
    )
  );

-- Votes: anyone can read them; a signed-in user votes once per poll, for one of that poll's
-- options, on a poll that has not expired and that they did not create.
alter table public.votes enable row level security;

create policy "Anyone can view votes" on public.votes
  for select using (true);

create policy "Authenticated users can vote once" on public.votes
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.polls
      where polls.id = votes.poll_id
        and polls.created_by <> (select auth.uid())
        and polls.expires_at > now()
    )
    and exists (
      select 1 from public.options
      where options.id = votes.option_id
        and options.poll_id = votes.poll_id
    )
  );

-- Realtime: the app listens for changes to all three tables.
alter publication supabase_realtime add table public.polls, public.options, public.votes;
