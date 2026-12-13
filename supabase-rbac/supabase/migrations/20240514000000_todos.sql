-- The blog post's TODOS table. Anyone may read it. Nobody may write it with the anon key or a
-- user's token: row-level security has no write policy, so every change goes through the `todos`
-- Edge Function, which asks Permit first and writes with the service role.
create table public."TODOS" (
  id bigint generated always as identity primary key,
  created_at timestamp with time zone not null default now(),
  todo text not null check (char_length(todo) between 1 and 200),
  isdone boolean not null default false
);

alter table public."TODOS" enable row level security;

create policy "Anyone can read todos." on public."TODOS"
  for select to anon, authenticated using (true);

revoke insert, update, delete, truncate on public."TODOS" from anon, authenticated;
