alter table public.crew_directory
  add column if not exists working_area text;

alter table public.profiles
  add column if not exists updated_at timestamptz not null default now();

create or replace function public.touch_profile_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
before update on public.profiles
for each row execute function public.touch_profile_updated_at();

create or replace function public.lookup_linked_profile_by_phone(p_phone_normalized text)
returns table (
  linked boolean,
  phone_normalized text,
  full_name text,
  main_role text,
  working_area text,
  bank_name text,
  bank_account_number text,
  bank_account_name text,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    true,
    profile.phone_normalized,
    profile.full_name,
    profile.main_role,
    profile.working_area,
    profile.bank_name,
    profile.bank_account_number,
    profile.bank_account_name,
    profile.updated_at
  from public.profiles as profile
  where auth.uid() is not null
    and profile.phone_normalized = public.normalize_phone(p_phone_normalized)
    and (
      exists (
        select 1
        from public.crew_directory as directory
        where directory.owner_id = auth.uid()
          and directory.phone_normalized = profile.phone_normalized
      )
      or exists (
        select 1
        from public.assignments as assignment
        where assignment.owner_id = auth.uid()
          and assignment.worker_phone_normalized = profile.phone_normalized
      )
    )
  limit 1;
$$;

create or replace function public.get_linked_profiles_by_phones(p_phone_normalized text[])
returns table (
  linked boolean,
  phone_normalized text,
  full_name text,
  main_role text,
  working_area text,
  bank_name text,
  bank_account_number text,
  bank_account_name text,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select distinct on (profile.phone_normalized)
    true,
    profile.phone_normalized,
    profile.full_name,
    profile.main_role,
    profile.working_area,
    profile.bank_name,
    profile.bank_account_number,
    profile.bank_account_name,
    profile.updated_at
  from unnest(coalesce(p_phone_normalized, array[]::text[])) as requested(raw_phone)
  join public.profiles as profile
    on profile.phone_normalized = public.normalize_phone(requested.raw_phone)
  where auth.uid() is not null
    and (
      exists (
        select 1
        from public.crew_directory as directory
        where directory.owner_id = auth.uid()
          and directory.phone_normalized = profile.phone_normalized
      )
      or exists (
        select 1
        from public.assignments as assignment
        where assignment.owner_id = auth.uid()
          and assignment.worker_phone_normalized = profile.phone_normalized
      )
    )
  order by profile.phone_normalized, profile.updated_at desc;
$$;

revoke all on function public.lookup_linked_profile_by_phone(text) from public, anon;
grant execute on function public.lookup_linked_profile_by_phone(text) to authenticated;
revoke all on function public.get_linked_profiles_by_phones(text[]) from public, anon;
grant execute on function public.get_linked_profiles_by_phones(text[]) to authenticated;
