-- Reliable assignment response notifications and owner actions for declined crew.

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
      decline_reason = case when v_response = 'declined' then v_reason else null end,
      hidden_by_crew = case when v_response = 'declined' then true else coalesce(a.hidden_by_crew, false) end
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

revoke all on function public.crew_respond_assignment_by_contact(uuid, text, text) from public, anon;
grant execute on function public.crew_respond_assignment_by_contact(uuid, text, text) to authenticated, service_role;

create or replace function public.create_assignment_response_notification(p_assignment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_owner_id uuid;
  v_job_id uuid;
  v_assignment_id uuid;
  v_response text;
  v_reason text;
  v_worker_name text;
  v_job_title text;
  v_job_date date;
  v_owner_name text;
  v_status_label text;
  v_body text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  select
    a.owner_id,
    a.job_id,
    a.id,
    a.response_status,
    a.decline_reason,
    coalesce(nullif(btrim(a.worker_name), ''), 'AE'),
    j.title::text,
    j.job_date::date
  into
    v_owner_id,
    v_job_id,
    v_assignment_id,
    v_response,
    v_reason,
    v_worker_name,
    v_job_title,
    v_job_date
  from public.assignments a
  join public.jobs j on j.id = a.job_id
  where a.id = p_assignment_id
    and (
      a.worker_id = v_uid
      or public.resolve_profile_by_contact(a.worker_phone, a.worker_email) = v_uid
    );

  if not found then
    raise exception 'ASSIGNMENT_NOT_FOUND';
  end if;
  if v_response not in ('accepted', 'declined') then
    raise exception 'INVALID_RESPONSE';
  end if;
  if v_owner_id = v_uid then
    return true;
  end if;

  select coalesce(
      nullif(btrim(p.full_name), ''),
      nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
      'Chủ job'
    )
  into v_owner_name
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = v_owner_id;

  v_status_label := case when v_response = 'accepted' then 'đã đồng ý nhận' else 'đã từ chối' end;
  v_body := format(
    '%s %s job "%s" · Ngày job: %s',
    v_worker_name,
    v_status_label,
    coalesce(nullif(btrim(v_job_title), ''), '(job)'),
    coalesce(to_char(v_job_date, 'DD/MM/YYYY'), 'Chưa có ngày')
  );
  if v_response = 'declined' and nullif(btrim(v_reason), '') is not null then
    v_body := v_body || format(' · Lý do: %s', btrim(v_reason));
  end if;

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
    v_owner_id,
    v_uid,
    v_worker_name,
    null,
    'assignment_response',
    format('%s %s job', v_worker_name, v_status_label),
    v_body,
    v_job_id,
    v_assignment_id
  );

  return true;
end;
$$;

revoke all on function public.create_assignment_response_notification(uuid) from public, anon;
grant execute on function public.create_assignment_response_notification(uuid) to authenticated, service_role;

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
    'job_assigned',
    'Bạn được phân công một job mới',
    format('%s phân công bạn vào job "%s" · Ngày job: %s', coalesce(v_owner_name, 'Chủ job'), coalesce(nullif(btrim(v_job_title), ''), '(job)'), v_date_text),
    new.job_id,
    new.id
  );

  return new;
end;
$$;

update public.notifications
set type = 'job_assigned'
where type = 'assignment_received';

create or replace function public.delete_declined_assignment(p_assignment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  delete from public.assignments a
  where a.id = p_assignment_id
    and a.owner_id = v_uid
    and a.response_status = 'declined';
  return found;
end;
$$;

revoke all on function public.delete_declined_assignment(uuid) from public, anon;
grant execute on function public.delete_declined_assignment(uuid) to authenticated;

create or replace function public.replace_declined_assignment(
  p_assignment_id uuid,
  p_crew_id uuid,
  p_unit_price numeric
)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.assignments%rowtype;
  v_crew public.crew_directory%rowtype;
  v_new_assignment_id uuid;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  select a.* into v_old
  from public.assignments a
  where a.id = p_assignment_id
    and a.owner_id = v_uid
    and a.response_status = 'declined'
  for update;
  if not found then
    raise exception 'DECLINED_ASSIGNMENT_NOT_FOUND';
  end if;

  select c.* into v_crew
  from public.crew_directory c
  where c.id = p_crew_id
    and c.owner_id = v_uid;
  if not found then
    raise exception 'CREW_MEMBER_NOT_FOUND';
  end if;

  insert into public.assignments (
    job_id,
    owner_id,
    worker_id,
    worker_email,
    worker_phone,
    worker_name,
    role,
    quantity,
    unit_price,
    payment_status,
    notes,
    response_status,
    decline_reason,
    hidden_by_crew
  )
  values (
    v_old.job_id,
    v_uid,
    null,
    nullif(btrim(coalesce(v_crew.email, '')), ''),
    nullif(btrim(coalesce(v_crew.phone, '')), ''),
    v_crew.full_name,
    v_old.role,
    greatest(coalesce(v_old.quantity, 1), 1),
    greatest(coalesce(p_unit_price, v_old.unit_price, 0), 0),
    'Chưa trả',
    v_old.notes,
    'pending',
    null,
    false
  )
  returning id into v_new_assignment_id;

  delete from public.assignments a where a.id = v_old.id;
  return v_new_assignment_id;
end;
$$;

revoke all on function public.replace_declined_assignment(uuid, uuid, numeric) from public, anon;
grant execute on function public.replace_declined_assignment(uuid, uuid, numeric) to authenticated;
