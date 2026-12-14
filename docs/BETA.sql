-- =============================================================================
-- PLANTIFY Closed-Beta Hardening & Setup SQL (Supabase PostgreSQL + RLS)
-- =============================================================================
-- Additive and idempotent: safe to run multiple times in Supabase SQL Editor.
-- Never drops tables or columns, never truncates, never deletes user rows,
-- and never recreates existing public.profiles or public.plants tables.
-- No service role key or hardcoded secrets are used anywhere in this file.
-- =============================================================================

create extension if not exists pgcrypto;
create extension if not exists vector;

-- =============================================================================
-- 1. Existing Core Tables: public.profiles & public.plants (Additive Only)
--    Adds missing columns, constraints (checked via pg_constraint), indexes,
--    tightened grants (no anon access), and owner-only authenticated policies
--    matching the real column type (uuid vs text) detected from pg_attribute.
-- =============================================================================

-- 1a. public.profiles (owner column: id)
do $$
declare
  v_id_type text;
  v_owner_expr text;
begin
  if to_regclass('public.profiles') is null then
    raise notice 'public.profiles does not exist yet; run docs/SUPABASE_SCHEMA.sql first.';
  else
    alter table public.profiles add column if not exists full_name text not null default '';
    alter table public.profiles add column if not exists caretaker_name text not null default '';
    alter table public.profiles add column if not exists caretaker_phone text not null default '';
    alter table public.profiles add column if not exists updated_at timestamptz not null default now();

    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.profiles'::regclass
        and conname = 'chk_profiles_full_name_len'
    ) then
      alter table public.profiles
        add constraint chk_profiles_full_name_len
        check (char_length(coalesce(full_name, '')) <= 200) not valid;
    end if;

    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.profiles'::regclass
        and conname = 'chk_profiles_caretaker_phone_len'
    ) then
      alter table public.profiles
        add constraint chk_profiles_caretaker_phone_len
        check (char_length(coalesce(caretaker_phone, '')) <= 32) not valid;
    end if;

    create index if not exists idx_profiles_updated_at
      on public.profiles (updated_at desc);

    alter table public.profiles enable row level security;
    revoke all on table public.profiles from public, anon;
    grant select, insert, update, delete on table public.profiles to authenticated;

    select format_type(a.atttypid, a.atttypmod)
      into v_id_type
      from pg_attribute a
     where a.attrelid = 'public.profiles'::regclass
       and a.attname = 'id'
       and not a.attisdropped;

    v_owner_expr := case
      when v_id_type = 'uuid' then 'id = auth.uid()'
      else 'id::text = auth.uid()::text'
    end;

    execute 'drop policy if exists "beta_profiles_owner_all" on public.profiles';
    execute format(
      'create policy "beta_profiles_owner_all" on public.profiles for all to authenticated using (%s) with check (%s)',
      v_owner_expr,
      v_owner_expr
    );
  end if;
end
$$;

-- 1b. public.plants (owner column: user_id)
do $$
declare
  v_uid_type text;
  v_owner_expr text;
