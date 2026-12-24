-- CrewSync Đợt 2: liên kết bằng điện thoại, vai trò AE riêng theo tài khoản,
-- và cấu hình đồng bộ danh bạ với Google Sheets.

create or replace function public.normalize_phone(p_phone text)
returns text
language sql
immutable
parallel safe
as $$
  with digits as (
    select regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') as value
  )
  select case
    when value = '' then null
    when left(value, 2) = '84' then '0' || substr(value, 3)
    else value
  end
  from digits;
$$;

alter table public.profiles
  add column if not exists phone text,
  add column if not exists phone_normalized text;

alter table public.crew_directory
  add column if not exists phone text,
  add column if not exists phone_normalized text,
  add column if not exists main_roles text[] not null default '{}';

alter table public.assignments
  add column if not exists worker_phone text,
  add column if not exists worker_phone_normalized text;

alter table public.google_calendar_connections
  add column if not exists granted_scopes text,
  add column if not exists sheet_id text,
  add column if not exists sheet_tab_name text;

update public.profiles
set phone_normalized = public.normalize_phone(phone)
where phone_normalized is distinct from public.normalize_phone(phone);

update public.profiles p
set phone = nullif(btrim(u.raw_user_meta_data ->> 'phone'), ''),
    phone_normalized = public.normalize_phone(u.raw_user_meta_data ->> 'phone')
from auth.users u
where u.id = p.id
  and p.phone is null
  and nullif(btrim(u.raw_user_meta_data ->> 'phone'), '') is not null;

update public.crew_directory
set phone_normalized = public.normalize_phone(phone),
    main_roles = case
      when cardinality(main_roles) > 0 then main_roles
      when nullif(btrim(main_role), '') is not null then array[btrim(main_role)]
      else '{}'::text[]
    end
where phone_normalized is distinct from public.normalize_phone(phone)
   or cardinality(main_roles) = 0;

update public.assignments a
set worker_phone = c.phone,
    worker_phone_normalized = public.normalize_phone(c.phone)
from public.crew_directory c
where a.owner_id = c.owner_id
  and a.worker_phone is null
  and (
    (nullif(btrim(a.worker_email), '') is not null
      and lower(btrim(a.worker_email)) = lower(btrim(coalesce(c.email, ''))))
    or (
      nullif(btrim(a.worker_email), '') is null
      and nullif(btrim(a.worker_name), '') is not null
      and lower(btrim(a.worker_name)) = lower(btrim(c.full_name))
      and 1 = (
        select count(*)
        from public.crew_directory same_name
        where same_name.owner_id = a.owner_id
          and lower(btrim(same_name.full_name)) = lower(btrim(a.worker_name))
      )
    )
  );

update public.assignments
set worker_phone_normalized = public.normalize_phone(worker_phone)
where worker_phone_normalized is distinct from public.normalize_phone(worker_phone);

create or replace function public.set_normalized_phone()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_table_name = 'assignments' then
    new.worker_phone_normalized := public.normalize_phone(new.worker_phone);
  else
    if tg_table_name = 'profiles' and tg_op = 'INSERT' and new.phone is null then
      select nullif(btrim(u.raw_user_meta_data ->> 'phone'), '')
        into new.phone
      from auth.users u
      where u.id = new.id;
    end if;
    new.phone_normalized := public.normalize_phone(new.phone);
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_normalize_phone on public.profiles;
create trigger profiles_normalize_phone
before insert or update of phone on public.profiles
for each row execute function public.set_normalized_phone();

drop trigger if exists crew_directory_normalize_phone on public.crew_directory;
create trigger crew_directory_normalize_phone
before insert or update of phone on public.crew_directory
for each row execute function public.set_normalized_phone();

drop trigger if exists assignments_normalize_worker_phone on public.assignments;
create trigger assignments_normalize_worker_phone
before insert or update of worker_phone on public.assignments
for each row execute function public.set_normalized_phone();

create index if not exists profiles_phone_normalized_idx
  on public.profiles (phone_normalized)
  where phone_normalized is not null;

create index if not exists crew_directory_owner_phone_idx
  on public.crew_directory (owner_id, phone_normalized)
  where phone_normalized is not null;

