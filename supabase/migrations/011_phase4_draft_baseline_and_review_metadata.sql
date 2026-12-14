-- BriefReady Client Feedback Intelligence (Phase 4)
-- Migration 011: Immutable Draft Baseline Snapshots & Persistent Review Metadata
--
-- Apply AFTER Migrations 001-010.
-- Safe and idempotent on repeated execution.
--
-- Security & Integrity guarantees:
--   1. Adds immutable baseline columns (`base_snapshot_schema_version`,
--      `base_snapshot_state`, `base_project_metadata`) and `review_metadata`
--      to `public.project_revisions`.
--   2. Captures `base_snapshot_state` and `base_project_metadata` atomically from the
--      `FOR UPDATE`-locked `public.projects` row inside SQL RPCs, never from client input.
--   3. Verifies `compute_project_state_hash(base_snapshot_schema_version, base_snapshot_state) = base_state_hash`
--      in both RPCs and `guard_project_revision_immutability()`.
--   4. Enforces non-null exact baselines on newly created `feedback_rerun` revisions
--      while preserving legacy pre-011 revision rows with null baselines without fabrication.
--   5. Protects `base_snapshot_schema_version`, `base_snapshot_state`,
--      `base_project_metadata`, and `review_metadata` as strictly immutable across
--      `draft -> approved` and `draft -> discarded` transitions.
--   6. Validates `review_metadata.applied_proposal_ids` (and `batch_id`) against the
--      authoritative `public.project_revision_feedback_links` rows inside
--      `create_feedback_revision_draft(...)`.

begin;

-- ---------------------------------------------------------------------------
-- 1. Baseline & persistent review metadata columns on public.project_revisions
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'project_revisions'
      and column_name = 'base_snapshot_schema_version'
  ) then
    alter table public.project_revisions
      add column base_snapshot_schema_version integer null;
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'project_revisions'
      and column_name = 'base_snapshot_state'
  ) then
    alter table public.project_revisions
      add column base_snapshot_state jsonb null;
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'project_revisions'
      and column_name = 'base_project_metadata'
  ) then
    alter table public.project_revisions
      add column base_project_metadata jsonb null;
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'project_revisions'
      and column_name = 'review_metadata'
  ) then
    alter table public.project_revisions
      add column review_metadata jsonb not null default '{}'::jsonb;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'project_revisions_base_snapshot_state_obj'
      and conrelid = 'public.project_revisions'::regclass
  ) then
    alter table public.project_revisions
      add constraint project_revisions_base_snapshot_state_obj
      check (
        base_snapshot_state is null
        or jsonb_typeof(base_snapshot_state) = 'object'
      );
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'project_revisions_base_snapshot_schema_valid'
      and conrelid = 'public.project_revisions'::regclass
  ) then
    alter table public.project_revisions
      add constraint project_revisions_base_snapshot_schema_valid
      check (
        (base_snapshot_schema_version is null or base_snapshot_schema_version >= 1)
        and (base_snapshot_state is null or base_snapshot_schema_version is not null)
      );
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'project_revisions_base_project_meta_obj'
      and conrelid = 'public.project_revisions'::regclass
  ) then
    alter table public.project_revisions
      add constraint project_revisions_base_project_meta_obj
      check (
        base_project_metadata is null
        or jsonb_typeof(base_project_metadata) = 'object'
      );
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'project_revisions_review_metadata_obj'
      and conrelid = 'public.project_revisions'::regclass
  ) then
    alter table public.project_revisions
      add constraint project_revisions_review_metadata_obj
      check (jsonb_typeof(review_metadata) = 'object');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Extend immutability & hash verification trigger on public.project_revisions
