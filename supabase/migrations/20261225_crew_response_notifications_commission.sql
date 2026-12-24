-- CrewSync migration: phản hồi của AE (đồng ý / từ chối / ẩn) + thông báo cho chủ job
--                    + hoa hồng & trạng thái thanh toán của job.
-- Chạy 1 lần trong Supabase Dashboard -> SQL Editor (Run).

-- =====================================================================
-- 1) Bảng assignments: phản hồi của AE
-- =====================================================================
alter table public.assignments
  add column if not exists response_status text,
  add column if not exists decline_reason text,
  add column if not exists hidden_by_crew boolean;

update public.assignments set response_status = 'pending' where response_status is null;
update public.assignments set hidden_by_crew = false where hidden_by_crew is null;

alter table public.assignments
  alter column response_status set default 'pending',
  alter column response_status set not null,
  alter column hidden_by_crew set default false,
  alter column hidden_by_crew set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'assignments_response_status_check'
      and conrelid = 'public.assignments'::regclass
  ) then
    alter table public.assignments
      add constraint assignments_response_status_check
      check (response_status in ('pending', 'accepted', 'declined'));
  end if;
end $$;

create index if not exists assignments_worker_email_idx
  on public.assignments (lower(coalesce(worker_email, '')));

-- =====================================================================
-- 2) Bảng jobs: hoa hồng + trạng thái thanh toán của khách
-- =====================================================================
alter table public.jobs
  add column if not exists commission_amount numeric,
  add column if not exists payment_status text;

update public.jobs set commission_amount = 0 where commission_amount is null;
update public.jobs set payment_status = 'unpaid' where payment_status is null;

alter table public.jobs
  alter column commission_amount set default 0,
  alter column commission_amount set not null,
  alter column payment_status set default 'unpaid',
  alter column payment_status set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'jobs_payment_status_check'
      and conrelid = 'public.jobs'::regclass
  ) then
    alter table public.jobs
      add constraint jobs_payment_status_check
      check (payment_status in ('unpaid', 'deposited', 'paid'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'jobs_commission_amount_check'
      and conrelid = 'public.jobs'::regclass
  ) then
    alter table public.jobs
      add constraint jobs_commission_amount_check
      check (commission_amount >= 0);
  end if;
end $$;

-- =====================================================================
-- 3) Bảng notifications: thông báo cho chủ job
-- =====================================================================
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text,
  actor_email text,
  type text not null default 'assignment_response',
  title text not null,
  body text,
  job_id uuid references public.jobs(id) on delete cascade,
  assignment_id uuid references public.assignments(id) on delete cascade,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists notifications_recipient_created_idx
  on public.notifications (recipient_id, created_at desc);

create index if not exists notifications_recipient_unread_idx
  on public.notifications (recipient_id)
  where is_read = false;

alter table public.notifications enable row level security;

-- Chỉ chủ job (người nhận) được đọc / đánh dấu đã đọc / xóa.
-- KHÔNG có policy INSERT: thông báo chỉ được tạo qua RPC SECURITY DEFINER bên dưới.
drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications
  for select to authenticated
  using (auth.uid() = recipient_id);

drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications
  for update to authenticated
  using (auth.uid() = recipient_id)
  with check (auth.uid() = recipient_id);

drop policy if exists notifications_delete_own on public.notifications;
create policy notifications_delete_own on public.notifications
  for delete to authenticated
  using (auth.uid() = recipient_id);

revoke all on public.notifications from anon, authenticated;
grant select, update, delete on public.notifications to authenticated;

