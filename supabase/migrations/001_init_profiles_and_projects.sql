-- BriefReady Round 3 Phase 1: Profiles, Projects, Explicit Privileges & Row Level Security
-- Safe to run once on a fresh Supabase project via SQL Editor or Supabase CLI (`supabase db push`).
-- Operates cleanly within Supabase Free Plan limits (500 MB DB, 50,000 MAU).
-- Enforces BOTH layers required by Supabase Data API:
--   1. Schema USAGE and least-privilege table GRANT/REVOKE controls (no anon table access).
--   2. Strict Row Level Security (RLS) + FORCE ROW LEVEL SECURITY owner policies.

-- ---------------------------------------------------------------------------
-- 1. Schema USAGE privilege for authenticated Data API access
-- Preserves existing Supabase public-schema defaults while guaranteeing authenticated USAGE.
-- ---------------------------------------------------------------------------
grant usage on schema public to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Shared updated_at trigger helper
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. User profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_display_name_len check (char_length(display_name) <= 120)
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row
  execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(
      coalesce(
        nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
        split_part(coalesce(new.email, ''), '@', 1),
        ''
      ),
      120
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- Least-privilege table grants on public.profiles:
--   * Revoke all privileges from PUBLIC, anon, authenticated, and service_role first.
--   * Grant only SELECT, INSERT, UPDATE to authenticated (no DELETE; rows cascade via auth.users).
--   * Grant no anonymous or service_role table privileges.
revoke all on table public.profiles from public, anon, authenticated, service_role;
grant select, insert, update on table public.profiles to authenticated;

alter table public.profiles enable row level security;
alter table public.profiles force row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles
  for insert
  to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- ---------------------------------------------------------------------------
-- 4. Durable user-owned projects
-- Designed cleanly so Phase 2/3 can add client review links, project versions,
-- traceability edges, and shared client responses via foreign keys to projects(id).
-- ---------------------------------------------------------------------------
create table if not exists public.projects (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_name text not null,
  project_type text not null default '',
  snippet text not null default '',
  schema_version integer not null default 1,
  version integer not null default 1,
  readiness_score integer not null default 0,
  readiness_classification text not null default 'Not Ready',
  unresolved_decisions integer not null default 0,
  total_decisions integer not null default 0,
  is_example boolean not null default false,
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint projects_id_len check (char_length(id) between 1 and 128),
  constraint projects_name_len check (char_length(project_name) between 1 and 200),
  constraint projects_schema_version_pos check (schema_version >= 1),
  constraint projects_version_pos check (version >= 1),
  constraint projects_readiness_bounds check (readiness_score between 0 and 100),
  constraint projects_decision_counts check (
    unresolved_decisions >= 0 and total_decisions >= 0
  ),
  constraint projects_state_is_object check (jsonb_typeof(state) = 'object')
);

create index if not exists idx_projects_owner_updated
  on public.projects (owner_id, updated_at desc);

create index if not exists idx_projects_owner_id_version
  on public.projects (owner_id, id, version);

drop trigger if exists trg_projects_updated_at on public.projects;
create trigger trg_projects_updated_at
  before update on public.projects
  for each row
  execute function public.set_updated_at();

-- Least-privilege table grants on public.projects:
--   * Revoke all privileges from PUBLIC, anon, authenticated, and service_role first.
--   * Grant SELECT, INSERT, UPDATE, DELETE to authenticated.
--   * Grant no anonymous or service_role table privileges.
revoke all on table public.projects from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.projects to authenticated;

alter table public.projects enable row level security;
alter table public.projects force row level security;

drop policy if exists "projects_select_own" on public.projects;
create policy "projects_select_own"
  on public.projects
  for select
  to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists "projects_insert_own" on public.projects;
create policy "projects_insert_own"
  on public.projects
  for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "projects_update_own" on public.projects;
create policy "projects_update_own"
  on public.projects
  for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "projects_delete_own" on public.projects;
create policy "projects_delete_own"
  on public.projects
  for delete
  to authenticated
  using ((select auth.uid()) = owner_id);
