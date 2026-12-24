-- Phone-first account linking, private cross-account availability/balance RPCs,
-- and in-app assignment notifications.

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

create or replace function public.link_assignment_profile_by_contact()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_profile_id uuid;
begin
  new.worker_phone_normalized := public.normalize_phone(new.worker_phone);
  v_profile_id := public.resolve_profile_by_contact(new.worker_phone, new.worker_email);

  if v_profile_id is not null then
    new.worker_id := v_profile_id;
  elsif (
    nullif(btrim(coalesce(new.worker_phone, '')), '') is not null
    or nullif(btrim(coalesce(new.worker_email, '')), '') is not null
  ) then
    if tg_op = 'INSERT' then
      new.worker_id := null;
    elsif old.worker_phone is distinct from new.worker_phone
      or lower(btrim(coalesce(old.worker_email, ''))) is distinct from lower(btrim(coalesce(new.worker_email, '')))
    then
      new.worker_id := null;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists assignments_normalize_worker_phone on public.assignments;
drop trigger if exists assignments_link_profile_by_contact on public.assignments;
drop trigger if exists assignments_notify_contact on public.assignments;
create trigger assignments_link_profile_by_contact
before insert or update of worker_phone, worker_email, worker_id on public.assignments
for each row execute function public.link_assignment_profile_by_contact();

update public.assignments a
set worker_phone_normalized = public.normalize_phone(a.worker_phone),
    worker_id = coalesce(
      public.resolve_profile_by_contact(a.worker_phone, a.worker_email),
      a.worker_id
    )
