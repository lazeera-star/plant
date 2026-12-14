-- =============================================================================
-- PLANTIFY Mobile-First Web Push & Reminder Sync SQL (Additive & Idempotent)
-- =============================================================================
-- Safe to run multiple times in Supabase SQL Editor.
-- Does NOT modify or drop existing tables, columns, or rows.
-- Strict owner-only Row-Level Security (auth.uid() = user_id) with NO service
-- role key and NO anonymous grants.
-- =============================================================================

create extension if not exists pgcrypto;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  platform text not null default 'desktop',
  is_standalone boolean not null default false,
  timezone text not null default 'UTC',
  quiet_hours_enabled boolean not null default true,
  quiet_hours_start text not null default '22:30',
  quiet_hours_end text not null default '07:00',
  vacation_mode boolean not null default false,
  caretaker_configured boolean not null default false,
  user_agent text not null default '',
  last_notified_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, endpoint)
);

alter table public.push_subscriptions add column if not exists platform text not null default 'desktop';
alter table public.push_subscriptions add column if not exists is_standalone boolean not null default false;
alter table public.push_subscriptions add column if not exists timezone text not null default 'UTC';
alter table public.push_subscriptions add column if not exists quiet_hours_enabled boolean not null default true;
alter table public.push_subscriptions add column if not exists quiet_hours_start text not null default '22:30';
alter table public.push_subscriptions add column if not exists quiet_hours_end text not null default '07:00';
alter table public.push_subscriptions add column if not exists vacation_mode boolean not null default false;
alter table public.push_subscriptions add column if not exists caretaker_configured boolean not null default false;
alter table public.push_subscriptions add column if not exists user_agent text not null default '';
alter table public.push_subscriptions add column if not exists last_notified_date date;
alter table public.push_subscriptions add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions (user_id, updated_at desc);

alter table public.push_subscriptions enable row level security;
revoke all on table public.push_subscriptions from public, anon;
grant select, insert, update, delete on table public.push_subscriptions to authenticated;

drop policy if exists "Users can select their own push subscriptions" on public.push_subscriptions;
create policy "Users can select their own push subscriptions"
  on public.push_subscriptions
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own push subscriptions" on public.push_subscriptions;
create policy "Users can insert their own push subscriptions"
  on public.push_subscriptions
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own push subscriptions" on public.push_subscriptions;
create policy "Users can update their own push subscriptions"
  on public.push_subscriptions
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own push subscriptions" on public.push_subscriptions;
create policy "Users can delete their own push subscriptions"
  on public.push_subscriptions
  for delete
  to authenticated
  using (auth.uid() = user_id);

create table if not exists public.scheduled_push_reminders (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  plant_id text not null,
  plant_name text not null,
  task_type text not null,
  scheduled_date text not null,
  recommended_time text not null,
  instructions text not null default '',
  reminder_kind text not null default 'care',
  delivered_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_scheduled_push_reminders_user_date
  on public.scheduled_push_reminders (user_id, scheduled_date, recommended_time);

alter table public.scheduled_push_reminders enable row level security;
revoke all on table public.scheduled_push_reminders from public, anon;
grant select, insert, update, delete on table public.scheduled_push_reminders to authenticated;

drop policy if exists "Users can select their own scheduled reminders" on public.scheduled_push_reminders;
create policy "Users can select their own scheduled reminders"
  on public.scheduled_push_reminders
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own scheduled reminders" on public.scheduled_push_reminders;
create policy "Users can insert their own scheduled reminders"
  on public.scheduled_push_reminders
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own scheduled reminders" on public.scheduled_push_reminders;
create policy "Users can update their own scheduled reminders"
  on public.scheduled_push_reminders
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own scheduled reminders" on public.scheduled_push_reminders;
create policy "Users can delete their own scheduled reminders"
  on public.scheduled_push_reminders
  for delete
  to authenticated
  using (auth.uid() = user_id);
