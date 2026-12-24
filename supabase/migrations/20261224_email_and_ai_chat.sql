-- CrewSync migration: Gmail notification tracking + persistent AI chat history
-- Run this once in Supabase Dashboard -> SQL Editor.

-- 1) Timestamp when the owner approved & sent the schedule notification email for an assignment.
alter table public.assignments
  add column if not exists email_sent_at timestamptz;

-- 2) Persistent AI assistant chat history (synced across devices).
create table if not exists public.ai_chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text,
  role text not null check (role in ('user', 'model')),
  text text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_chat_messages_user_created_idx
  on public.ai_chat_messages (user_id, created_at asc);

alter table public.ai_chat_messages enable row level security;

drop policy if exists ai_chat_messages_select_own on public.ai_chat_messages;
create policy ai_chat_messages_select_own on public.ai_chat_messages
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists ai_chat_messages_insert_own on public.ai_chat_messages;
create policy ai_chat_messages_insert_own on public.ai_chat_messages
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists ai_chat_messages_update_own on public.ai_chat_messages;
create policy ai_chat_messages_update_own on public.ai_chat_messages
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists ai_chat_messages_delete_own on public.ai_chat_messages;
create policy ai_chat_messages_delete_own on public.ai_chat_messages
  for delete to authenticated
  using (auth.uid() = user_id);

grant select, insert, update, delete on public.ai_chat_messages to authenticated;

-- 3) Enable Supabase Realtime for assignments so AE accounts auto-sync without F5.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'assignments'
     )
  then
    alter publication supabase_realtime add table public.assignments;
  end if;
end $$;
