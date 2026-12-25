-- Unique account phone numbers, schedule visibility controls, and account settings.

alter table public.profiles
  add column if not exists working_area text,
  add column if not exists bank_name text,
  add column if not exists bank_account_number text,
  add column if not exists bank_account_name text,
  add column if not exists schedule_visibility text not null default 'contacts_only';

update public.profiles p
set phone_normalized = public.normalize_phone(p.phone)
where p.phone_normalized is distinct from public.normalize_phone(p.phone);

drop trigger if exists profiles_normalize_phone on public.profiles;
create trigger profiles_normalize_phone
before insert or update of phone, phone_normalized on public.profiles
for each row execute function public.set_normalized_phone();

do $$
declare
  v_duplicates text;
begin
  select string_agg(format('%s (%s tài khoản)', duplicate.phone_normalized, duplicate.account_count), ', ')
  into v_duplicates
  from (
    select p.phone_normalized, count(*) as account_count
    from public.profiles p
    where p.phone_normalized is not null
      and btrim(p.phone_normalized) <> ''
    group by p.phone_normalized
    having count(*) > 1
  ) duplicate;

  if v_duplicates is not null then
    raise exception 'Không thể tạo unique index vì có SĐT trùng trong profiles: %', v_duplicates;
  end if;
end;
$$;

create unique index if not exists profiles_phone_normalized_uidx
  on public.profiles (phone_normalized)
  where phone_normalized is not null and btrim(phone_normalized) <> '';

update public.profiles
set schedule_visibility = 'contacts_only'
where schedule_visibility is null
   or schedule_visibility not in ('contacts_only', 'everyone', 'private');

alter table public.profiles
  alter column schedule_visibility set default 'contacts_only',
  alter column schedule_visibility set not null;

alter table public.profiles
  drop constraint if exists profiles_schedule_visibility_check;
alter table public.profiles
  add constraint profiles_schedule_visibility_check
  check (schedule_visibility in ('contacts_only', 'everyone', 'private'));

alter table public.profiles enable row level security;

revoke select, insert, update on public.profiles from public, anon, authenticated;
revoke insert (email) on public.profiles from public, anon, authenticated;
revoke update (email) on public.profiles from public, anon, authenticated;
grant select on public.profiles to authenticated;
grant insert (id, full_name, phone, phone_normalized, main_role) on public.profiles to authenticated;

drop policy if exists profiles_update_own_phone on public.profiles;
drop policy if exists profiles_update_own_settings on public.profiles;
drop policy if exists profiles_update_own_settings_guard on public.profiles;
drop policy if exists profiles_select_own_settings on public.profiles;
drop policy if exists profiles_select_own_settings_guard on public.profiles;
drop policy if exists profiles_insert_own_settings on public.profiles;
drop policy if exists profiles_insert_own_settings_guard on public.profiles;

create policy profiles_select_own_settings on public.profiles
  for select to authenticated
  using (auth.uid() = id);
create policy profiles_select_own_settings_guard on public.profiles
  as restrictive for select to authenticated
  using (auth.uid() = id);

create policy profiles_update_own_settings on public.profiles
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);
create policy profiles_update_own_settings_guard on public.profiles
  as restrictive for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

create policy profiles_insert_own_settings on public.profiles
  for insert to authenticated
  with check (auth.uid() = id);
create policy profiles_insert_own_settings_guard on public.profiles
  as restrictive for insert to authenticated
  with check (auth.uid() = id);

grant update (
  full_name,
  phone,
  phone_normalized,
  main_role,
  working_area,
  bank_name,
  bank_account_number,
  bank_account_name,
  schedule_visibility
) on public.profiles to authenticated;

create or replace function public.is_profile_phone_available(p_phone text)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select public.normalize_phone(p_phone) is null
    or not exists (
      select 1
      from public.profiles p
      where p.phone_normalized = public.normalize_phone(p_phone)
        and p.id is distinct from auth.uid()
    );
$$;

revoke all on function public.is_profile_phone_available(text) from public;
grant execute on function public.is_profile_phone_available(text) to anon, authenticated;