-- ---------------------------------------------------------------------------
create or replace function public.guard_project_revision_immutability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expected_hash text;
  v_expected_base_hash text;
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

    if new.base_snapshot_state is not null then
      if new.base_snapshot_schema_version is null or new.base_snapshot_schema_version < 1 then
        raise exception 'REVISION_BASELINE_INVALID: base_snapshot_schema_version must be set when base_snapshot_state is stored.';
      end if;
      if new.base_project_metadata is null or pg_catalog.jsonb_typeof(new.base_project_metadata) <> 'object' then
        raise exception 'REVISION_BASELINE_INVALID: base_project_metadata must be stored alongside base_snapshot_state.';
      end if;
      v_expected_base_hash := public.compute_project_state_hash(
        new.base_snapshot_schema_version,
        new.base_snapshot_state
      );
      if new.base_state_hash is distinct from v_expected_base_hash then
        raise exception 'REVISION_BASE_HASH_MISMATCH: base_state_hash does not match canonical base_snapshot_state hash.';
      end if;
    elsif new.revision_kind = 'feedback_rerun' then
      raise exception 'REVISION_BASELINE_REQUIRED: New feedback_rerun revisions must store an immutable baseline snapshot.';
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
    select exists(
      select 1 from public.projects p where p.id = old.project_id
    )
    into v_parent_exists;

    if v_parent_exists then
      raise exception 'REVISION_DELETE_FORBIDDEN: Individual project revisions cannot be deleted directly.';
    end if;
    return old;
  end if;

  if old.status in ('approved', 'discarded') then
    raise exception 'REVISION_IMMUTABLE: Historical % revisions cannot be modified.', old.status;
  end if;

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
     or new.base_snapshot_schema_version is distinct from old.base_snapshot_schema_version
     or new.base_snapshot_state is distinct from old.base_snapshot_state
     or new.base_project_metadata is distinct from old.base_project_metadata
     or new.review_metadata is distinct from old.review_metadata
     or new.snapshot_schema_version is distinct from old.snapshot_schema_version
     or new.snapshot_state is distinct from old.snapshot_state
     or new.snapshot_hash is distinct from old.snapshot_hash
     or new.created_at is distinct from old.created_at then
    raise exception 'REVISION_SNAPSHOT_IMMUTABLE: Revision snapshot content, baseline, and review metadata cannot be modified.';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_project_revision_immutability()
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Update revision RPCs to capture exact baseline from locked projects row
-- ---------------------------------------------------------------------------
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
  v_base_hash text;
  v_base_meta jsonb;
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

  v_base_hash := public.compute_project_state_hash(v_project.schema_version, v_project.state);
  if v_base_hash is distinct from v_project.state_hash then
    raise exception 'BRIEFREADY_INVALID_STATE: Project state hash mismatch before creating manual checkpoint.';
  end if;

  v_base_meta := pg_catalog.jsonb_build_object(
    'project_name', v_project.project_name,
    'project_type', coalesce(v_project.project_type, ''),
    'snippet', coalesce(v_project.snippet, ''),
    'version', v_project.version,
    'state_hash', v_base_hash,
    'current_revision_id', v_project.current_revision_id,
    'readiness_score', v_project.readiness_score,
    'readiness_classification', v_project.readiness_classification,
    'unresolved_decisions', v_project.unresolved_decisions,
    'total_decisions', v_project.total_decisions,
    'is_example', v_project.is_example,
    'schema_version', v_project.schema_version
  );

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
    base_snapshot_schema_version,
    base_snapshot_state,
    base_project_metadata,
    review_metadata,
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
    v_base_hash,
    v_project.schema_version,
    v_project.state,
    v_base_meta,
    '{}'::jsonb,
    v_project.schema_version,
    v_project.state,
    v_base_hash,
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

