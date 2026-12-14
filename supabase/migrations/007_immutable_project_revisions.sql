-- BriefReady Client Feedback Intelligence (Phase 1)
-- Migration 007: Canonical State Hashing, Immutable Project Revisions, Initial Backfill & Safe RPCs
--
-- Apply AFTER Migrations 001-006 and BEFORE deploying the updated backend that uses
-- `public.create_cloud_project_with_initial_revision(...)`.
--
-- Compatibility behavior during transition (until Migration 008 runs after backend deployment):
--   * Keeps `public.projects.current_revision_id` nullable so any still-running older backend
--     instances creating rows via direct POST do not fail before backend rollout finishes.
--   * Preserves `INSERT` privilege on `public.projects` for `authenticated` temporarily, while
--     protecting `state_hash`, `current_revision_id`, `owner_id`, `id`, and `created_at`
--     from client tampering via column-level UPDATE privileges and triggers.
--   * Migration 008 runs a catch-up backfill, verifies invariants, sets NOT NULL, and revokes
--     direct `INSERT` on `public.projects`.

begin;

-- ---------------------------------------------------------------------------
-- 1. Verify PostgreSQL built-in SHA-256 support exists in pg_catalog
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'pg_catalog'
      and p.proname = 'sha256'
  ) then
    raise exception 'PostgreSQL built-in pg_catalog.sha256(bytea) is required for canonical state hashing.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Authoritative canonical state hashing function
--    Uses built-in pg_catalog.sha256 over deterministic JSONB text normalization
--    covering hash_format_version, schema_version, and persisted project state.
-- ---------------------------------------------------------------------------
create or replace function public.compute_project_state_hash(
  p_schema_version integer,
  p_state jsonb
)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'hash_format_version', 1,
          'schema_version', p_schema_version,
          'state', coalesce(p_state, '{}'::jsonb)
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );
$$;

revoke all on function public.compute_project_state_hash(integer, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.compute_project_state_hash(integer, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Extend public.projects with state_hash, current_revision_id, and (id, owner_id) key
-- ---------------------------------------------------------------------------
alter table public.projects
  add column if not exists state_hash text,
  add column if not exists current_revision_id text;

update public.projects
set state_hash = public.compute_project_state_hash(schema_version, state)
where state_hash is null
   or state_hash is distinct from public.compute_project_state_hash(schema_version, state);

alter table public.projects
  alter column state_hash set not null;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'projects_state_hash_hex'
      and conrelid = 'public.projects'::regclass
  ) then
    alter table public.projects
      add constraint projects_state_hash_hex
      check (state_hash ~ '^[0-9a-f]{64}$');
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'uq_projects_id_owner'
      and conrelid = 'public.projects'::regclass
  ) then
    alter table public.projects
      add constraint uq_projects_id_owner unique (id, owner_id);
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Immutable project revisions table
-- ---------------------------------------------------------------------------
create table if not exists public.project_revisions (
  id text primary key,
  project_id text not null,
  owner_id uuid not null,
  revision_number integer not null,
  revision_kind text not null,
  status text not null default 'draft',
  label text not null default '',
  snapshot_project_name text not null,
  snapshot_project_type text not null default '',
  snapshot_snippet text not null default '',
  snapshot_readiness_score integer not null default 0,
  snapshot_readiness_classification text not null default 'Not Ready',
  snapshot_unresolved_decisions integer not null default 0,
  snapshot_total_decisions integer not null default 0,
  parent_revision_id text null,
  restored_from_revision_id text null,
  base_project_version integer not null,
  base_state_hash text not null,
  snapshot_schema_version integer not null default 1,
  snapshot_state jsonb not null,
  snapshot_hash text not null,
  created_at timestamptz not null default now(),
  approved_at timestamptz null,
  approved_by uuid null references auth.users(id) on delete set null,
  discarded_at timestamptz null,
  discarded_by uuid null references auth.users(id) on delete set null,
  constraint project_revisions_id_len check (char_length(id) between 1 and 128),
  constraint project_revisions_num_pos check (revision_number >= 1),
  constraint project_revisions_kind_valid check (
    revision_kind in ('initial', 'manual_checkpoint', 'feedback_rerun', 'restore')
  ),
  constraint project_revisions_status_valid check (
    status in ('draft', 'approved', 'discarded')
  ),
  constraint project_revisions_name_len check (char_length(snapshot_project_name) between 1 and 200),
  constraint project_revisions_project_type_len check (char_length(snapshot_project_type) <= 200),
  constraint project_revisions_snippet_len check (char_length(snapshot_snippet) <= 200),
  constraint project_revisions_readiness_bounds check (snapshot_readiness_score between 0 and 100),
  constraint project_revisions_readiness_class_valid check (
    snapshot_readiness_classification in (
      'Not Ready',
      'Needs Clarification',
      'Ready for Estimation',
      'Ready for Agreement'
    )
  ),
  constraint project_revisions_readiness_coherent check (
    (snapshot_readiness_score >= 85 and snapshot_readiness_classification = 'Ready for Agreement')
    or (snapshot_readiness_score between 70 and 84 and snapshot_readiness_classification = 'Ready for Estimation')
    or (snapshot_readiness_score between 40 and 69 and snapshot_readiness_classification = 'Needs Clarification')
    or (snapshot_readiness_score between 0 and 39 and snapshot_readiness_classification = 'Not Ready')
  ),
  constraint project_revisions_decision_counts check (
    snapshot_unresolved_decisions >= 0
    and snapshot_total_decisions >= 0
    and snapshot_unresolved_decisions <= snapshot_total_decisions
  ),
  constraint project_revisions_label_len check (char_length(label) <= 200),
  constraint project_revisions_base_version_pos check (base_project_version >= 1),
  constraint project_revisions_base_hash_hex check (base_state_hash ~ '^[0-9a-f]{64}$'),
  constraint project_revisions_schema_pos check (snapshot_schema_version >= 1),
  constraint project_revisions_state_is_object check (jsonb_typeof(snapshot_state) = 'object'),
  constraint project_revisions_snapshot_hash_hex check (snapshot_hash ~ '^[0-9a-f]{64}$'),
  constraint project_revisions_approval_consistency check (
    (status = 'approved' and approved_at is not null and discarded_at is null)
    or (status = 'discarded' and discarded_at is not null and approved_at is null)
    or (
      status = 'draft'
      and approved_at is null
      and approved_by is null
      and discarded_at is null
      and discarded_by is null
    )
  ),
  constraint project_revisions_restore_ref check (
    (revision_kind = 'restore' and restored_from_revision_id is not null)
    or (revision_kind <> 'restore' and restored_from_revision_id is null)
  ),
  constraint uq_project_revisions_project_id unique (project_id, id),
  constraint uq_project_revisions_project_num unique (project_id, revision_number),
  constraint fk_project_revisions_project_owner
    foreign key (project_id, owner_id)
    references public.projects(id, owner_id)
    on delete cascade,
  constraint fk_project_revisions_parent_same_project
    foreign key (project_id, parent_revision_id)
    references public.project_revisions(project_id, id)
    deferrable initially deferred,
  constraint fk_project_revisions_restore_same_project
    foreign key (project_id, restored_from_revision_id)
    references public.project_revisions(project_id, id)
    deferrable initially deferred
);