-- =====================================================================
-- 4) RPC: đọc phản hồi của chính AE
-- =====================================================================
create or replace function public.get_my_assignment_responses()
returns table (
  assignment_id uuid,
  job_id uuid,
  response_status text,
  decline_reason text,
  hidden_by_crew boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  return query
  select
    a.id,
    a.job_id,
    coalesce(a.response_status, 'pending'),
    a.decline_reason,
    coalesce(a.hidden_by_crew, false)
  from public.assignments a
  where (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
     or a.worker_id = v_uid;
end;
$$;

revoke all on function public.get_my_assignment_responses() from public, anon;
grant execute on function public.get_my_assignment_responses() to authenticated, service_role;

-- =====================================================================
-- 5) RPC: AE đồng ý / từ chối + tạo thông báo cho chủ job
--    AE KHÔNG có quyền UPDATE trực tiếp bảng assignments (tránh tự sửa tiền công).
-- =====================================================================
create or replace function public.crew_respond_assignment(
  p_assignment_id uuid,
  p_response text,
  p_reason text default null
)
returns table (
  assignment_id uuid,
  job_id uuid,
  response_status text,
  decline_reason text,
  hidden_by_crew boolean,
  owner_id uuid,
  owner_email text,
  owner_name text,
  job_title text,
  job_date date,
  worker_name text,
  worker_email text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_response text := lower(coalesce(p_response, ''));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_owner_id uuid;
  v_job_id uuid;
  v_worker_name text;
  v_worker_email text;
  v_prev_response text;
  v_job_title text;
  v_job_date date;
  v_owner_email text;
  v_owner_name text;
  v_actor text;
  v_body text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  if v_response not in ('accepted', 'declined') then
    raise exception 'INVALID_RESPONSE';
  end if;

  if v_reason is not null then
    v_reason := left(v_reason, 300);
  end if;

  select a.owner_id, a.job_id, a.worker_name, a.worker_email, coalesce(a.response_status, 'pending')
    into v_owner_id, v_job_id, v_worker_name, v_worker_email, v_prev_response
  from public.assignments a
  where a.id = p_assignment_id
    and (
      (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
      or a.worker_id = v_uid
    );

  if not found then
    raise exception 'ASSIGNMENT_NOT_FOUND';
  end if;

  update public.assignments a
     set response_status = v_response,
         decline_reason = case when v_response = 'declined' then v_reason else null end
   where a.id = p_assignment_id;

  select j.title::text, j.job_date::date
    into v_job_title, v_job_date
  from public.jobs j
  where j.id = v_job_id;

  select coalesce(p.email, u.email), coalesce(p.full_name, u.email)
    into v_owner_email, v_owner_name
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = v_owner_id;

  -- Chỉ tạo thông báo khi phản hồi thực sự thay đổi (bấm lại cùng câu trả lời không spam).
  if v_owner_id is not null and v_owner_id <> v_uid and v_prev_response is distinct from v_response then
    v_actor := coalesce(nullif(btrim(coalesce(v_worker_name, '')), ''), nullif(btrim(coalesce(v_worker_email, '')), ''), 'AE');
    v_body := coalesce('Job "' || coalesce(v_job_title, '(job)') || '"', 'Job')
      || case when v_job_date is not null then ' · ngày ' || to_char(v_job_date, 'DD/MM/YYYY') else '' end;
    if v_response = 'declined' and v_reason is not null then
      v_body := v_body || ' · Lý do: ' || v_reason;
    end if;

    insert into public.notifications (
      recipient_id, actor_id, actor_name, actor_email, type, title, body, job_id, assignment_id
    )
    values (
      v_owner_id,
      v_uid,
      v_worker_name,
      v_worker_email,
      'assignment_response',
      v_actor || case when v_response = 'accepted' then ' đã nhận job' else ' đã từ chối job' end,
      v_body,
      v_job_id,
      p_assignment_id
    );
  end if;

  return query
  select
    a.id,
    a.job_id,
    a.response_status,
    a.decline_reason,
    a.hidden_by_crew,
    v_owner_id,
    v_owner_email,
    v_owner_name,
    v_job_title,
    v_job_date,
    v_worker_name,
    v_worker_email
  from public.assignments a
  where a.id = p_assignment_id;
end;
$$;

revoke all on function public.crew_respond_assignment(uuid, text, text) from public, anon;
grant execute on function public.crew_respond_assignment(uuid, text, text) to authenticated, service_role;

-- =====================================================================
-- 6) RPC: AE xóa (ẩn) job đã từ chối khỏi màn hình "Job đi phụ"
--    Chủ job vẫn giữ nguyên lịch sử.
-- =====================================================================
create or replace function public.crew_hide_assignment(p_assignment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_hidden boolean := false;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  update public.assignments a
     set hidden_by_crew = true
   where a.id = p_assignment_id
     and coalesce(a.response_status, 'pending') = 'declined'
     and (
       (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
       or a.worker_id = v_uid
     )
  returning true into v_hidden;

  return coalesce(v_hidden, false);
end;
$$;

revoke all on function public.crew_hide_assignment(uuid) from public, anon;
grant execute on function public.crew_hide_assignment(uuid) to authenticated, service_role;

-- =====================================================================
-- 7) Realtime cho notifications (chuông thông báo tự cập nhật)
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'notifications'
     )
  then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;