begin
  if to_regclass('public.plants') is null then
    raise notice 'public.plants does not exist yet; run docs/SUPABASE_SCHEMA.sql first.';
  else
    alter table public.plants add column if not exists task_type text not null default 'watering';
    alter table public.plants add column if not exists frequency_days integer not null default 7;
    alter table public.plants add column if not exists completed_today boolean not null default false;
    alter table public.plants add column if not exists image_url text;
    alter table public.plants add column if not exists created_at timestamptz not null default now();

    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.plants'::regclass
        and conname = 'chk_plants_frequency_days_pos'
    ) then
      alter table public.plants
        add constraint chk_plants_frequency_days_pos
        check (frequency_days >= 1) not valid;
    end if;

    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.plants'::regclass
        and conname = 'chk_plants_name_nonempty'
    ) then
      alter table public.plants
        add constraint chk_plants_name_nonempty
        check (length(btrim(name)) > 0) not valid;
    end if;

    -- Indexes matching every filter & sort used in client/server queries
    create index if not exists idx_plants_user_id
      on public.plants (user_id);
    create index if not exists idx_plants_next_due_date
      on public.plants (next_due_date asc);
    create index if not exists idx_plants_user_due_date
      on public.plants (user_id, next_due_date asc);
    create index if not exists idx_plants_user_created_at
      on public.plants (user_id, created_at asc);
    create index if not exists idx_plants_user_name_lower
      on public.plants (user_id, lower(name));

    alter table public.plants enable row level security;
    revoke all on table public.plants from public, anon;
    grant select, insert, update, delete on table public.plants to authenticated;

    select format_type(a.atttypid, a.atttypmod)
      into v_uid_type
      from pg_attribute a
     where a.attrelid = 'public.plants'::regclass
       and a.attname = 'user_id'
       and not a.attisdropped;

    v_owner_expr := case
      when v_uid_type = 'uuid' then 'user_id = auth.uid()'
      else 'user_id::text = auth.uid()::text'
    end;

    execute 'drop policy if exists "beta_plants_owner_all" on public.plants';
    execute format(
      'create policy "beta_plants_owner_all" on public.plants for all to authenticated using (%s) with check (%s)',
      v_owner_expr,
      v_owner_expr
    );
  end if;
end
$$;