create index if not exists idx_project_revisions_project_num_desc
  on public.project_revisions (project_id, revision_number desc);

create unique index if not exists idx_project_revisions_one_open_draft
  on public.project_revisions (project_id)
  where (status = 'draft');

-- Composite FK ensuring projects.current_revision_id always points to a revision
-- belonging to the exact same project.
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'fk_projects_current_revision_same_project'
      and conrelid = 'public.projects'::regclass
  ) then
    alter table public.projects
      add constraint fk_projects_current_revision_same_project
      foreign key (id, current_revision_id)
      references public.project_revisions(project_id, id)
      deferrable initially deferred;
  end if;
end
$$;

-- Least-privilege grants + strict owner SELECT RLS on public.project_revisions.
-- No direct INSERT, UPDATE, or DELETE privileges for authenticated, anon, or service_role.
revoke all on table public.project_revisions
  from public, anon, authenticated, service_role;
grant select on table public.project_revisions to authenticated;

alter table public.project_revisions enable row level security;
alter table public.project_revisions force row level security;

drop policy if exists "project_revisions_select_own" on public.project_revisions;
create policy "project_revisions_select_own"
  on public.project_revisions
  for select
  to authenticated
  using (
    (select auth.uid()) = owner_id
    and exists (
      select 1
      from public.projects p
      where p.id = project_revisions.project_id
        and p.owner_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Triggers and shared metadata coherence rules enforcing canonical hashing,
--    server column protection, and revision immutability
-- ---------------------------------------------------------------------------
create or replace function public.assert_project_metadata_coherent(
  p_project_type text,
  p_readiness_score integer,
  p_readiness_classification text,
  p_unresolved_decisions integer,
  p_total_decisions integer,
  p_state jsonb
)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_expected_class text;
  v_state_type text;
  v_ledger_total integer;
  v_ledger_unresolved integer;
begin
  if p_readiness_score is null or p_readiness_score < 0 or p_readiness_score > 100 then
    raise exception 'PROJECT_METADATA_CONFLICT: readiness_score must be between 0 and 100.';
  end if;

  v_expected_class := case
    when p_readiness_score >= 85 then 'Ready for Agreement'
    when p_readiness_score >= 70 then 'Ready for Estimation'
    when p_readiness_score >= 40 then 'Needs Clarification'
    else 'Not Ready'
  end;

  if p_readiness_classification is distinct from v_expected_class then
    raise exception 'PROJECT_METADATA_CONFLICT: readiness_classification (%) does not match readiness_score (%).',
      p_readiness_classification, p_readiness_score;
  end if;

  if coalesce(p_unresolved_decisions, -1) < 0
     or coalesce(p_total_decisions, -1) < 0
     or p_unresolved_decisions > p_total_decisions then
    raise exception 'PROJECT_METADATA_CONFLICT: unresolved_decisions cannot exceed total_decisions or be negative.';
  end if;

  if pg_catalog.jsonb_typeof(p_state) = 'object'
     and pg_catalog.jsonb_typeof(p_state->'analysis') = 'object' then
    v_state_type := pg_catalog.left(
      pg_catalog.btrim(coalesce(p_state->'analysis'->>'project_type', '')),
      200
    );
    if v_state_type <> ''
       and pg_catalog.btrim(coalesce(p_project_type, '')) <> ''
       and pg_catalog.btrim(p_project_type) <> v_state_type then
      raise exception 'PROJECT_METADATA_CONFLICT: project_type (%) contradicts analysis.project_type (%).',
        p_project_type, v_state_type;
    end if;
  end if;

  if pg_catalog.jsonb_typeof(p_state) = 'object'
     and pg_catalog.jsonb_typeof(p_state->'decisionLedger') = 'array' then
    v_ledger_total := pg_catalog.jsonb_array_length(p_state->'decisionLedger');
    select pg_catalog.count(*)::integer
    into v_ledger_unresolved
    from pg_catalog.jsonb_array_elements(p_state->'decisionLedger') as entry
    where coalesce(entry->>'status', 'Unresolved') not in ('Confirmed', 'Rejected');

    if p_total_decisions <> v_ledger_total
       or p_unresolved_decisions <> v_ledger_unresolved then
      raise exception 'PROJECT_METADATA_CONFLICT: decision counts (% / %) contradict decisionLedger (% / %).',
        p_unresolved_decisions, p_total_decisions, v_ledger_unresolved, v_ledger_total;
    end if;
  end if;

  if coalesce(p_unresolved_decisions, 0) > 0 and p_readiness_score >= 85 then
    raise exception 'PROJECT_METADATA_CONFLICT: readiness_score cannot reach Ready for Agreement with unresolved decisions.';
  end if;
end;
$$;

revoke all on function public.assert_project_metadata_coherent(
  text, integer, text, integer, integer, jsonb
) from public, anon, authenticated, service_role;
grant execute on function public.assert_project_metadata_coherent(
  text, integer, text, integer, integer, jsonb
) to authenticated;

create or replace function public.sync_and_protect_project_row()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_caller_is_privileged boolean := current_user not in ('anon', 'authenticated', 'service_role');
  v_rev_status text;
begin
  -- Always ignore any caller-supplied state_hash and compute canonically in Postgres
  new.state_hash := public.compute_project_state_hash(new.schema_version, new.state);

  if tg_op = 'INSERT' then
    if not v_caller_is_privileged then
      if new.schema_version is distinct from 1 then
        raise exception 'PROJECT_SCHEMA_UNSUPPORTED: Only schema_version = 1 is supported.';
      end if;
      -- Direct transition inserts (prior to 008) cannot forge a current_revision_id
      new.current_revision_id := null;
    end if;
    return new;
  end if;

  if not v_caller_is_privileged then
    if new.id is distinct from old.id then
      raise exception 'PROJECT_COLUMN_IMMUTABLE: project id cannot be changed.';
    end if;
    if new.owner_id is distinct from old.owner_id then
      raise exception 'PROJECT_COLUMN_IMMUTABLE: owner_id cannot be reassigned.';
    end if;
    if new.created_at is distinct from old.created_at then
      raise exception 'PROJECT_COLUMN_IMMUTABLE: created_at cannot be modified.';
    end if;
    if new.is_example is distinct from old.is_example then
      raise exception 'PROJECT_COLUMN_IMMUTABLE: is_example cannot be changed after creation.';
    end if;
    if new.schema_version is distinct from old.schema_version then
      raise exception 'PROJECT_COLUMN_IMMUTABLE: schema_version can only change through controlled server operations.';
    end if;
    if new.current_revision_id is distinct from old.current_revision_id then
      raise exception 'PROJECT_COLUMN_IMMUTABLE: current_revision_id can only change through revision RPCs.';
    end if;
    if new.version is distinct from old.version + 1 then
      raise exception 'PROJECT_VERSION_TAMPERED: Direct project updates must increment version by exactly 1.';
    end if;
    perform public.assert_project_metadata_coherent(
      new.project_type,
      new.readiness_score,
      new.readiness_classification,
      new.unresolved_decisions,
      new.total_decisions,
      new.state
    );
  elsif new.current_revision_id is not null then
    select r.status
    into v_rev_status
    from public.project_revisions r
    where r.project_id = new.id
      and r.id = new.current_revision_id;

    if v_rev_status is null or v_rev_status <> 'approved' then
      raise exception 'INVALID_CURRENT_REVISION: current_revision_id must reference an approved revision of the same project.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.sync_and_protect_project_row()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_projects_01_protect_and_hash on public.projects;
create trigger trg_projects_01_protect_and_hash
  before insert or update on public.projects
  for each row
  execute function public.sync_and_protect_project_row();

create or replace function public.guard_project_revision_immutability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expected_hash text;
  v_parent_exists boolean;
  v_restore_status text;
begin
  if tg_op = 'INSERT' then
    v_expected_hash := public.compute_project_state_hash(
      new.snapshot_schema_version,
      new.snapshot_state
    );
    if new.snapshot_hash is distinct from v_expected_hash then
      raise exception 'REVISION_HASH_MISMATCH: snapshot_hash does not match canonical snapshot_state hash.';
    end if;
    if new.revision_kind = 'restore' then
      select r.status
      into v_restore_status
      from public.project_revisions r
      where r.project_id = new.project_id
        and r.id = new.restored_from_revision_id;
      if v_restore_status is distinct from 'approved' then
        raise exception 'INVALID_RESTORE_SOURCE: Historical restoration must target an approved revision of the same project.';
      end if;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    -- Permit cascading cleanup strictly when the parent projects row no longer exists
    -- (e.g. owner project deletion or account cascade delete); block standalone deletes.
    select exists(
      select 1 from public.projects p where p.id = old.project_id
    )
    into v_parent_exists;

    if v_parent_exists then
      raise exception 'REVISION_DELETE_FORBIDDEN: Individual project revisions cannot be deleted directly.';
    end if;
    return old;
  end if;

  -- UPDATE path: historical approved and discarded snapshots are strictly immutable
  if old.status in ('approved', 'discarded') then
    raise exception 'REVISION_IMMUTABLE: Historical % revisions cannot be modified.', old.status;
  end if;

  -- Only permitted transitions from draft are draft -> approved or draft -> discarded
  if new.status not in ('approved', 'discarded') then
    raise exception 'INVALID_REVISION_TRANSITION: Draft revisions may only transition to approved or discarded.';
  end if;

  if new.id is distinct from old.id
     or new.project_id is distinct from old.project_id
     or new.owner_id is distinct from old.owner_id
     or new.revision_number is distinct from old.revision_number
     or new.revision_kind is distinct from old.revision_kind
     or new.label is distinct from old.label
     or new.snapshot_project_name is distinct from old.snapshot_project_name
     or new.snapshot_project_type is distinct from old.snapshot_project_type
     or new.snapshot_snippet is distinct from old.snapshot_snippet
     or new.snapshot_readiness_score is distinct from old.snapshot_readiness_score
     or new.snapshot_readiness_classification is distinct from old.snapshot_readiness_classification
     or new.snapshot_unresolved_decisions is distinct from old.snapshot_unresolved_decisions
     or new.snapshot_total_decisions is distinct from old.snapshot_total_decisions
     or new.parent_revision_id is distinct from old.parent_revision_id
     or new.restored_from_revision_id is distinct from old.restored_from_revision_id
     or new.base_project_version is distinct from old.base_project_version
     or new.base_state_hash is distinct from old.base_state_hash
     or new.snapshot_schema_version is distinct from old.snapshot_schema_version
     or new.snapshot_state is distinct from old.snapshot_state
     or new.snapshot_hash is distinct from old.snapshot_hash
     or new.created_at is distinct from old.created_at then
    raise exception 'REVISION_SNAPSHOT_IMMUTABLE: Revision snapshot content and provenance fields cannot be modified.';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_project_revision_immutability()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_project_revisions_guard on public.project_revisions;
create trigger trg_project_revisions_guard
  before insert or update or delete on public.project_revisions
  for each row
  execute function public.guard_project_revision_immutability();

-- Restrict direct authenticated UPDATE on public.projects to working-state/summary columns only.
-- Keeps version strictly bounded by sync_and_protect_project_row() (NEW.version = OLD.version + 1),
-- and excludes id, owner_id, schema_version, state_hash, current_revision_id, is_example, created_at, updated_at.
-- Keeps INSERT temporarily granted during 007 compatibility transition until Migration 008.
revoke update on table public.projects
  from public, anon, authenticated, service_role;
grant update (
  project_name,
  project_type,
  snippet,
  version,
  readiness_score,
  readiness_classification,
  unresolved_decisions,
  total_decisions,
  state
) on table public.projects to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Backfill existing projects with initial approved Revision 1 atomically
-- ---------------------------------------------------------------------------
do $$
declare
  v_proj record;
  v_rev_id text;
  v_hash text;
begin

  for v_proj in
    select p.*
    from public.projects p
    order by p.id
    for update
  loop
    v_hash := public.compute_project_state_hash(v_proj.schema_version, v_proj.state);

    select r.id
    into v_rev_id
    from public.project_revisions r
    where r.project_id = v_proj.id
      and r.revision_number = 1;

    if v_rev_id is null then
      v_rev_id := 'rev_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
      insert into public.project_revisions (
        id,
        project_id,
        owner_id,
        revision_number,
        revision_kind,
        status,
        label,
        snapshot_project_name,
        snapshot_project_type,
        snapshot_snippet,
        snapshot_readiness_score,
        snapshot_readiness_classification,
        snapshot_unresolved_decisions,
        snapshot_total_decisions,
        parent_revision_id,
        restored_from_revision_id,
        base_project_version,
        base_state_hash,
        snapshot_schema_version,
        snapshot_state,
        snapshot_hash,
        created_at,
        approved_at,
        approved_by
      )
      values (
        v_rev_id,
        v_proj.id,
        v_proj.owner_id,
        1,
        'initial',
        'approved',
        'Initial Approved Revision',
        v_proj.project_name,
        coalesce(v_proj.project_type, ''),
        coalesce(v_proj.snippet, ''),
        v_proj.readiness_score,
        case
          when v_proj.readiness_score >= 85 then 'Ready for Agreement'
          when v_proj.readiness_score >= 70 then 'Ready for Estimation'
          when v_proj.readiness_score >= 40 then 'Needs Clarification'
          else 'Not Ready'
        end,
        v_proj.unresolved_decisions,
        greatest(v_proj.total_decisions, v_proj.unresolved_decisions),
        null,
        null,
        v_proj.version,
        v_hash,
        v_proj.schema_version,
        v_proj.state,
        v_hash,
        v_proj.created_at,
        coalesce(v_proj.updated_at, v_proj.created_at, pg_catalog.now()),
        v_proj.owner_id
      );
    end if;

    if v_proj.current_revision_id is null
       or v_proj.state_hash is distinct from v_hash
       or v_proj.total_decisions < v_proj.unresolved_decisions
       or v_proj.readiness_classification is distinct from (
         case
           when v_proj.readiness_score >= 85 then 'Ready for Agreement'
           when v_proj.readiness_score >= 70 then 'Ready for Estimation'
           when v_proj.readiness_score >= 40 then 'Needs Clarification'
           else 'Not Ready'
         end
       ) then
      update public.projects
      set current_revision_id = coalesce(v_proj.current_revision_id, v_rev_id),
          state_hash = v_hash,
          total_decisions = greatest(v_proj.total_decisions, v_proj.unresolved_decisions),
          readiness_classification = case
            when v_proj.readiness_score >= 85 then 'Ready for Agreement'
            when v_proj.readiness_score >= 70 then 'Ready for Estimation'
            when v_proj.readiness_score >= 40 then 'Needs Clarification'
            else 'Not Ready'
          end
      where id = v_proj.id;
    end if;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Atomic Owner Revision RPCs (SECURITY DEFINER, search_path = '', auth.uid())
-- ---------------------------------------------------------------------------

-- 7a. Atomic project creation + initial approved Revision 1
create or replace function public.create_cloud_project_with_initial_revision(
  p_project_id text,
  p_project_name text,
  p_project_type text,
  p_snippet text,
  p_schema_version integer,
  p_readiness_score integer,
  p_readiness_classification text,
  p_unresolved_decisions integer,
  p_total_decisions integer,
  p_is_example boolean,
  p_state jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing_owner uuid;
  v_rev_id text;
  v_hash text;
  v_now timestamptz := pg_catalog.now();
  v_project public.projects%rowtype;
  v_proj_name text;
  v_proj_type text;
  v_snippet text;
  v_score integer;
  v_class text;
  v_unres integer;
  v_tot integer;
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;

  if p_project_id is null or pg_catalog.char_length(pg_catalog.btrim(p_project_id)) = 0 then
    raise exception 'BRIEFREADY_INVALID_STATE: Project identifier cannot be empty.';
  end if;

  if coalesce(p_schema_version, 1) <> 1 then
    raise exception 'BRIEFREADY_INVALID_STATE: Unsupported schema_version (%). Current supported schema_version is 1.', p_schema_version;
  end if;

  v_proj_name := pg_catalog.left(pg_catalog.btrim(coalesce(p_project_name, '')), 200);
  if pg_catalog.char_length(v_proj_name) = 0 then
    raise exception 'BRIEFREADY_INVALID_STATE: Project name cannot be empty.';
  end if;

  select p.owner_id
  into v_existing_owner
  from public.projects p
  where p.id = p_project_id;

  if v_existing_owner is not null then
    if v_existing_owner <> v_uid then
      raise exception 'BRIEFREADY_FORBIDDEN: Project identifier is not accessible.';
    end if;
    raise exception 'BRIEFREADY_VERSION_CONFLICT: Project already exists in cloud storage.';
  end if;

  v_proj_type := pg_catalog.left(
    coalesce(
      nullif(pg_catalog.btrim(coalesce(p_project_type, '')), ''),
      case
        when pg_catalog.jsonb_typeof(p_state) = 'object'
             and pg_catalog.jsonb_typeof(p_state->'analysis') = 'object'
          then nullif(pg_catalog.btrim(coalesce(p_state->'analysis'->>'project_type', '')), '')
        else null
      end,
      ''
    ),
    200
  );
  v_snippet := pg_catalog.left(
    coalesce(
      nullif(pg_catalog.btrim(coalesce(p_snippet, '')), ''),
      case
        when pg_catalog.jsonb_typeof(p_state) = 'object'
             and pg_catalog.jsonb_typeof(p_state->'analysis') = 'object'
          then pg_catalog.left(pg_catalog.btrim(coalesce(p_state->'analysis'->>'original_request', '')), 72)
        else null
      end,
      ''
    ),
    200
  );
  v_score := coalesce(p_readiness_score, 0);
  v_class := coalesce(nullif(pg_catalog.btrim(coalesce(p_readiness_classification, '')), ''), 'Not Ready');
  v_unres := coalesce(p_unresolved_decisions, 0);
  v_tot := coalesce(p_total_decisions, 0);

  perform public.assert_project_metadata_coherent(
    v_proj_type,
    v_score,
    v_class,
    v_unres,
    v_tot,
    p_state
  );

  v_hash := public.compute_project_state_hash(coalesce(p_schema_version, 1), p_state);
  v_rev_id := 'rev_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');

  insert into public.projects (
    id,
    owner_id,
    project_name,
    project_type,
    snippet,
    schema_version,
    version,
    readiness_score,
    readiness_classification,
    unresolved_decisions,
    total_decisions,
    is_example,
    state,
    state_hash,
    current_revision_id,
    created_at,
    updated_at
  )
  values (
    p_project_id,
    v_uid,
    v_proj_name,
    v_proj_type,
    v_snippet,
    coalesce(p_schema_version, 1),
    1,
    v_score,
    v_class,
    v_unres,
    v_tot,
    coalesce(p_is_example, false),
    p_state,
    v_hash,
    v_rev_id,
    v_now,
    v_now
  )
  returning * into v_project;

  insert into public.project_revisions (
    id,
    project_id,
    owner_id,
    revision_number,
    revision_kind,
    status,
    label,
    snapshot_project_name,
    snapshot_project_type,
    snapshot_snippet,
    snapshot_readiness_score,
    snapshot_readiness_classification,
    snapshot_unresolved_decisions,
    snapshot_total_decisions,
    parent_revision_id,
    restored_from_revision_id,
    base_project_version,
    base_state_hash,
    snapshot_schema_version,
    snapshot_state,
    snapshot_hash,
    created_at,
    approved_at,
    approved_by
  )
  values (
    v_rev_id,
    v_project.id,
    v_uid,
    1,
    'initial',
    'approved',
    'Initial Approved Revision',
    v_project.project_name,
    v_project.project_type,
    v_project.snippet,
    v_project.readiness_score,
    v_project.readiness_classification,
    v_project.unresolved_decisions,
    v_project.total_decisions,
    null,
    null,
    1,
    v_hash,
    v_project.schema_version,
    v_project.state,
    v_hash,
    v_now,
    v_now,
    v_uid
  );

  return pg_catalog.to_jsonb(v_project);
end;
$$;

-- 7b. Manual revision checkpoint from current saved working state
create or replace function public.create_manual_revision_checkpoint(
  p_project_id text,
  p_expected_version integer,
  p_label text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_project public.projects%rowtype;
  v_next_num integer;
  v_rev_id text;
  v_rev public.project_revisions%rowtype;
  v_now timestamptz := pg_catalog.now();
  v_clean_label text := pg_catalog.left(pg_catalog.btrim(coalesce(p_label, '')), 200);
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;

  select *
  into v_project
  from public.projects p
  where p.id = p_project_id
  for update;

  if v_project.id is null then
    raise exception 'BRIEFREADY_NOT_FOUND: Project was not found.';
  end if;
  if v_project.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this project.';
  end if;
  if v_project.version <> p_expected_version then
    raise exception 'BRIEFREADY_VERSION_CONFLICT: Cloud project version mismatch.';
  end if;

  select coalesce(pg_catalog.max(r.revision_number), 0) + 1
  into v_next_num
  from public.project_revisions r
  where r.project_id = v_project.id;

  v_rev_id := 'rev_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');

  insert into public.project_revisions (
    id,
    project_id,
    owner_id,
    revision_number,
    revision_kind,
    status,
    label,
    snapshot_project_name,
    snapshot_project_type,
    snapshot_snippet,
    snapshot_readiness_score,
    snapshot_readiness_classification,
    snapshot_unresolved_decisions,
    snapshot_total_decisions,
    parent_revision_id,
    restored_from_revision_id,
    base_project_version,
    base_state_hash,
    snapshot_schema_version,
    snapshot_state,
    snapshot_hash,
    created_at,
    approved_at,
    approved_by
  )
  values (
    v_rev_id,
    v_project.id,
    v_uid,
    v_next_num,
    'manual_checkpoint',
    'approved',
    case when v_clean_label <> '' then v_clean_label else 'Saved Milestone #' || v_next_num end,
    v_project.project_name,
    coalesce(v_project.project_type, ''),
    coalesce(v_project.snippet, ''),
    v_project.readiness_score,
    v_project.readiness_classification,
    v_project.unresolved_decisions,
    v_project.total_decisions,
    v_project.current_revision_id,
    null,
    v_project.version,
    v_project.state_hash,
    v_project.schema_version,
    v_project.state,
    v_project.state_hash,
    v_now,
    v_now,
    v_uid
  )
  returning * into v_rev;

  update public.projects
  set current_revision_id = v_rev.id,
      version = v_project.version + 1
  where id = v_project.id
  returning * into v_project;

  return pg_catalog.jsonb_build_object(
    'project', pg_catalog.to_jsonb(v_project),
    'revision', pg_catalog.to_jsonb(v_rev)
  );
end;
$$;

-- 7c. Create draft revision bound strictly to base_project_version & base_state_hash
drop function if exists public.create_project_revision_draft(
  text, integer, text, integer, jsonb, text, text, boolean, text
);
create or replace function public.create_project_revision_draft(
  p_project_id text,
  p_base_project_version integer,
  p_base_state_hash text,
  p_snapshot_schema_version integer,
  p_snapshot_state jsonb,
  p_label text default '',
  p_revision_kind text default 'feedback_rerun',
  p_replace_existing_draft boolean default false,
  p_snapshot_project_name text default null,
  p_snapshot_project_type text default null,
  p_snapshot_snippet text default null,
  p_snapshot_readiness_score integer default null,
  p_snapshot_readiness_classification text default null,
  p_snapshot_unresolved_decisions integer default null,
  p_snapshot_total_decisions integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_project public.projects%rowtype;
  v_existing_draft_id text;
  v_next_num integer;
  v_rev_id text;
  v_snap_hash text;
  v_rev public.project_revisions%rowtype;
  v_now timestamptz := pg_catalog.now();
  v_clean_label text := pg_catalog.left(pg_catalog.btrim(coalesce(p_label, '')), 200);
  v_snap_name text;
  v_state_type text;
  v_state_snippet text;
  v_state_tot integer;
  v_state_unres integer;
  v_snap_type text;
  v_snap_snippet text;
  v_snap_score integer;
  v_snap_class text;
  v_snap_unres integer;
  v_snap_tot integer;
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;
  if p_revision_kind not in ('manual_checkpoint', 'feedback_rerun') then
    raise exception 'BRIEFREADY_INVALID_STATE: Unsupported draft revision_kind.';
  end if;
  if coalesce(p_snapshot_schema_version, 1) <> 1 then
    raise exception 'BRIEFREADY_INVALID_STATE: Unsupported snapshot_schema_version (%). Current supported schema_version is 1.', p_snapshot_schema_version;
  end if;

  select *
  into v_project
  from public.projects p
  where p.id = p_project_id
  for update;

  if v_project.id is null then
    raise exception 'BRIEFREADY_NOT_FOUND: Project was not found.';
  end if;
  if v_project.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this project.';
  end if;

  if v_project.version <> p_base_project_version
     or v_project.state_hash is distinct from p_base_state_hash then
    raise exception 'BRIEFREADY_STALE_DRAFT: Project working state changed while preparing this draft revision.';
  end if;

  select r.id
  into v_existing_draft_id
  from public.project_revisions r
  where r.project_id = v_project.id
    and r.status = 'draft'
  for update;

  if v_existing_draft_id is not null then
    if not p_replace_existing_draft then
      raise exception 'BRIEFREADY_OPEN_DRAFT_EXISTS: An open draft revision already exists for this project.';
    end if;
    update public.project_revisions
    set status = 'discarded',
        discarded_at = v_now,
        discarded_by = v_uid
    where id = v_existing_draft_id
      and project_id = v_project.id
      and status = 'draft';
  end if;

  select coalesce(pg_catalog.max(r.revision_number), 0) + 1
  into v_next_num
  from public.project_revisions r
  where r.project_id = v_project.id;

  v_snap_name := pg_catalog.left(
    coalesce(
      nullif(pg_catalog.btrim(coalesce(p_snapshot_project_name, '')), ''),
      nullif(pg_catalog.btrim(coalesce(p_snapshot_state->>'projectTitle', '')), ''),
      v_project.project_name
    ),
    200
  );

  if pg_catalog.jsonb_typeof(p_snapshot_state) = 'object'
     and pg_catalog.jsonb_typeof(p_snapshot_state->'analysis') = 'object' then
    v_state_type := pg_catalog.left(
      pg_catalog.btrim(coalesce(p_snapshot_state->'analysis'->>'project_type', '')),
      200
    );
    v_state_snippet := pg_catalog.left(
      pg_catalog.btrim(coalesce(p_snapshot_state->'analysis'->>'original_request', '')),
      72
    );
  end if;

  if pg_catalog.jsonb_typeof(p_snapshot_state) = 'object'
     and pg_catalog.jsonb_typeof(p_snapshot_state->'decisionLedger') = 'array' then
    v_state_tot := pg_catalog.jsonb_array_length(p_snapshot_state->'decisionLedger');
    select pg_catalog.count(*)::integer
    into v_state_unres
    from pg_catalog.jsonb_array_elements(p_snapshot_state->'decisionLedger') as entry
    where coalesce(entry->>'status', 'Unresolved') not in ('Confirmed', 'Rejected');
  end if;

  v_snap_type := pg_catalog.left(
    coalesce(
      nullif(pg_catalog.btrim(coalesce(p_snapshot_project_type, '')), ''),
      nullif(v_state_type, ''),
      ''
    ),
    200
  );
  v_snap_snippet := pg_catalog.left(
    coalesce(
      nullif(pg_catalog.btrim(coalesce(p_snapshot_snippet, '')), ''),
      nullif(v_state_snippet, ''),
      ''
    ),
    200
  );
  v_snap_tot := coalesce(p_snapshot_total_decisions, v_state_tot, 0);
  v_snap_unres := coalesce(p_snapshot_unresolved_decisions, v_state_unres, 0);
  v_snap_score := coalesce(p_snapshot_readiness_score, 0);
  v_snap_class := coalesce(
    nullif(pg_catalog.btrim(coalesce(p_snapshot_readiness_classification, '')), ''),
    case
      when v_snap_score >= 85 then 'Ready for Agreement'
      when v_snap_score >= 70 then 'Ready for Estimation'
      when v_snap_score >= 40 then 'Needs Clarification'
      else 'Not Ready'
    end
  );

  perform public.assert_project_metadata_coherent(
    v_snap_type,
    v_snap_score,
    v_snap_class,
    v_snap_unres,
    v_snap_tot,
    p_snapshot_state
  );

  v_snap_hash := public.compute_project_state_hash(coalesce(p_snapshot_schema_version, 1), p_snapshot_state);
  v_rev_id := 'rev_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');

  insert into public.project_revisions (
    id,
    project_id,
    owner_id,
    revision_number,
    revision_kind,
    status,
    label,
    snapshot_project_name,
    snapshot_project_type,
    snapshot_snippet,
    snapshot_readiness_score,
    snapshot_readiness_classification,
    snapshot_unresolved_decisions,
    snapshot_total_decisions,
    parent_revision_id,
    restored_from_revision_id,
    base_project_version,
    base_state_hash,
    snapshot_schema_version,
    snapshot_state,
    snapshot_hash,
    created_at
  )
  values (
    v_rev_id,
    v_project.id,
    v_uid,
    v_next_num,
    p_revision_kind,
    'draft',
    case when v_clean_label <> '' then v_clean_label else 'Draft Revision #' || v_next_num end,
    v_snap_name,
    v_snap_type,
    v_snap_snippet,
    v_snap_score,
    v_snap_class,
    v_snap_unres,
    v_snap_tot,
    v_project.current_revision_id,
    null,
    v_project.version,
    v_project.state_hash,
    coalesce(p_snapshot_schema_version, 1),
    p_snapshot_state,
    v_snap_hash,
    v_now
  )
  returning * into v_rev;

  return pg_catalog.to_jsonb(v_rev);
end;
$$;

-- 7d. Atomic draft approval promoting revision and updating projects in one transaction
drop function if exists public.approve_project_revision(
  text, text, integer, text, text, integer, text, integer, integer
);
create or replace function public.approve_project_revision(
  p_project_id text,
  p_revision_id text,
  p_expected_project_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_project public.projects%rowtype;
  v_rev public.project_revisions%rowtype;
  v_computed_snap_hash text;
  v_now timestamptz := pg_catalog.now();
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;

  select *
  into v_project
  from public.projects p
  where p.id = p_project_id
  for update;

  if v_project.id is null then
    raise exception 'BRIEFREADY_NOT_FOUND: Project was not found.';
  end if;
  if v_project.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this project.';
  end if;

  select *
  into v_rev
  from public.project_revisions r
  where r.id = p_revision_id
  for update;

  if v_rev.id is null or v_rev.project_id <> v_project.id then
    raise exception 'BRIEFREADY_NOT_FOUND: Draft revision was not found for this project.';
  end if;
  if v_rev.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this revision.';
  end if;
  if v_rev.status <> 'draft' then
    raise exception 'BRIEFREADY_INVALID_STATE: Only draft revisions can be approved.';
  end if;

  if v_project.version <> p_expected_project_version then
    raise exception 'BRIEFREADY_VERSION_CONFLICT: Project was modified in another session before approval.';
  end if;

  if v_project.version <> v_rev.base_project_version
     or v_project.state_hash is distinct from v_rev.base_state_hash then
    raise exception 'BRIEFREADY_STALE_DRAFT: Project working state changed after this draft was created.';
  end if;

  v_computed_snap_hash := public.compute_project_state_hash(
    v_rev.snapshot_schema_version,
    v_rev.snapshot_state
  );
  if v_rev.snapshot_hash is distinct from v_computed_snap_hash then
    raise exception 'BRIEFREADY_INVALID_STATE: Draft snapshot integrity check failed.';
  end if;

  update public.project_revisions
  set status = 'approved',
      approved_at = v_now,
      approved_by = v_uid
  where id = v_rev.id
    and project_id = v_project.id
    and status = 'draft'
  returning * into v_rev;

  update public.projects
  set schema_version = v_rev.snapshot_schema_version,
      state = v_rev.snapshot_state,
      current_revision_id = v_rev.id,
      version = v_project.version + 1,
      project_name = v_rev.snapshot_project_name,
      project_type = v_rev.snapshot_project_type,
      snippet = v_rev.snapshot_snippet,
      readiness_score = v_rev.snapshot_readiness_score,
      readiness_classification = v_rev.snapshot_readiness_classification,
      unresolved_decisions = v_rev.snapshot_unresolved_decisions,
      total_decisions = v_rev.snapshot_total_decisions
  where id = v_project.id
  returning * into v_project;

  return pg_catalog.jsonb_build_object(
    'project', pg_catalog.to_jsonb(v_project),
    'revision', pg_catalog.to_jsonb(v_rev)
  );
end;
$$;

-- 7e. Explicit draft discard (never silent)
create or replace function public.discard_project_revision(
  p_project_id text,
  p_revision_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_project public.projects%rowtype;
  v_rev public.project_revisions%rowtype;
  v_now timestamptz := pg_catalog.now();
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;

  select *
  into v_project
  from public.projects p
  where p.id = p_project_id
  for update;

  if v_project.id is null then
    raise exception 'BRIEFREADY_NOT_FOUND: Project was not found.';
  end if;
  if v_project.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this project.';
  end if;

  select *
  into v_rev
  from public.project_revisions r
  where r.id = p_revision_id
  for update;

  if v_rev.id is null or v_rev.project_id <> v_project.id then
    raise exception 'BRIEFREADY_NOT_FOUND: Draft revision was not found for this project.';
  end if;
  if v_rev.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this revision.';
  end if;
  if v_rev.status <> 'draft' then
    raise exception 'BRIEFREADY_INVALID_STATE: Only draft revisions can be discarded.';
  end if;

  update public.project_revisions
  set status = 'discarded',
      discarded_at = v_now,
      discarded_by = v_uid
  where id = v_rev.id
    and project_id = v_project.id
    and status = 'draft'
  returning * into v_rev;

  return pg_catalog.to_jsonb(v_rev);
end;
$$;

-- 7f. Historical revision restoration: creates a NEW approved revision and preserves history
drop function if exists public.restore_project_revision(
  text, text, integer, boolean, text, text, text, integer, text, integer, integer
);
create or replace function public.restore_project_revision(
  p_project_id text,
  p_revision_id text,
  p_expected_project_version integer,
  p_replace_open_draft boolean default false,
  p_label text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_project public.projects%rowtype;
  v_target public.project_revisions%rowtype;
  v_existing_draft_id text;
  v_computed_snap_hash text;
  v_next_num integer;
  v_new_rev_id text;
  v_new_rev public.project_revisions%rowtype;
  v_now timestamptz := pg_catalog.now();
  v_clean_label text := pg_catalog.left(pg_catalog.btrim(coalesce(p_label, '')), 200);
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;

  select *
  into v_project
  from public.projects p
  where p.id = p_project_id
  for update;

  if v_project.id is null then
    raise exception 'BRIEFREADY_NOT_FOUND: Project was not found.';
  end if;
  if v_project.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this project.';
  end if;
  if v_project.version <> p_expected_project_version then
    raise exception 'BRIEFREADY_VERSION_CONFLICT: Cloud project was modified before restore.';
  end if;

  select *
  into v_target
  from public.project_revisions r
  where r.id = p_revision_id
  for update;

  if v_target.id is null or v_target.project_id <> v_project.id then
    raise exception 'BRIEFREADY_NOT_FOUND: Historical revision was not found for this project.';
  end if;
  if v_target.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this revision.';
  end if;
  if v_target.status <> 'approved' then
    raise exception 'BRIEFREADY_INVALID_STATE: Only historical approved revisions can be restored.';
  end if;

  v_computed_snap_hash := public.compute_project_state_hash(
    v_target.snapshot_schema_version,
    v_target.snapshot_state
  );
  if v_target.snapshot_hash is distinct from v_computed_snap_hash then
    raise exception 'BRIEFREADY_INVALID_STATE: Historical revision snapshot integrity check failed.';
  end if;

  select r.id
  into v_existing_draft_id
  from public.project_revisions r
  where r.project_id = v_project.id
    and r.status = 'draft'
  for update;

  if v_existing_draft_id is not null then
    if not p_replace_open_draft then
      raise exception 'BRIEFREADY_OPEN_DRAFT_EXISTS: Discard or explicitly confirm replacing the open draft before restoring a revision.';
    end if;
    update public.project_revisions
    set status = 'discarded',
        discarded_at = v_now,
        discarded_by = v_uid
    where id = v_existing_draft_id
      and project_id = v_project.id
      and status = 'draft';
  end if;

  select coalesce(pg_catalog.max(r.revision_number), 0) + 1
  into v_next_num
  from public.project_revisions r
  where r.project_id = v_project.id;

  v_new_rev_id := 'rev_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');

  insert into public.project_revisions (
    id,
    project_id,
    owner_id,
    revision_number,
    revision_kind,
    status,
    label,
    snapshot_project_name,
    snapshot_project_type,
    snapshot_snippet,
    snapshot_readiness_score,
    snapshot_readiness_classification,
    snapshot_unresolved_decisions,
    snapshot_total_decisions,
    parent_revision_id,
    restored_from_revision_id,
    base_project_version,
    base_state_hash,
    snapshot_schema_version,
    snapshot_state,
    snapshot_hash,
    created_at,
    approved_at,
    approved_by
  )
  values (
    v_new_rev_id,
    v_project.id,
    v_uid,
    v_next_num,
    'restore',
    'approved',
    case when v_clean_label <> '' then v_clean_label else 'Restored from Revision #' || v_target.revision_number end,
    v_target.snapshot_project_name,
    v_target.snapshot_project_type,
    v_target.snapshot_snippet,
    v_target.snapshot_readiness_score,
    v_target.snapshot_readiness_classification,
    v_target.snapshot_unresolved_decisions,
    v_target.snapshot_total_decisions,
    v_project.current_revision_id,
    v_target.id,
    v_project.version,
    v_project.state_hash,
    v_target.snapshot_schema_version,
    v_target.snapshot_state,
    v_target.snapshot_hash,
    v_now,
    v_now,
    v_uid
  )
  returning * into v_new_rev;

  update public.projects
  set schema_version = v_target.snapshot_schema_version,
      state = v_target.snapshot_state,
      current_revision_id = v_new_rev.id,
      version = v_project.version + 1,
      project_name = v_target.snapshot_project_name,
      project_type = v_target.snapshot_project_type,
      snippet = v_target.snapshot_snippet,
      readiness_score = v_target.snapshot_readiness_score,
      readiness_classification = v_target.snapshot_readiness_classification,
      unresolved_decisions = v_target.snapshot_unresolved_decisions,
      total_decisions = v_target.snapshot_total_decisions
  where id = v_project.id
  returning * into v_project;

  return pg_catalog.jsonb_build_object(
    'project', pg_catalog.to_jsonb(v_project),
    'revision', pg_catalog.to_jsonb(v_new_rev)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Explicit least-privilege EXECUTE grants on owner RPCs
--    Never grant EXECUTE to PUBLIC, anon, or service_role.
-- ---------------------------------------------------------------------------
revoke all on function public.create_cloud_project_with_initial_revision(
  text, text, text, text, integer, integer, text, integer, integer, boolean, jsonb
) from public, anon, authenticated, service_role;
grant execute on function public.create_cloud_project_with_initial_revision(
  text, text, text, text, integer, integer, text, integer, integer, boolean, jsonb
) to authenticated;

revoke all on function public.create_manual_revision_checkpoint(text, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_manual_revision_checkpoint(text, integer, text)
  to authenticated;

revoke all on function public.create_project_revision_draft(
  text, integer, text, integer, jsonb, text, text, boolean, text, text, text, integer, text, integer, integer
) from public, anon, authenticated, service_role;
grant execute on function public.create_project_revision_draft(
  text, integer, text, integer, jsonb, text, text, boolean, text, text, text, integer, text, integer, integer
) to authenticated;

revoke all on function public.approve_project_revision(
  text, text, integer
) from public, anon, authenticated, service_role;
grant execute on function public.approve_project_revision(
  text, text, integer
) to authenticated;

revoke all on function public.discard_project_revision(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.discard_project_revision(text, text)
  to authenticated;

revoke all on function public.restore_project_revision(
  text, text, integer, boolean, text
) from public, anon, authenticated, service_role;
grant execute on function public.restore_project_revision(
  text, text, integer, boolean, text
) to authenticated;

commit;