create index if not exists assignments_worker_phone_idx
  on public.assignments (worker_phone_normalized)
  where worker_phone_normalized is not null;

create table if not exists public.crew_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (length(btrim(role)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

alter table public.crew_roles enable row level security;
drop policy if exists crew_roles_select_own on public.crew_roles;
create policy crew_roles_select_own on public.crew_roles
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists crew_roles_insert_own on public.crew_roles;
create policy crew_roles_insert_own on public.crew_roles
  for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists crew_roles_update_own on public.crew_roles;
create policy crew_roles_update_own on public.crew_roles
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists crew_roles_delete_own on public.crew_roles;
create policy crew_roles_delete_own on public.crew_roles
  for delete to authenticated using (auth.uid() = user_id);
grant select, insert, update, delete on public.crew_roles to authenticated;

create or replace function public.seed_default_crew_roles()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.crew_roles (user_id, role)
  values
    (new.id, 'Quay chính'),
    (new.id, 'Chụp chính'),
    (new.id, 'Quay phụ'),
    (new.id, 'Chụp phụ'),
    (new.id, 'Flycam'),
    (new.id, 'Makeup'),
    (new.id, 'Edit'),
    (new.id, 'Livestream')
  on conflict (user_id, role) do nothing;
  return new;
end;
$$;

drop trigger if exists profiles_seed_default_crew_roles on public.profiles;
create trigger profiles_seed_default_crew_roles
after insert on public.profiles
for each row execute function public.seed_default_crew_roles();

insert into public.crew_roles (user_id, role)
select p.id, r.role
from public.profiles p
cross join (
  values
    ('Quay chính'),
    ('Chụp chính'),
    ('Quay phụ'),
    ('Chụp phụ'),
    ('Flycam'),
    ('Makeup'),
    ('Edit'),
    ('Livestream')
) as r(role)
where not exists (select 1 from public.crew_roles cr where cr.user_id = p.id)
on conflict (user_id, role) do nothing;

create table if not exists public.google_sheet_crew_links (
  user_id uuid not null references auth.users(id) on delete cascade,
  spreadsheet_id text not null,
  crew_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, spreadsheet_id, crew_id)
);

alter table public.google_sheet_crew_links enable row level security;
revoke all on public.google_sheet_crew_links from anon, authenticated;
grant all on public.google_sheet_crew_links to service_role;

drop policy if exists profiles_update_own_phone on public.profiles;
create policy profiles_update_own_phone on public.profiles
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);
grant update (phone, phone_normalized) on public.profiles to authenticated;

