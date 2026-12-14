-- PLANTIFY Supabase PostgreSQL Schema & Row-Level Security Policies
-- Tables: public.profiles, public.plants, and public.plant_knowledge_chunks (pgvector RAG)

create extension if not exists pgcrypto;
create extension if not exists vector;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  caretaker_name text not null default '',
  caretaker_phone text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.profiles add column if not exists full_name text not null default '';

alter table public.profiles enable row level security;

drop policy if exists "Users can view their own profile" on public.profiles;
create policy "Users can view their own profile"
  on public.profiles
  for select
  using (auth.uid() = id);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles
  for insert
  with check (auth.uid() = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles
  for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

create table if not exists public.plants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  task_type text not null default 'watering',
  frequency_days integer not null default 7 check (frequency_days >= 1),
  next_due_date date not null,
  completed_today boolean not null default false,
  image_url text,
  created_at timestamptz not null default now()
);

alter table public.plants add column if not exists image_url text;

create index if not exists idx_plants_user_due_date
  on public.plants (user_id, next_due_date asc);

alter table public.plants enable row level security;

drop policy if exists "Users can select their own plants" on public.plants;
create policy "Users can select their own plants"
  on public.plants
  for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own plants" on public.plants;
create policy "Users can insert their own plants"
  on public.plants
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own plants" on public.plants;
create policy "Users can update their own plants"
  on public.plants
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own plants" on public.plants;
create policy "Users can delete their own plants"
  on public.plants
  for delete
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- pgvector RAG: Plant Knowledge Chunks (768-dim Gemini embeddings)
-- ---------------------------------------------------------------------------
create table if not exists public.plant_knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plant_id text not null,
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  embedding vector(768) not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_plant_knowledge_chunks_user_plant
  on public.plant_knowledge_chunks (user_id, plant_id);

create index if not exists idx_plant_knowledge_chunks_embedding_hnsw
  on public.plant_knowledge_chunks
  using hnsw (embedding vector_cosine_ops);

alter table public.plant_knowledge_chunks enable row level security;

drop policy if exists "Users can select their own plant chunks" on public.plant_knowledge_chunks;
create policy "Users can select their own plant chunks"
  on public.plant_knowledge_chunks
  for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own plant chunks" on public.plant_knowledge_chunks;
create policy "Users can insert their own plant chunks"
  on public.plant_knowledge_chunks
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own plant chunks" on public.plant_knowledge_chunks;
create policy "Users can update their own plant chunks"
  on public.plant_knowledge_chunks
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own plant chunks" on public.plant_knowledge_chunks;
create policy "Users can delete their own plant chunks"
  on public.plant_knowledge_chunks
  for delete
  using (auth.uid() = user_id);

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

grant execute on function public.match_plant_chunks(vector(768), float, int) to authenticated;

-- ---------------------------------------------------------------------------
-- AI Auto-Fill Plant Care Guides Cache (user-scoped RLS)
-- ---------------------------------------------------------------------------
create table if not exists public.plant_care_guides_cache (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plant_key text not null,
  language text not null check (language in ('en', 'hi')),
  common_name text not null,
  scientific_name text not null default '',
  guide jsonb not null,
  updated_at timestamptz not null default now(),
  unique (user_id, plant_key, language)
);

create index if not exists idx_plant_care_guides_cache_lookup
  on public.plant_care_guides_cache (user_id, language, plant_key);

alter table public.plant_care_guides_cache enable row level security;

drop policy if exists "Users can select their own care guides cache" on public.plant_care_guides_cache;
create policy "Users can select their own care guides cache"
  on public.plant_care_guides_cache
  for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own care guides cache" on public.plant_care_guides_cache;
create policy "Users can insert their own care guides cache"
  on public.plant_care_guides_cache
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own care guides cache" on public.plant_care_guides_cache;
create policy "Users can update their own care guides cache"
  on public.plant_care_guides_cache
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own care guides cache" on public.plant_care_guides_cache;
create policy "Users can delete their own care guides cache"
  on public.plant_care_guides_cache
  for delete
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Per-User Daily Gemini Quota (RLS + Atomic Increment RPC)
-- ---------------------------------------------------------------------------
create table if not exists public.gemini_daily_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null default (timezone('utc', now()))::date,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date)
);

alter table public.gemini_daily_usage enable row level security;

drop policy if exists "Users can view their own daily Gemini usage" on public.gemini_daily_usage;
create policy "Users can view their own daily Gemini usage"
  on public.gemini_daily_usage
  for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own daily Gemini usage" on public.gemini_daily_usage;
create policy "Users can insert their own daily Gemini usage"
  on public.gemini_daily_usage
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own daily Gemini usage" on public.gemini_daily_usage;
create policy "Users can update their own daily Gemini usage"
  on public.gemini_daily_usage
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create or replace function public.consume_gemini_daily_quota(
  p_daily_limit integer default 40
)
returns table (
  allowed boolean,
  current_count integer,
  daily_limit integer,
  reset_at timestamptz
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_daily_limit, 40), 500));
  v_today date := (timezone('utc', now()))::date;
  v_reset timestamptz := ((timezone('utc', now()))::date + interval '1 day') at time zone 'UTC';
  v_count integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- Atomic upsert: increments only while request_count < v_limit
  insert into public.gemini_daily_usage (user_id, usage_date, request_count, updated_at)
  values (v_uid, v_today, 1, now())
  on conflict (user_id, usage_date) do update
    set request_count = public.gemini_daily_usage.request_count + 1,
        updated_at = now()
    where public.gemini_daily_usage.request_count < v_limit
  returning public.gemini_daily_usage.request_count into v_count;

  if found then
    return query select true, v_count, v_limit, v_reset;
    return;
  end if;

  select u.request_count into v_count
  from public.gemini_daily_usage u
  where u.user_id = v_uid and u.usage_date = v_today;

  return query select false, coalesce(v_count, v_limit), v_limit, v_reset;
end;
$$;

grant execute on function public.consume_gemini_daily_quota(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Private Storage Bucket for User Plant Photos (RLS: auth.uid()/... only)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'plant-photos',
  'plant-photos',
  false,
  3145728,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users can read their own plant photos" on storage.objects;
create policy "Users can read their own plant photos"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'plant-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can upload their own plant photos" on storage.objects;
create policy "Users can upload their own plant photos"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'plant-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can update their own plant photos" on storage.objects;
create policy "Users can update their own plant photos"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'plant-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'plant-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can delete their own plant photos" on storage.objects;
create policy "Users can delete their own plant photos"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'plant-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ---------------------------------------------------------------------------
-- Self-Service Account Deletion (SECURITY DEFINER, cascades all user tables)
-- Note: profiles, plants, plant_knowledge_chunks, plant_care_guides_cache,
-- and gemini_daily_usage all reference auth.users(id) with ON DELETE CASCADE.
-- ---------------------------------------------------------------------------
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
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

revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;