drop function if exists public.check_worker_availability_by_contact(text, text, date, date, uuid);
create function public.check_worker_availability_by_contact(
  p_email text,
  p_phone text,
  p_start_date date,
  p_end_date date,
  p_exclude_job_id uuid default null
)
returns table (
  linked boolean,
  is_busy boolean,
  target_date text,
  busy_slots text[],
  can_view boolean,
  access_status text
)
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_phone text := public.normalize_phone(p_phone);
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_target_user_id uuid;
  v_target_phone text;
  v_target_email text;
  v_target_visibility text := 'contacts_only';
  v_requester_phone text;
  v_requester_email text := '';
  v_requester_in_contacts boolean := false;
  v_target_in_requester_contacts boolean := false;
  v_linked boolean := false;
  v_can_view boolean := true;
  v_access_status text := 'unlinked';
  v_target_date text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date then
    raise exception 'INVALID_DATE_RANGE';
  end if;

  if v_phone is not null then
    select p.id into v_target_user_id
    from public.profiles p
    where p.phone_normalized = v_phone
    order by p.id
    limit 1;
    v_linked := v_target_user_id is not null;
  end if;

  if v_target_user_id is null and v_email <> '' then
    v_target_user_id := public.resolve_profile_by_contact(null, v_email);
  end if;

  select
    p.phone_normalized,
    coalesce(
      nullif(lower(btrim(coalesce(p.email, ''))), ''),
      nullif(lower(btrim(coalesce(u.email, ''))), ''),
      ''
    ),
    coalesce(nullif(p.schedule_visibility, ''), 'contacts_only')
  into v_target_phone, v_target_email, v_target_visibility
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = v_target_user_id;

  select
    p.phone_normalized,
    coalesce(
      nullif(lower(btrim(coalesce(u.email, ''))), ''),
      nullif(lower(btrim(coalesce(p.email, ''))), ''),
      lower(btrim(coalesce(auth.jwt() ->> 'email', ''))),
      ''
    )
  into v_requester_phone, v_requester_email
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = v_uid;

  v_target_date := case
    when p_start_date = p_end_date then to_char(p_start_date, 'YYYY-MM-DD')
    else to_char(p_start_date, 'YYYY-MM-DD') || '..' || to_char(p_end_date, 'YYYY-MM-DD')
  end;

  if v_target_user_id is not null then
    if v_target_user_id <> v_uid and v_target_visibility = 'private' then
      return query select v_linked, false, v_target_date, '{}'::text[], false, 'private'::text;
      return;
    end if;

    if v_target_user_id <> v_uid and v_target_visibility = 'contacts_only' then
      select exists (
        select 1
        from public.crew_directory c
        where c.owner_id = v_target_user_id
          and (
            (v_requester_phone is not null and c.phone_normalized = v_requester_phone)
            or (
              v_requester_email <> ''
              and lower(btrim(coalesce(c.email, ''))) = v_requester_email
            )
          )
      ),
      exists (
          select 1
          from public.crew_directory c
          where c.owner_id = v_uid
            and (
              (v_target_phone is not null and c.phone_normalized = v_target_phone)
              or (
                v_target_email <> ''
                and lower(btrim(coalesce(c.email, ''))) = v_target_email
              )
            )
      )
      into v_requester_in_contacts, v_target_in_requester_contacts;

      if not v_requester_in_contacts or not v_target_in_requester_contacts then
        return query select v_linked, false, v_target_date, '{}'::text[], false, 'contacts_only'::text;
        return;
      end if;
    end if;

    v_access_status := 'allowed';
  else
    v_target_phone := v_phone;
    v_target_email := v_email;
  end if;

  return query
  with active_account_jobs as (
    select j.id, j.job_date, coalesce(j.end_date, j.job_date) as end_date, j.time_range
    from public.jobs j
    where v_target_user_id is not null
      and j.owner_id = v_target_user_id
      and j.id is distinct from p_exclude_job_id
      and lower(coalesce(j.status, '')) not like '%hủy%'
      and lower(coalesce(j.status, '')) not like '%huỷ%'
      and lower(coalesce(j.status, '')) not like '%cancel%'
      and j.job_date <= p_end_date
      and coalesce(j.end_date, j.job_date) >= p_start_date

    union

    select j.id, j.job_date, coalesce(j.end_date, j.job_date) as end_date, j.time_range
    from public.assignments a
    join public.jobs j on j.id = a.job_id
    where v_target_user_id is not null
      and j.id is distinct from p_exclude_job_id
      and lower(coalesce(j.status, '')) not like '%hủy%'
      and lower(coalesce(j.status, '')) not like '%huỷ%'
      and lower(coalesce(j.status, '')) not like '%cancel%'
      and j.job_date <= p_end_date
      and coalesce(j.end_date, j.job_date) >= p_start_date
      and lower(btrim(coalesce(a.response_status, ''))) = 'accepted'
      and coalesce(a.hidden_by_crew, false) = false
      and (
        (
          v_phone is not null
          and v_phone = v_target_phone
          and a.worker_phone_normalized = v_target_phone
        )
        or (
          a.worker_id = v_target_user_id
          and (
            a.worker_phone_normalized is null
            or a.worker_phone_normalized = v_target_phone
            or not exists (
              select 1
              from public.profiles phone_owner
              where phone_owner.phone_normalized = a.worker_phone_normalized
            )
          )
        )
        or (
          v_target_email <> ''
          and lower(coalesce(a.worker_email, '')) = v_target_email
          and (
            a.worker_phone_normalized is null
            or a.worker_phone_normalized = v_target_phone
            or not exists (
              select 1
              from public.profiles phone_owner
              where phone_owner.phone_normalized = a.worker_phone_normalized
            )
          )
        )
      )
  ),
  unlinked_owner_jobs as (
    select j.id, j.job_date, coalesce(j.end_date, j.job_date) as end_date, j.time_range
    from public.assignments a
    join public.jobs j on j.id = a.job_id
    where v_target_user_id is null
      and a.owner_id = v_uid
      and j.id is distinct from p_exclude_job_id
      and lower(coalesce(j.status, '')) not like '%hủy%'
      and lower(coalesce(j.status, '')) not like '%huỷ%'
      and lower(coalesce(j.status, '')) not like '%cancel%'
      and j.job_date <= p_end_date
      and coalesce(j.end_date, j.job_date) >= p_start_date
      and lower(btrim(coalesce(a.response_status, ''))) = 'accepted'
      and coalesce(a.hidden_by_crew, false) = false
      and (
        (v_phone is not null and a.worker_phone_normalized = v_phone)
        or (
          v_email <> ''
          and lower(coalesce(a.worker_email, '')) = v_email
          and (
            a.worker_phone_normalized is null
            or not exists (
              select 1
              from public.profiles phone_owner
              where phone_owner.phone_normalized = a.worker_phone_normalized
            )
          )
        )
      )
  ),
  all_busy_jobs as (
    select * from active_account_jobs
    union
    select * from unlinked_owner_jobs
  ),
  expanded_slots as (
    select distinct
      day_series.day_at::date as busy_day,
      case
        when p_start_date <> p_end_date
          then to_char(day_series.day_at::date, 'DD/MM') || ': ' || slot.slot_label
        else slot.slot_label
      end as busy_slot
    from all_busy_jobs j
    cross join lateral generate_series(
      greatest(j.job_date, p_start_date)::timestamp,
      least(j.end_date, p_end_date)::timestamp,
      interval '1 day'
    ) as day_series(day_at)
    cross join lateral (
      select case
        when nullif(btrim(coalesce(j.time_range, '')), '') is null then 'Cả ngày'
        when lower(btrim(j.time_range)) in ('cả ngày', 'all day') then 'Cả ngày'
        when lower(btrim(j.time_range)) in ('sáng', 'morning') then 'Sáng'
        when lower(btrim(j.time_range)) in ('chiều', 'afternoon') then 'Chiều'
        when lower(btrim(j.time_range)) in ('tối', 'đêm', 'evening', 'night') then 'Tối'
        when btrim(j.time_range) ~* '^[[:space:]]*([01]?[0-9]|2[0-3])(:[0-5][0-9]|h[0-5][0-9]?)?[[:space:]]*(-|–|đến|to)[[:space:]]*([01]?[0-9]|2[0-3])(:[0-5][0-9]|h[0-5][0-9]?)?[[:space:]]*$'
          then btrim(j.time_range)
        when btrim(j.time_range) ~* '^[[:space:]]*([01]?[0-9]|2[0-3])(:[0-5][0-9]|h[0-5][0-9]?)?[[:space:]]*$'
          then btrim(j.time_range)
        else 'Khung giờ khác'
      end as slot_label
    ) slot
  )
  select
    v_linked,
    exists (select 1 from expanded_slots),
    v_target_date,
    coalesce(
      (
        select array_agg(s.busy_slot order by s.busy_day, s.busy_slot)
        from expanded_slots s
      ),
      '{}'::text[]
    ),
    v_can_view,
    v_access_status;
end;
$$;

revoke all on function public.check_worker_availability_by_contact(text, text, date, date, uuid) from public, anon;
grant execute on function public.check_worker_availability_by_contact(text, text, date, date, uuid) to authenticated, service_role;