revoke all on function public.create_manual_revision_checkpoint(text, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_manual_revision_checkpoint(text, integer, text)
  to authenticated;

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
  v_base_hash text;
  v_base_meta jsonb;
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

  v_base_hash := public.compute_project_state_hash(v_project.schema_version, v_project.state);
  if v_base_hash is distinct from v_project.state_hash then
    raise exception 'BRIEFREADY_INVALID_STATE: Current working state hash mismatch before restore.';
  end if;

  v_base_meta := pg_catalog.jsonb_build_object(
    'project_name', v_project.project_name,
    'project_type', coalesce(v_project.project_type, ''),
    'snippet', coalesce(v_project.snippet, ''),
    'version', v_project.version,
    'state_hash', v_base_hash,
    'current_revision_id', v_project.current_revision_id,
    'readiness_score', v_project.readiness_score,
    'readiness_classification', v_project.readiness_classification,
    'unresolved_decisions', v_project.unresolved_decisions,
    'total_decisions', v_project.total_decisions,
    'is_example', v_project.is_example,
    'schema_version', v_project.schema_version
  );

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
    base_snapshot_schema_version,
    base_snapshot_state,
    base_project_metadata,
    review_metadata,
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
    v_base_hash,
    v_project.schema_version,
    v_project.state,
    v_base_meta,
    '{}'::jsonb,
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

revoke all on function public.restore_project_revision(
  text, text, integer, boolean, text
) from public, anon, authenticated, service_role;
grant execute on function public.restore_project_revision(
  text, text, integer, boolean, text
) to authenticated;

drop function if exists public.create_project_revision_draft(
  text, integer, text, integer, jsonb, text, text, boolean, text, text, text, integer, text, integer, integer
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
  p_snapshot_total_decisions integer default null,
  p_review_metadata jsonb default '{}'::jsonb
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
  v_locked_base_hash text;
  v_base_meta jsonb;
  v_review_meta jsonb;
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

  v_review_meta := coalesce(p_review_metadata, '{}'::jsonb);
  if pg_catalog.jsonb_typeof(v_review_meta) <> 'object' then
    raise exception 'BRIEFREADY_INVALID_STATE: review_metadata must be a JSON object.';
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

  v_locked_base_hash := public.compute_project_state_hash(
    v_project.schema_version,
    v_project.state
  );

  if v_locked_base_hash is distinct from v_project.state_hash then
    raise exception 'BRIEFREADY_INVALID_STATE: Stored project state hash does not match locked baseline state.';
  end if;

  if v_project.version <> p_base_project_version
     or v_locked_base_hash is distinct from p_base_state_hash then
    raise exception 'BRIEFREADY_STALE_DRAFT: Project working state changed while preparing this draft revision.';
  end if;

  v_base_meta := pg_catalog.jsonb_build_object(
    'project_name', v_project.project_name,
    'project_type', coalesce(v_project.project_type, ''),
    'snippet', coalesce(v_project.snippet, ''),
    'version', v_project.version,
    'state_hash', v_locked_base_hash,
    'current_revision_id', v_project.current_revision_id,
    'readiness_score', v_project.readiness_score,
    'readiness_classification', v_project.readiness_classification,
    'unresolved_decisions', v_project.unresolved_decisions,
    'total_decisions', v_project.total_decisions,
    'is_example', v_project.is_example,
    'schema_version', v_project.schema_version
  );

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
    base_snapshot_schema_version,
    base_snapshot_state,
    base_project_metadata,
    review_metadata,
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
    v_locked_base_hash,
    v_project.schema_version,
    v_project.state,
    v_base_meta,
    v_review_meta,
    coalesce(p_snapshot_schema_version, 1),
    p_snapshot_state,
    v_snap_hash,
    v_now
  )
  returning * into v_rev;

  return pg_catalog.to_jsonb(v_rev);
end;
$$;

revoke all on function public.create_project_revision_draft(
  text, integer, text, integer, jsonb, text, text, boolean, text, text, text, integer, text, integer, integer, jsonb
) from public, anon, authenticated, service_role;
grant execute on function public.create_project_revision_draft(
  text, integer, text, integer, jsonb, text, text, boolean, text, text, text, integer, text, integer, integer, jsonb
) to authenticated;

drop function if exists public.create_feedback_revision_draft(
  text, text, text[], integer, text, integer, jsonb, text, boolean, text, text, text, integer, text, integer, integer
);
create or replace function public.create_feedback_revision_draft(
  p_project_id text,
  p_batch_id text,
  p_proposal_ids text[],
  p_base_project_version integer,
  p_base_state_hash text,
  p_snapshot_schema_version integer,
  p_snapshot_state jsonb,
  p_label text default '',
  p_replace_existing_draft boolean default false,
  p_snapshot_project_name text default null,
  p_snapshot_project_type text default null,
  p_snapshot_snippet text default null,
  p_snapshot_readiness_score integer default null,
  p_snapshot_readiness_classification text default null,
  p_snapshot_unresolved_decisions integer default null,
  p_snapshot_total_decisions integer default null,
  p_review_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_project public.projects%rowtype;
  v_batch public.feedback_analysis_batches%rowtype;
  v_req_count integer;
  v_distinct_count integer;
  v_valid_count integer;
  v_pid text;
  v_prop record;
  v_rev jsonb;
  v_rev_id text;
  v_locked_base_hash text;
  v_review_meta jsonb;
  v_meta_applied_count integer;
  v_meta_match_count integer;
  v_now timestamptz := pg_catalog.now();
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;

  if p_proposal_ids is null or coalesce(pg_catalog.array_length(p_proposal_ids, 1), 0) = 0 then
    raise exception 'BRIEFREADY_INVALID_STATE: At least one applied feedback proposal ID is required.';
  end if;

  v_req_count := pg_catalog.array_length(p_proposal_ids, 1);
  if v_req_count > 100 then
    raise exception 'BRIEFREADY_INVALID_STATE: Too many feedback proposals supplied for one draft revision.';
  end if;

  select pg_catalog.count(distinct pid)::integer
  into v_distinct_count
  from pg_catalog.unnest(p_proposal_ids) as pid
  where pid is not null and pg_catalog.btrim(pid) <> '';

  if v_distinct_count <> v_req_count then
    raise exception 'BRIEFREADY_INVALID_STATE: Applied feedback proposal IDs must be unique and non-empty.';
  end if;

  v_review_meta := coalesce(p_review_metadata, '{}'::jsonb);
  if pg_catalog.jsonb_typeof(v_review_meta) <> 'object' then
    raise exception 'BRIEFREADY_INVALID_STATE: review_metadata must be a JSON object.';
  end if;

  if (v_review_meta ? 'batch_id')
     and (v_review_meta->>'batch_id') is distinct from p_batch_id then
    raise exception 'BRIEFREADY_INVALID_STATE: review_metadata.batch_id must match the authoritative batch.';
  end if;

  if v_review_meta ? 'applied_proposal_ids' then
    if pg_catalog.jsonb_typeof(v_review_meta->'applied_proposal_ids') <> 'array' then
      raise exception 'BRIEFREADY_INVALID_STATE: review_metadata.applied_proposal_ids must be a JSON array.';
    end if;
    v_meta_applied_count := pg_catalog.jsonb_array_length(v_review_meta->'applied_proposal_ids');
    select pg_catalog.count(*)::integer
    into v_meta_match_count
    from pg_catalog.jsonb_array_elements_text(v_review_meta->'applied_proposal_ids') as mid
    where mid = any(p_proposal_ids);
    if v_meta_applied_count <> v_req_count or v_meta_match_count <> v_req_count then
      raise exception 'BRIEFREADY_INVALID_STATE: review_metadata.applied_proposal_ids must match authoritative lineage proposal IDs.';
    end if;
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

  v_locked_base_hash := public.compute_project_state_hash(
    v_project.schema_version,
    v_project.state
  );

  if v_locked_base_hash is distinct from v_project.state_hash then
    raise exception 'BRIEFREADY_INVALID_STATE: Stored project state hash does not match locked baseline state.';
  end if;

  if v_project.version <> p_base_project_version
     or v_locked_base_hash is distinct from p_base_state_hash then
    raise exception 'BRIEFREADY_STALE_DRAFT: Project working state changed while generating the feedback draft revision.';
  end if;

  select *
  into v_batch
  from public.feedback_analysis_batches fab
  where fab.id = p_batch_id
    and fab.project_id = v_project.id
  for update;

  if v_batch.id is null then
    raise exception 'BRIEFREADY_NOT_FOUND: Feedback analysis batch was not found for this project.';
  end if;
  if v_batch.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this feedback batch.';
  end if;

  v_valid_count := 0;
  for v_pid in
    select pid from pg_catalog.unnest(p_proposal_ids) as pid
  loop
    select
      fp.id,
      fp.source_response_id,
      fp.owner_status,
      fp.quote_verified,
      fp.verbatim_quote
    into v_prop
    from public.feedback_proposals fp
    join public.client_review_responses crr
      on crr.id = fp.source_response_id
     and crr.project_id = fp.project_id
     and crr.review_link_id = fp.source_review_link_id
     and crr.snapshot_hash = fp.source_snapshot_hash
    join public.client_review_links crl
      on crl.id = fp.source_review_link_id
     and crl.project_id = fp.project_id
     and crl.owner_id = fp.owner_id
     and crl.snapshot_hash = fp.source_snapshot_hash
    where fp.id = v_pid
      and fp.project_id = v_project.id
      and fp.owner_id = v_uid
      and fp.batch_id = v_batch.id
    for update of fp;

    if not found then
      raise exception 'BRIEFREADY_INVALID_STATE: Proposal (%) does not belong to the specified batch, project, or verified review response.', v_pid;
    end if;

    if v_prop.owner_status not in ('accepted', 'edited')
       or not v_prop.quote_verified
       or pg_catalog.btrim(coalesce(v_prop.verbatim_quote, '')) = '' then
      raise exception 'BRIEFREADY_INVALID_STATE: Proposal (%) must be verified and explicitly accepted or edited.', v_pid;
    end if;

    if exists (
      select 1
      from public.project_revision_feedback_links l
      where l.proposal_id = v_prop.id
        and l.link_status = 'approved'
    ) then
      raise exception 'BRIEFREADY_INVALID_STATE: Proposal (%) has already been incorporated into an approved revision.', v_pid;
    end if;

    v_valid_count := v_valid_count + 1;
  end loop;

  if v_valid_count <> v_req_count then
    raise exception 'BRIEFREADY_INVALID_STATE: Selected proposals failed batch provenance validation.';
  end if;

  v_rev := public.create_project_revision_draft(
    p_project_id,
    p_base_project_version,
    p_base_state_hash,
    p_snapshot_schema_version,
    p_snapshot_state,
    p_label,
    'feedback_rerun',
    p_replace_existing_draft,
    p_snapshot_project_name,
    p_snapshot_project_type,
    p_snapshot_snippet,
    p_snapshot_readiness_score,
    p_snapshot_readiness_classification,
    p_snapshot_unresolved_decisions,
    p_snapshot_total_decisions,
    v_review_meta
  );

  v_rev_id := v_rev->>'id';

  insert into public.project_revision_feedback_links (
    revision_id,
    project_id,
    owner_id,
    batch_id,
    proposal_id,
    source_response_id,
    link_status,
    created_at
  )
  select
    v_rev_id,
    v_project.id,
    v_uid,
    v_batch.id,
    fp.id,
    fp.source_response_id,
    'draft',
    v_now
  from public.feedback_proposals fp
  where fp.id = any(p_proposal_ids)
    and fp.project_id = v_project.id
    and fp.owner_id = v_uid
    and fp.batch_id = v_batch.id;

  return pg_catalog.jsonb_build_object(
    'revision', v_rev,
    'linked_proposal_ids', pg_catalog.to_jsonb(p_proposal_ids)
  );
end;
$$;

revoke all on function public.create_feedback_revision_draft(
  text, text, text[], integer, text, integer, jsonb, text, boolean, text, text, text, integer, text, integer, integer, jsonb
) from public, anon, authenticated, service_role;
grant execute on function public.create_feedback_revision_draft(
  text, text, text[], integer, text, integer, jsonb, text, boolean, text, text, text, integer, text, integer, integer, jsonb
) to authenticated;

commit;
