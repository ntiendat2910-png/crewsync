alter table public.crew_directory
  add column if not exists bank_name text,
  add column if not exists bank_account_number text,
  add column if not exists bank_account_name text;

create or replace function public.get_crew_payment_info(p_phone_normalized text)
returns table (
  bank_name text,
  bank_account_number text,
  bank_account_name text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_phone text := public.normalize_phone(p_phone_normalized);
  v_profile_bank_name text;
  v_profile_account_number text;
  v_profile_account_name text;
  v_crew_bank_name text;
  v_crew_account_number text;
  v_crew_account_name text;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  if v_phone is null then
    raise exception 'A valid phone number is required';
  end if;

  if not exists (
    select 1
    from public.crew_directory as directory
    where directory.owner_id = v_user_id
      and directory.phone_normalized = v_phone
    union all
    select 1
    from public.assignments as assignment
    where assignment.owner_id = v_user_id
      and assignment.worker_phone_normalized = v_phone
  ) then
    raise exception 'Crew member is not in your contacts or assignments';
  end if;

  select profile.bank_name, profile.bank_account_number, profile.bank_account_name
    into v_profile_bank_name, v_profile_account_number, v_profile_account_name
  from public.profiles as profile
  where profile.phone_normalized = v_phone
  limit 1;

  select directory.bank_name, directory.bank_account_number, directory.bank_account_name
    into v_crew_bank_name, v_crew_account_number, v_crew_account_name
  from public.crew_directory as directory
  where directory.owner_id = v_user_id
    and directory.phone_normalized = v_phone
  limit 1;

  if nullif(btrim(v_profile_account_number), '') is not null then
    return query
      select
        coalesce(nullif(btrim(v_profile_bank_name), ''), nullif(btrim(v_crew_bank_name), '')),
        v_profile_account_number,
        coalesce(nullif(btrim(v_profile_account_name), ''), nullif(btrim(v_crew_account_name), ''));
  else
    return query
      select
        nullif(btrim(v_crew_bank_name), ''),
        v_crew_account_number,
        nullif(btrim(v_crew_account_name), '');
  end if;
end;
$$;

revoke all on function public.get_crew_payment_info(text) from public;
grant execute on function public.get_crew_payment_info(text) to authenticated;
