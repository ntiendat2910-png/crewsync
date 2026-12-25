-- Phone-first normalization, privacy-safe availability, and crew account-link status.

create or replace function public.resolve_profile_by_contact(p_phone text, p_email text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_phone text := public.normalize_phone(p_phone);
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_profile_id uuid;
begin
  if v_phone is not null then
    select p.id into v_profile_id
    from public.profiles p
    where p.phone_normalized = v_phone
    order by p.id
    limit 1;
  end if;

  if v_profile_id is null and v_email <> '' then
    select p.id into v_profile_id
    from public.profiles p
    where lower(btrim(coalesce(p.email, ''))) = v_email
    order by p.id
    limit 1;
  end if;

  if v_profile_id is null and v_email <> '' then
    select u.id into v_profile_id
    from auth.users u
    where lower(coalesce(u.email, '')) = v_email
    order by u.id
    limit 1;
  end if;

  return v_profile_id;
end;
$$;

revoke all on function public.resolve_profile_by_contact(text, text) from public, anon, authenticated;
grant execute on function public.resolve_profile_by_contact(text, text) to service_role;

-- Repair old phone snapshots and re-link each assignment with phone before email.
update public.profiles p
set phone_normalized = public.normalize_phone(p.phone)
where p.phone_normalized is distinct from public.normalize_phone(p.phone);

update public.crew_directory c
set phone_normalized = public.normalize_phone(c.phone)
where c.phone_normalized is distinct from public.normalize_phone(c.phone);

drop trigger if exists assignments_notify_contact on public.assignments;

update public.assignments a
set worker_phone_normalized = public.normalize_phone(a.worker_phone),
    worker_id = case
      when public.normalize_phone(a.worker_phone) is not null
        or nullif(btrim(coalesce(a.worker_email, '')), '') is not null
      then public.resolve_profile_by_contact(a.worker_phone, a.worker_email)
      else a.worker_id
    end
where a.worker_phone_normalized is distinct from public.normalize_phone(a.worker_phone)
   or a.worker_id is distinct from case
      when public.normalize_phone(a.worker_phone) is not null
        or nullif(btrim(coalesce(a.worker_email, '')), '') is not null
      then public.resolve_profile_by_contact(a.worker_phone, a.worker_email)
      else a.worker_id
    end;

drop trigger if exists assignments_normalize_worker_phone on public.assignments;
drop trigger if exists assignments_link_profile_by_contact on public.assignments;
create trigger assignments_link_profile_by_contact
before insert or update of worker_phone, worker_email, worker_id on public.assignments
for each row execute function public.link_assignment_profile_by_contact();

create index if not exists crew_directory_phone_normalized_idx
  on public.crew_directory (phone_normalized)
  where phone_normalized is not null;

create index if not exists assignments_worker_phone_normalized_idx
  on public.assignments (worker_phone_normalized)
  where worker_phone_normalized is not null;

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
  busy_slots text[]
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
  v_linked boolean := false;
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

  if v_target_user_id is not null then
    select
      p.phone_normalized,
      coalesce(
        nullif(lower(btrim(coalesce(p.email, ''))), ''),
        nullif(lower(btrim(coalesce(u.email, ''))), ''),
        ''
      )
    into v_target_phone, v_target_email
    from auth.users u
    left join public.profiles p on p.id = u.id
    where u.id = v_target_user_id;
  else
    v_target_phone := v_phone;
    v_target_email := v_email;
  end if;

  v_target_date := case
    when p_start_date = p_end_date then to_char(p_start_date, 'YYYY-MM-DD')
    else to_char(p_start_date, 'YYYY-MM-DD') || '..' || to_char(p_end_date, 'YYYY-MM-DD')
  end;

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
      and lower(coalesce(a.response_status, 'pending')) <> 'declined'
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
      and lower(coalesce(a.response_status, 'pending')) <> 'declined'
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
    v_target_user_id is not null,
    exists (select 1 from expanded_slots),
    v_target_date,
    coalesce(
      (
        select array_agg(s.busy_slot order by s.busy_day, s.busy_slot)
        from expanded_slots s
      ),
      '{}'::text[]
    );
end;
$$;

revoke all on function public.check_worker_availability_by_contact(text, text, date, date, uuid) from public, anon;
grant execute on function public.check_worker_availability_by_contact(text, text, date, date, uuid) to authenticated, service_role;

create or replace function public.get_crew_account_links()
returns table (crew_id uuid, linked boolean)
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  return query
  select
    c.id,
    exists (
      select 1
      from public.profiles p
      where c.phone_normalized is not null
        and p.phone_normalized = c.phone_normalized
    )
  from public.crew_directory c
  where c.owner_id = v_uid;
end;
$$;

revoke all on function public.get_crew_account_links() from public, anon;
grant execute on function public.get_crew_account_links() to authenticated, service_role;

-- Re-enable new-assignment notifications after the data repair.
create trigger assignments_notify_contact
after insert or update of job_id, worker_id, worker_phone, worker_email on public.assignments
for each row execute function public.notify_assignment_contact();