create or replace function public.get_my_assigned_jobs_by_contact()
returns table (
  assignment_id uuid,
  job_id uuid,
  title text,
  job_date date,
  end_date date,
  time_range text,
  location text,
  maps_url text,
  area_code text,
  job_status text,
  owner_name text,
  owner_email text,
  role text,
  quantity numeric,
  unit_price numeric,
  total_wage numeric,
  payment_status text,
  notes text,
  job_notes text
)
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_phone text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  select p.phone_normalized into v_phone
  from public.profiles p
  where p.id = v_uid;

  return query
  select
    a.id,
    j.id,
    j.title::text,
    j.job_date::date,
    j.end_date::date,
    j.time_range::text,
    j.location::text,
    j.maps_url::text,
    j.area_code::text,
    j.status::text,
    coalesce(p.full_name, p.email, u.email)::text,
    coalesce(p.email, u.email)::text,
    a.role::text,
    a.quantity::numeric,
    a.unit_price::numeric,
    a.total_wage::numeric,
    a.payment_status::text,
    a.notes::text,
    j.notes::text
  from public.assignments a
  join public.jobs j on j.id = a.job_id
  left join auth.users u on u.id = a.owner_id
  left join public.profiles p on p.id = a.owner_id
  where a.worker_id = v_uid
     or (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
     or (v_phone is not null and a.worker_phone_normalized = v_phone);
end;
$$;

revoke all on function public.get_my_assigned_jobs_by_contact() from public, anon;
grant execute on function public.get_my_assigned_jobs_by_contact() to authenticated, service_role;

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
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_phone text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  select p.phone_normalized into v_phone from public.profiles p where p.id = v_uid;

  return query
  select a.id, a.job_id, coalesce(a.response_status, 'pending'), a.decline_reason, coalesce(a.hidden_by_crew, false)
  from public.assignments a
  where a.worker_id = v_uid
     or (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
     or (v_phone is not null and a.worker_phone_normalized = v_phone);
end;
$$;

revoke all on function public.get_my_assignment_responses() from public, anon;
grant execute on function public.get_my_assignment_responses() to authenticated, service_role;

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
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_phone text;
  v_response text := lower(coalesce(p_response, ''));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_owner_id uuid;
  v_job_id uuid;
  v_worker_name text;
  v_worker_email text;
  v_job_title text;
  v_job_date date;
  v_owner_email text;
  v_owner_name text;
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if v_response not in ('accepted', 'declined') then raise exception 'INVALID_RESPONSE'; end if;
  if v_reason is not null then v_reason := left(v_reason, 300); end if;
  select p.phone_normalized into v_phone from public.profiles p where p.id = v_uid;

  select a.owner_id, a.job_id, a.worker_name, a.worker_email
    into v_owner_id, v_job_id, v_worker_name, v_worker_email
  from public.assignments a
  where a.id = p_assignment_id
    and (
      a.worker_id = v_uid
      or (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
      or (v_phone is not null and a.worker_phone_normalized = v_phone)
    );
  if not found then raise exception 'ASSIGNMENT_NOT_FOUND'; end if;

  update public.assignments a
  set response_status = v_response,
      decline_reason = case when v_response = 'declined' then v_reason else null end
  where a.id = p_assignment_id;

  select j.title::text, j.job_date::date into v_job_title, v_job_date
  from public.jobs j where j.id = v_job_id;
  select coalesce(p.email, u.email), coalesce(p.full_name, u.email)
    into v_owner_email, v_owner_name
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = v_owner_id;

  return query
  select a.id, a.job_id, a.response_status, a.decline_reason, a.hidden_by_crew,
         v_owner_id, v_owner_email, v_owner_name, v_job_title, v_job_date, v_worker_name, v_worker_email
  from public.assignments a where a.id = p_assignment_id;
end;
$$;

revoke all on function public.crew_respond_assignment(uuid, text, text) from public, anon;
grant execute on function public.crew_respond_assignment(uuid, text, text) to authenticated, service_role;

create or replace function public.crew_hide_assignment(p_assignment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_phone text;
  v_hidden boolean := false;
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select p.phone_normalized into v_phone from public.profiles p where p.id = v_uid;

  update public.assignments a
  set hidden_by_crew = true
  where a.id = p_assignment_id
    and coalesce(a.response_status, 'pending') = 'declined'
    and (
      a.worker_id = v_uid
      or (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
      or (v_phone is not null and a.worker_phone_normalized = v_phone)
    )
  returning true into v_hidden;
  return coalesce(v_hidden, false);
end;
$$;

revoke all on function public.crew_hide_assignment(uuid) from public, anon;
grant execute on function public.crew_hide_assignment(uuid) to authenticated, service_role;

create or replace function public.check_worker_availability_by_contact(
  p_email text,
  p_phone text,
  p_start_date date,
  p_end_date date,
  p_exclude_job_id uuid default null
)
returns table (is_busy boolean, conflict_count bigint)
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_phone text := public.normalize_phone(p_phone);
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date then
    raise exception 'INVALID_DATE_RANGE';
  end if;

  return query
  select count(*) > 0, count(*)
  from public.assignments a
  join public.jobs j on j.id = a.job_id
  where j.id is distinct from p_exclude_job_id
    and lower(coalesce(j.status, '')) not like '%hủy%'
    and j.job_date <= p_end_date
    and coalesce(j.end_date, j.job_date) >= p_start_date
    and (
      (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
      or (v_phone is not null and a.worker_phone_normalized = v_phone)
    );
end;
$$;

revoke all on function public.check_worker_availability_by_contact(text, text, date, date, uuid) from public, anon;
grant execute on function public.check_worker_availability_by_contact(text, text, date, date, uuid) to authenticated, service_role;