where a.worker_phone_normalized is distinct from public.normalize_phone(a.worker_phone)
   or a.worker_id is distinct from public.resolve_profile_by_contact(a.worker_phone, a.worker_email);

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
    coalesce(
      nullif(btrim(p.full_name), ''),
      nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
      'Chủ job'
    )::text,
    null::text,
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
  where (
      v_phone is not null
      and a.worker_phone_normalized = v_phone
    )
    or (
      not exists (
        select 1
        from public.profiles phone_owner
        where phone_owner.phone_normalized = a.worker_phone_normalized
      )
      and (
        a.worker_id = v_uid
        or (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
      )
    );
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

  select p.phone_normalized into v_phone
  from public.profiles p
  where p.id = v_uid;

  return query
  select
    a.id,
    a.job_id,
    coalesce(a.response_status, 'pending'),
    a.decline_reason,
    coalesce(a.hidden_by_crew, false)
  from public.assignments a
  where (
      v_phone is not null
      and a.worker_phone_normalized = v_phone
    )
    or (
      not exists (
        select 1
        from public.profiles phone_owner
        where phone_owner.phone_normalized = a.worker_phone_normalized
      )
      and (
        a.worker_id = v_uid
        or (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
      )
    );
end;
$$;

revoke all on function public.get_my_assignment_responses() from public, anon;
grant execute on function public.get_my_assignment_responses() to authenticated, service_role;

create or replace function public.crew_respond_assignment_by_contact(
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
  owner_name text,
  job_title text,
  job_date date,
  worker_name text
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
  v_job_title text;
  v_job_date date;
  v_owner_name text;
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

  select p.phone_normalized into v_phone
  from public.profiles p
  where p.id = v_uid;

  select a.owner_id, a.job_id, a.worker_name
    into v_owner_id, v_job_id, v_worker_name
  from public.assignments a
  where a.id = p_assignment_id
    and (
      (v_phone is not null and a.worker_phone_normalized = v_phone)
      or (
        not exists (
          select 1 from public.profiles phone_owner
          where phone_owner.phone_normalized = a.worker_phone_normalized
        )
        and (
          a.worker_id = v_uid
          or (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
        )
      )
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

  select coalesce(
      nullif(btrim(p.full_name), ''),
      nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
      'Chủ job'
    )
    into v_owner_name
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = v_owner_id;

  return query
  select
    a.id,
    a.job_id,
    a.response_status,
    a.decline_reason,
    coalesce(a.hidden_by_crew, false),
    v_owner_id,
    v_owner_name,
    v_job_title,
    v_job_date,
    v_worker_name
  from public.assignments a
  where a.id = p_assignment_id;
end;
$$;

revoke all on function public.crew_respond_assignment(uuid, text, text) from public, anon, authenticated;
revoke all on function public.crew_respond_assignment_by_contact(uuid, text, text) from public, anon;
grant execute on function public.crew_respond_assignment_by_contact(uuid, text, text) to authenticated, service_role;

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
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  select p.phone_normalized into v_phone
  from public.profiles p
  where p.id = v_uid;

  update public.assignments a
  set hidden_by_crew = true
  where a.id = p_assignment_id
    and coalesce(a.response_status, 'pending') = 'declined'
    and (
      (v_phone is not null and a.worker_phone_normalized = v_phone)
      or (
        not exists (
          select 1 from public.profiles phone_owner
          where phone_owner.phone_normalized = a.worker_phone_normalized
        )
        and (
          a.worker_id = v_uid
          or (v_email <> '' and lower(coalesce(a.worker_email, '')) = v_email)
        )
      )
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
  v_target_id uuid;
  v_target_phone text;
  v_target_email text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date then
    raise exception 'INVALID_DATE_RANGE';
  end if;

  v_target_id := public.resolve_profile_by_contact(v_phone, v_email);
  if v_target_id is not null then
    select
      p.phone_normalized,
      coalesce(
        nullif(lower(btrim(coalesce(p.email, ''))), ''),
        nullif(lower(btrim(coalesce(u.email, ''))), ''),
        v_email
      )
      into v_target_phone, v_target_email
    from auth.users u
    left join public.profiles p on p.id = u.id
    where u.id = v_target_id;
  else
    v_target_phone := v_phone;
    v_target_email := v_email;
  end if;

  return query
  with busy_jobs as (
    select j.id
    from public.jobs j
    where v_target_id is not null
      and j.owner_id = v_target_id
      and j.id is distinct from p_exclude_job_id
      and lower(coalesce(j.status, '')) not like '%hủy%'
      and lower(coalesce(j.status, '')) not like '%cancel%'
      and j.job_date <= p_end_date
      and coalesce(j.end_date, j.job_date) >= p_start_date

    union

    select j.id
    from public.assignments a
    join public.jobs j on j.id = a.job_id
    where j.id is distinct from p_exclude_job_id
      and lower(coalesce(j.status, '')) not like '%hủy%'
      and lower(coalesce(j.status, '')) not like '%cancel%'
      and j.job_date <= p_end_date
      and coalesce(j.end_date, j.job_date) >= p_start_date
      and coalesce(a.response_status, 'pending') <> 'declined'
      and coalesce(a.hidden_by_crew, false) = false
      and (
        (v_target_phone is not null and a.worker_phone_normalized = v_target_phone)
        or (
          v_target_id is not null
          and a.worker_id = v_target_id
          and (
            a.worker_phone_normalized is null
            or a.worker_phone_normalized = v_target_phone
            or not exists (
              select 1 from public.profiles phone_owner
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
              select 1 from public.profiles phone_owner
              where phone_owner.phone_normalized = a.worker_phone_normalized
            )
          )
        )
      )
  )
  select
    count(*) > 0,
    case when count(*) > 0 then 1::bigint else 0::bigint end
  from busy_jobs;
end;
$$;

revoke all on function public.check_worker_availability_by_contact(text, text, date, date, uuid) from public, anon;
grant execute on function public.check_worker_availability_by_contact(text, text, date, date, uuid) to authenticated, service_role;

create or replace function public.get_mutual_balance(p_partner_phone text, p_partner_email text)
returns table (
  i_owe_them numeric,
  they_owe_me numeric,
  net_balance numeric
)
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_partner_id uuid;
  v_partner_phone text := public.normalize_phone(p_partner_phone);
  v_partner_email text := lower(btrim(coalesce(p_partner_email, '')));
  v_my_phone text;
  v_my_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_i_owe numeric := 0;
  v_they_owe numeric := 0;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  v_partner_id := public.resolve_profile_by_contact(v_partner_phone, v_partner_email);
  if v_partner_id is not null then
    select
      p.phone_normalized,
      coalesce(
        nullif(lower(btrim(coalesce(p.email, ''))), ''),
        nullif(lower(btrim(coalesce(u.email, ''))), ''),
        v_partner_email
      )
      into v_partner_phone, v_partner_email
    from auth.users u
    left join public.profiles p on p.id = u.id
    where u.id = v_partner_id;
  end if;
  select
    p.phone_normalized,
    coalesce(
      nullif(v_my_email, ''),
      nullif(lower(btrim(coalesce(p.email, ''))), ''),
      lower(btrim(coalesce(u.email, ''))),
      ''
    )
    into v_my_phone, v_my_email
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = v_uid;

  select coalesce(sum(a.total_wage), 0)
    into v_i_owe
  from public.assignments a
  join public.jobs j on j.id = a.job_id
  where j.owner_id = v_uid
    and lower(coalesce(j.status, '')) not like '%hủy%'
    and lower(coalesce(j.status, '')) not like '%cancel%'
    and lower(btrim(coalesce(a.payment_status, ''))) not in ('đã trả', 'paid', 'đã thanh toán')
    and lower(coalesce(a.response_status, 'pending')) <> 'declined'
    and (
      (v_partner_phone is not null and a.worker_phone_normalized = v_partner_phone)
      or (
        v_partner_id is not null
        and a.worker_id = v_partner_id
        and (
          a.worker_phone_normalized is null
          or a.worker_phone_normalized = v_partner_phone
          or not exists (
            select 1 from public.profiles phone_owner
            where phone_owner.phone_normalized = a.worker_phone_normalized
          )
        )
      )
      or (
        v_partner_email <> ''
        and lower(coalesce(a.worker_email, '')) = v_partner_email
        and (
          a.worker_phone_normalized is null
          or a.worker_phone_normalized = v_partner_phone
          or not exists (
            select 1 from public.profiles phone_owner
            where phone_owner.phone_normalized = a.worker_phone_normalized
          )
        )
      )
    );

  if v_partner_id is not null then
    select coalesce(sum(a.total_wage), 0)
      into v_they_owe
    from public.assignments a
    join public.jobs j on j.id = a.job_id
    where j.owner_id = v_partner_id
      and lower(coalesce(j.status, '')) not like '%hủy%'
      and lower(coalesce(j.status, '')) not like '%cancel%'
      and lower(btrim(coalesce(a.payment_status, ''))) not in ('đã trả', 'paid', 'đã thanh toán')
      and lower(coalesce(a.response_status, 'pending')) <> 'declined'
      and (
        (v_my_phone is not null and a.worker_phone_normalized = v_my_phone)
        or (
          a.worker_id = v_uid
          and (
            a.worker_phone_normalized is null
            or a.worker_phone_normalized = v_my_phone
            or not exists (
              select 1 from public.profiles phone_owner
              where phone_owner.phone_normalized = a.worker_phone_normalized
            )
          )
        )
        or (
          v_my_email <> ''
          and lower(coalesce(a.worker_email, '')) = v_my_email
          and (
            a.worker_phone_normalized is null
            or a.worker_phone_normalized = v_my_phone
            or not exists (
              select 1 from public.profiles phone_owner
              where phone_owner.phone_normalized = a.worker_phone_normalized
            )
          )
        )
      );
  end if;

  return query select v_i_owe, v_they_owe, v_they_owe - v_i_owe;
end;
$$;

revoke all on function public.get_mutual_balance(text, text) from public, anon;
grant execute on function public.get_mutual_balance(text, text) to authenticated, service_role;

create or replace function public.notify_assignment_contact()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_recipient_id uuid;
  v_old_recipient_id uuid;
  v_owner_name text;
  v_job_title text;
  v_job_date date;
  v_date_text text;
  v_worker_name text;
begin
  v_recipient_id := public.resolve_profile_by_contact(new.worker_phone, new.worker_email);
  if v_recipient_id is null
    and nullif(btrim(coalesce(new.worker_phone, '')), '') is null
    and nullif(btrim(coalesce(new.worker_email, '')), '') is null
  then
    v_recipient_id := new.worker_id;
  end if;

  if tg_op = 'UPDATE' then
    v_old_recipient_id := public.resolve_profile_by_contact(old.worker_phone, old.worker_email);
    if v_old_recipient_id is null
      and nullif(btrim(coalesce(old.worker_phone, '')), '') is null
      and nullif(btrim(coalesce(old.worker_email, '')), '') is null
    then
      v_old_recipient_id := old.worker_id;
    end if;
    if v_old_recipient_id is not distinct from v_recipient_id
      and old.job_id = new.job_id
    then
      return new;
    end if;
  end if;

  if v_recipient_id is null
    or v_recipient_id = new.owner_id
    or coalesce(new.response_status, 'pending') = 'declined'
  then
    return new;
  end if;

  select
    j.title::text,
    j.job_date::date,
    coalesce(
      nullif(btrim(p.full_name), ''),
      nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
      'Chủ job'
    )
    into v_job_title, v_job_date, v_owner_name
  from public.jobs j
  left join public.profiles p on p.id = j.owner_id
  left join auth.users u on u.id = j.owner_id
  where j.id = new.job_id;

  v_date_text := case
    when v_job_date is null then 'Chưa có ngày'
    else to_char(v_job_date, 'DD/MM/YYYY')
  end;
  v_worker_name := coalesce(nullif(btrim(new.worker_name), ''), 'AE');

  insert into public.notifications (
    recipient_id,
    actor_id,
    actor_name,
    actor_email,
    type,
    title,
    body,
    job_id,
    assignment_id
  )
  values (
    v_recipient_id,
    new.owner_id,
    v_owner_name,
    null,
    'assignment_received',
    'Bạn được phân công một job mới',
    format('%s phân công bạn vào job "%s" · Ngày job: %s', coalesce(v_owner_name, 'Chủ job'), coalesce(nullif(btrim(v_job_title), ''), '(job)'), v_date_text),
    new.job_id,
    new.id
  );

  return new;
end;
$$;

create trigger assignments_notify_contact
after insert or update of job_id, worker_id, worker_phone, worker_email on public.assignments
for each row execute function public.notify_assignment_contact();

revoke all on function public.link_assignment_profile_by_contact() from public, anon, authenticated;
revoke all on function public.notify_assignment_contact() from public, anon, authenticated;
