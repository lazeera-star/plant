-- =============================================================================
-- PLANTIFY Production P1 Additive SQL Migration (Manual Review Required)
-- =============================================================================
-- Additive and idempotent: safe to run multiple times in Supabase SQL Editor.
-- Adds a persistent, atomic daily global Gemini usage counter so the global
-- daily AI cap survives Render restarts and multi-instance horizontal scaling.
-- Does NOT modify or drop any existing tables, columns, or rows.
-- No service role key or hardcoded secrets are used anywhere in this file.
-- =============================================================================

create table if not exists public.gemini_global_usage (
  day date primary key default (timezone('utc', now()))::date,
  count integer not null default 0,
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.gemini_global_usage'::regclass
      and conname = 'chk_gemini_global_usage_count_nonneg'
  ) then
    alter table public.gemini_global_usage
      add constraint chk_gemini_global_usage_count_nonneg
      check (count >= 0);
  end if;
end
$$;

alter table public.gemini_global_usage enable row level security;
revoke all on table public.gemini_global_usage from public, anon, authenticated;

-- Atomic daily global quota check + increment (SECURITY DEFINER, set search_path = '')
-- Only authenticated callers may invoke it; no direct table reads/writes are granted.
create or replace function public.consume_gemini_global_daily_quota(
  p_global_limit integer default 300
)
returns table (
  allowed boolean,
  current_count integer,
  daily_limit integer,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_global_limit, 300), 10000));
  v_today date := (pg_catalog.now() at time zone 'UTC')::date;
  v_reset timestamptz := (((pg_catalog.now() at time zone 'UTC')::date + 1)::timestamp at time zone 'UTC');
  v_count integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  insert into public.gemini_global_usage (day, count, updated_at)
  values (v_today, 1, pg_catalog.now())
  on conflict (day) do update
    set count = public.gemini_global_usage.count + 1,
        updated_at = pg_catalog.now()
    where public.gemini_global_usage.count < v_limit
  returning public.gemini_global_usage.count into v_count;

  if found then
    return query select true, v_count, v_limit, v_reset;
    return;
  end if;

  select g.count
    into v_count
    from public.gemini_global_usage g
   where g.day = v_today;

  return query select false, coalesce(v_count, v_limit), v_limit, v_reset;
end;
$$;

revoke all on function public.consume_gemini_global_daily_quota(integer) from public, anon;
grant execute on function public.consume_gemini_global_daily_quota(integer) to authenticated;