-- =============================================================================
-- 2. AI Care Guides Cache & RAG Knowledge Chunks (Used by server/*)
-- =============================================================================

-- 2a. public.plant_care_guides_cache (used by server/supabaseCache.ts & server/accountPrivacy.ts)
create table if not exists public.plant_care_guides_cache (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plant_key text not null,
  language text not null,
  common_name text not null,
  scientific_name text not null default '',
  guide jsonb not null,
  sources jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.plant_care_guides_cache
  add column if not exists sources jsonb not null default '[]'::jsonb;

do $$
declare
  v_uid_type text;
  v_owner_expr text;
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.plant_care_guides_cache'::regclass
      and conname = 'chk_plant_care_guides_cache_language'
  ) then
    alter table public.plant_care_guides_cache
      add constraint chk_plant_care_guides_cache_language
      check (language in ('en', 'hi')) not valid;
  end if;

  -- Ensure unique (user_id, plant_key, language) for on_conflict upserts if not already present
  if not exists (
    select 1
    from pg_constraint c
    where c.conrelid = 'public.plant_care_guides_cache'::regclass
      and c.contype = 'u'
      and (
        select array_agg(a.attname::text order by a.attname::text)
        from unnest(c.conkey) as k(attnum)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
      ) = array['language', 'plant_key', 'user_id']
  ) then
    alter table public.plant_care_guides_cache
      add constraint uq_plant_care_guides_cache_user_key_lang
      unique (user_id, plant_key, language);
  end if;

  select format_type(a.atttypid, a.atttypmod)
    into v_uid_type
    from pg_attribute a
   where a.attrelid = 'public.plant_care_guides_cache'::regclass
     and a.attname = 'user_id'
     and not a.attisdropped;

  v_owner_expr := case
    when v_uid_type = 'uuid' then 'user_id = auth.uid()'
    else 'user_id::text = auth.uid()::text'
  end;

  execute 'drop policy if exists "beta_care_guides_cache_owner_all" on public.plant_care_guides_cache';
  execute format(
    'create policy "beta_care_guides_cache_owner_all" on public.plant_care_guides_cache for all to authenticated using (%s) with check (%s)',
    v_owner_expr,
    v_owner_expr
  );
end
$$;

create index if not exists idx_plant_care_guides_cache_user_id
  on public.plant_care_guides_cache (user_id);
create index if not exists idx_plant_care_guides_cache_lookup
  on public.plant_care_guides_cache (user_id, language, plant_key);

alter table public.plant_care_guides_cache enable row level security;
revoke all on table public.plant_care_guides_cache from public, anon;
grant select, insert, update, delete on table public.plant_care_guides_cache to authenticated;

-- 2b. public.plant_knowledge_chunks (used by server/plantRag.ts & server/accountPrivacy.ts)
create table if not exists public.plant_knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plant_id text not null,
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  embedding vector(768) not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_plant_knowledge_chunks_user_id
  on public.plant_knowledge_chunks (user_id);
create index if not exists idx_plant_knowledge_chunks_user_plant
  on public.plant_knowledge_chunks (user_id, plant_id);
create index if not exists idx_plant_knowledge_chunks_embedding_hnsw
  on public.plant_knowledge_chunks
  using hnsw (embedding vector_cosine_ops);

alter table public.plant_knowledge_chunks enable row level security;
revoke all on table public.plant_knowledge_chunks from public, anon;
grant select, insert, update, delete on table public.plant_knowledge_chunks to authenticated;

do $$
declare
  v_uid_type text;
  v_owner_expr text;
begin
  select format_type(a.atttypid, a.atttypmod)
    into v_uid_type
    from pg_attribute a
   where a.attrelid = 'public.plant_knowledge_chunks'::regclass
     and a.attname = 'user_id'
     and not a.attisdropped;

  v_owner_expr := case
    when v_uid_type = 'uuid' then 'user_id = auth.uid()'
    else 'user_id::text = auth.uid()::text'
  end;

  execute 'drop policy if exists "beta_plant_knowledge_chunks_owner_all" on public.plant_knowledge_chunks';
  execute format(
    'create policy "beta_plant_knowledge_chunks_owner_all" on public.plant_knowledge_chunks for all to authenticated using (%s) with check (%s)',
    v_owner_expr,
    v_owner_expr
  );
end
$$;

create or replace function public.match_plant_chunks(
  query_embedding vector(768),
  match_threshold float default 0.35,
  match_count int default 6
)
returns table (
  id uuid,
  plant_id text,
  content text,
  metadata jsonb,
  similarity float
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    c.id,
    c.plant_id,
    c.content,
    c.metadata,
    (1 - (c.embedding <=> query_embedding))::float as similarity
  from public.plant_knowledge_chunks c
  where c.user_id = auth.uid()
    and (1 - (c.embedding <=> query_embedding)) >= match_threshold
  order by c.embedding <=> query_embedding
  limit greatest(1, least(match_count, 20));
$$;

revoke all on function public.match_plant_chunks(vector(768), float, int) from public, anon;
grant execute on function public.match_plant_chunks(vector(768), float, int) to authenticated;

-- =============================================================================
-- 3. Per-User Daily Gemini Quota: public.gemini_usage + Atomic Increment RPCs
--    Table columns: user_id, day, count, unique(user_id, day).
--    Atomic increment functions use SECURITY DEFINER + set search_path = ''
--    and touch ONLY auth.uid()'s row. Direct client writes are revoked so
--    callers cannot reset or forge their own daily count.
-- =============================================================================
create table if not exists public.gemini_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default (timezone('utc', now()))::date,
  count integer not null default 0,
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    where c.conrelid = 'public.gemini_usage'::regclass
      and c.contype = 'u'
      and (
        select array_agg(a.attname::text order by a.attname::text)
        from unnest(c.conkey) as k(attnum)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
      ) = array['day', 'user_id']
  ) then
    alter table public.gemini_usage
      add constraint uq_gemini_usage_user_day
      unique (user_id, day);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.gemini_usage'::regclass
      and conname = 'chk_gemini_usage_count_nonneg'
  ) then
    alter table public.gemini_usage
      add constraint chk_gemini_usage_count_nonneg
      check (count >= 0);
  end if;
end
$$;

create index if not exists idx_gemini_usage_user_day
  on public.gemini_usage (user_id, day desc);

alter table public.gemini_usage enable row level security;
revoke all on table public.gemini_usage from public, anon;
revoke insert, update, delete, truncate, references, trigger on table public.gemini_usage from authenticated;
grant select on table public.gemini_usage to authenticated;

drop policy if exists "beta_gemini_usage_select_own" on public.gemini_usage;
create policy "beta_gemini_usage_select_own"
  on public.gemini_usage
  for select
  to authenticated
  using (user_id = auth.uid());

-- Atomic per-user daily increment (SECURITY DEFINER, set search_path = '')
create or replace function public.increment_gemini_usage(
  p_daily_limit integer default 30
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
  v_limit integer := greatest(1, least(coalesce(p_daily_limit, 30), 200));
  v_today date := (pg_catalog.now() at time zone 'UTC')::date;
  v_reset timestamptz := (((pg_catalog.now() at time zone 'UTC')::date + 1)::timestamp at time zone 'UTC');
  v_count integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  insert into public.gemini_usage (user_id, day, count, updated_at)
  values (v_uid, v_today, 1, pg_catalog.now())
  on conflict (user_id, day) do update
    set count = public.gemini_usage.count + 1,
        updated_at = pg_catalog.now()
    where public.gemini_usage.count < v_limit
  returning public.gemini_usage.count into v_count;

  if found then
    return query select true, v_count, v_limit, v_reset;
    return;
  end if;

  select u.count
    into v_count
    from public.gemini_usage u
   where u.user_id = v_uid
     and u.day = v_today;

  return query select false, coalesce(v_count, v_limit), v_limit, v_reset;
end;
$$;

revoke all on function public.increment_gemini_usage(integer) from public, anon;
grant execute on function public.increment_gemini_usage(integer) to authenticated;

-- Compatibility wrapper called by server/geminiQuota.ts (delegates to increment_gemini_usage)
create or replace function public.consume_gemini_daily_quota(
  p_daily_limit integer default 30
)
returns table (
  allowed boolean,
  current_count integer,
  daily_limit integer,
  reset_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select r.allowed, r.current_count, r.daily_limit, r.reset_at
  from public.increment_gemini_usage(p_daily_limit) as r;
$$;

revoke all on function public.consume_gemini_daily_quota(integer) from public, anon;
grant execute on function public.consume_gemini_daily_quota(integer) to authenticated;

-- If legacy public.gemini_daily_usage exists from an earlier migration, harden RLS & grants without dropping it
do $$
begin
  if to_regclass('public.gemini_daily_usage') is not null then
    alter table public.gemini_daily_usage enable row level security;
    revoke all on table public.gemini_daily_usage from public, anon;
    revoke insert, update, delete, truncate, references, trigger on table public.gemini_daily_usage from authenticated;
    grant select on table public.gemini_daily_usage to authenticated;
    create index if not exists idx_gemini_daily_usage_user_date
      on public.gemini_daily_usage (user_id, usage_date desc);
    execute 'drop policy if exists "beta_gemini_daily_usage_select_own" on public.gemini_daily_usage';
    execute 'create policy "beta_gemini_daily_usage_select_own" on public.gemini_daily_usage for select to authenticated using (user_id = auth.uid())';
  end if;
end
$$;

-- =============================================================================
-- 4. Invite-Only Closed Beta: public.invites (RLS ON, ZERO Client Policies)
--    + SECURITY DEFINER validate & consume functions (set search_path = '')
--    + 10 SQL-generated random invite codes (idempotent across re-runs)
-- =============================================================================
create table if not exists public.invites (
  code text primary key,
  used_by uuid references auth.users(id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invites'::regclass
      and conname = 'chk_invites_code_len'
  ) then
    alter table public.invites
      add constraint chk_invites_code_len
      check (char_length(code) between 4 and 64);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.invites'::regclass
      and conname = 'chk_invites_used_consistency'
  ) then
    alter table public.invites
      add constraint chk_invites_used_consistency
      check ((used_by is null and used_at is null) or (used_by is not null and used_at is not null)) not valid;
  end if;
end
$$;

create index if not exists idx_invites_used_by
  on public.invites (used_by)
  where used_by is not null;

create index if not exists idx_invites_code_upper_unused
  on public.invites (upper(code))
  where used_by is null and used_at is null;

alter table public.invites enable row level security;

-- Remove prior client policy from earlier BETA.sql so public.invites has NO client policies.
drop policy if exists "Users can view their own redeemed invite" on public.invites;

-- No anon grants at all; no direct write grants for authenticated (and 0 RLS policies = 0 rows).
revoke all on table public.invites from public, anon;
revoke insert, update, delete, truncate, references, trigger on table public.invites from authenticated;

-- PRE-SIGNUP VALIDATOR (explicitly callable by anon before login):
-- Needed by POST /api/auth/signup so the server can reject invalid/used invite
-- codes BEFORE creating a Supabase Auth account (without using a service role key).
-- Strictly limited output: returns ONLY a single boolean (true/false), never
-- code lists, user IDs, or timestamps.
create or replace function public.check_beta_invite_code(p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean text := pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_code, ''), '\s+', '', 'g'));
begin
  if pg_catalog.length(v_clean) < 4 or pg_catalog.length(v_clean) > 64 then
    return false;
  end if;

  return exists (
    select 1
    from public.invites i
    where pg_catalog.upper(i.code) = v_clean
      and i.used_by is null
      and i.used_at is null
  );
end;
$$;

revoke all on function public.check_beta_invite_code(text) from public;
grant execute on function public.check_beta_invite_code(text) to anon, authenticated;

-- ATOMIC VALIDATE-AND-CONSUME FUNCTION (authenticated only, set search_path = ''):
-- Marks a valid unused invite code as consumed by auth.uid() atomically.
-- Returns ONLY a single boolean (true if consumed or already redeemed by this user).
create or replace function public.redeem_beta_invite_code(p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_code, ''), '\s+', '', 'g'));
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if pg_catalog.length(v_clean) < 4 or pg_catalog.length(v_clean) > 64 then
    return false;
  end if;

  -- Idempotent if this exact authenticated user already consumed this code
  if exists (
    select 1
    from public.invites i
    where pg_catalog.upper(i.code) = v_clean
      and i.used_by = v_uid
  ) then
    return true;
  end if;

  update public.invites
     set used_by = v_uid,
         used_at = pg_catalog.now()
   where pg_catalog.upper(code) = v_clean
     and used_by is null
     and used_at is null;

  return found;
end;
$$;

revoke all on function public.redeem_beta_invite_code(text) from public, anon;
grant execute on function public.redeem_beta_invite_code(text) to authenticated;

-- Generate 10 random single-use invite codes in SQL (CSPRNG via gen_random_uuid()).
-- Guarded by count < 10 and ON CONFLICT DO NOTHING so re-running this script never
-- creates extra batches or overwrites existing codes.
with existing as (
  select count(*)::int as cnt from public.invites
),
raw_codes as (
  select upper(replace(gen_random_uuid()::text, '-', '')) as hex
  from existing
  cross join lateral generate_series(1, greatest(0, 10 - existing.cnt))
)
insert into public.invites (code)
select 'BETA-' || substr(hex, 1, 4) || '-' || substr(hex, 5, 4) || '-' || substr(hex, 9, 4)
from raw_codes
on conflict (code) do nothing;

-- =============================================================================
-- 5. Read-Only App Configuration: public.app_settings (Authenticated Read Only)
-- =============================================================================
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  description text not null default '',
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.app_settings'::regclass
      and conname = 'chk_app_settings_key_nonempty'
  ) then
    alter table public.app_settings
      add constraint chk_app_settings_key_nonempty
      check (length(btrim(key)) > 0);
  end if;
end
$$;

alter table public.app_settings enable row level security;
revoke all on table public.app_settings from public, anon;
revoke insert, update, delete, truncate, references, trigger on table public.app_settings from authenticated;
grant select on table public.app_settings to authenticated;

drop policy if exists "beta_app_settings_read_authenticated" on public.app_settings;
create policy "beta_app_settings_read_authenticated"
  on public.app_settings
  for select
  to authenticated
  using (auth.uid() is not null);

insert into public.app_settings (key, value, description)
values
  ('beta_mode', '{"enabled": true, "invite_only": true}'::jsonb, 'Closed-beta feature flags'),
  ('gemini_daily_user_limit', '30'::jsonb, 'Default daily Gemini API limit per authenticated user'),
  ('gemini_daily_global_limit', '300'::jsonb, 'Default daily global Gemini API cap')
on conflict (key) do nothing;

-- =============================================================================
-- 6. Read-Only Plant Catalog: public.plant_catalog (Used by server/supabaseCache.ts)
--    Read-only for authenticated users; no write policies; no anon access.
-- =============================================================================
create table if not exists public.plant_catalog (
  id text primary key,
  common_name text not null,
  scientific_name text not null default '',
  family text not null default '',
  category text not null default '',
  care_summary text not null default '',
  light_needs text not null default 'medium',
  light_description text not null default '',
  water_frequency_days integer not null default 7,
  watering_guidance text not null default '',
  fertilizing_interval_days integer not null default 30,
  fertilizer_type text not null default '',
  pruning_interval_days integer not null default 60,
  pruning_guidance text not null default '',
  humidity text not null default '',
  temperature_range text not null default '',
  soil_type text not null default '',
  pet_safe boolean not null default false,
  toxicity_to_pets text not null default '',
  indoor_outdoor text not null default 'indoor',
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.plant_catalog'::regclass
      and conname = 'chk_plant_catalog_water_freq_pos'
  ) then
    alter table public.plant_catalog
      add constraint chk_plant_catalog_water_freq_pos
      check (water_frequency_days >= 1) not valid;
  end if;
end
$$;

create index if not exists idx_plant_catalog_common_name_lower
  on public.plant_catalog (lower(common_name));
create index if not exists idx_plant_catalog_scientific_name_lower
  on public.plant_catalog (lower(scientific_name));
create index if not exists idx_plant_catalog_category
  on public.plant_catalog (category);

alter table public.plant_catalog enable row level security;
revoke all on table public.plant_catalog from public, anon;
revoke insert, update, delete, truncate, references, trigger on table public.plant_catalog from authenticated;
grant select on table public.plant_catalog to authenticated;

drop policy if exists "beta_plant_catalog_read_authenticated" on public.plant_catalog;
create policy "beta_plant_catalog_read_authenticated"
  on public.plant_catalog
  for select
  to authenticated
  using (auth.uid() is not null);

-- =============================================================================
-- 7. Optional Existing Table Hardening: public.game_progress (if created via docs/GAME.sql)
-- =============================================================================
do $$
declare
  v_uid_type text;
  v_owner_expr text;
begin
  if to_regclass('public.game_progress') is not null then
    alter table public.game_progress enable row level security;
    revoke all on table public.game_progress from public, anon;
    grant select, insert, update, delete on table public.game_progress to authenticated;

    select format_type(a.atttypid, a.atttypmod)
      into v_uid_type
      from pg_attribute a
     where a.attrelid = 'public.game_progress'::regclass
       and a.attname = 'user_id'
       and not a.attisdropped;

    v_owner_expr := case
      when v_uid_type = 'uuid' then 'user_id = auth.uid()'
      else 'user_id::text = auth.uid()::text'
    end;

    execute 'drop policy if exists "beta_game_progress_owner_all" on public.game_progress';
    execute format(
      'create policy "beta_game_progress_owner_all" on public.game_progress for all to authenticated using (%s) with check (%s)',
      v_owner_expr,
      v_owner_expr
    );
  end if;
end
$$;

-- =============================================================================
-- 8. Self-Service Account Deletion RPC (SECURITY DEFINER, set search_path = '')
-- =============================================================================
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  delete from auth.users where id = v_uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- =============================================================================
-- 9. Verification Queries (Run after applying above to audit live DB state)
-- =============================================================================

-- 9a. Confirm RLS is enabled on EVERY table in the public schema
select
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
order by c.relname;

-- 9b. Inspect every policy in public and whether it references auth.uid()
select
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check,
  (
    coalesce(qual, '') ilike '%auth.uid()%'
    or coalesce(with_check, '') ilike '%auth.uid()%'
  ) as uses_auth_uid
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

-- 9c. Flag ANY policy in public whose qual (or with_check) is unconditionally true
--     Expected: 0 rows. Review and remove any pre-existing permissive 'true' policies.
select
  schemaname,
  tablename,
  policyname,
  roles,
  cmd,
  qual,
  with_check
from pg_policies
where schemaname = 'public'
  and (
    lower(btrim(coalesce(qual, ''))) in ('true', '(true)')
    or lower(btrim(coalesce(with_check, ''))) in ('true', '(true)')
  )
order by tablename, policyname;

-- 9d. Confirm anon has zero table grants on public tables (expected: 0 rows)
select
  table_schema,
  table_name,
  grantee,
  privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'PUBLIC')
order by table_name, grantee, privilege_type;
