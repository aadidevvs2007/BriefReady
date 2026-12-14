-- BriefReady Client Feedback Intelligence (Phase 3)
-- Migration 010: Proposal-to-Revision Lineage, Eligibility Enforcement & Duplicate-Application Prevention
--
-- Apply AFTER Migrations 001-009.
-- Safe and idempotent on repeated execution.
--
-- Security & Integrity guarantees:
--   1. `public.project_revision_feedback_links` records exact provenance linking an immutable
--      `feedback_rerun` revision back to its `feedback_analysis_batches` and `feedback_proposals`
--      rows and `source_response_id` using same-project/same-owner composite foreign keys.
--   2. Partial unique index `idx_prfl_one_approved_proposal` + trigger sync guarantees a proposal
--      incorporated into an approved revision cannot be incorporated twice, while discarded drafts
--      release proposals for explicit regeneration.
--   3. `FORCE ROW LEVEL SECURITY` + strict owner SELECT policy + zero direct INSERT/UPDATE/DELETE
--      grants on `public.project_revision_feedback_links`.
--   4. `public.create_feedback_revision_draft(...)` runs atomically under caller `auth.uid()`
--      with `search_path = ''`, verifies ownership/eligibility/provenance, delegates draft creation
--      to `public.create_project_revision_draft(...)` with forced `revision_kind = 'feedback_rerun'`,
--      and rolls back completely if any validation or insert fails.

begin;

-- ---------------------------------------------------------------------------
-- 1. Supporting composite uniqueness keys on revisions & feedback proposals
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'uq_project_revisions_project_owner_id'
      and conrelid = 'public.project_revisions'::regclass
  ) then
    alter table public.project_revisions
      add constraint uq_project_revisions_project_owner_id
      unique (project_id, owner_id, id);
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'uq_fp_provenance'
      and conrelid = 'public.feedback_proposals'::regclass
  ) then
    alter table public.feedback_proposals
      add constraint uq_fp_provenance
      unique (project_id, owner_id, batch_id, id, source_response_id);
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Revision-to-proposal lineage junction table
-- ---------------------------------------------------------------------------
create table if not exists public.project_revision_feedback_links (
  revision_id text not null,
  project_id text not null,
  owner_id uuid not null,
  batch_id text not null,
  proposal_id text not null,
  source_response_id text not null,
  link_status text not null default 'draft',
  created_at timestamptz not null default now(),
  primary key (revision_id, proposal_id),
  constraint prfl_status_valid check (link_status in ('draft', 'approved', 'discarded')),
  constraint fk_prfl_project_owner
    foreign key (project_id, owner_id)
    references public.projects(id, owner_id)
    on delete cascade,
  constraint fk_prfl_revision_same_project
    foreign key (project_id, owner_id, revision_id)
    references public.project_revisions(project_id, owner_id, id)
    on delete cascade,
  constraint fk_prfl_batch_same_project
    foreign key (project_id, owner_id, batch_id)
    references public.feedback_analysis_batches(project_id, owner_id, id)
    on delete cascade,
  constraint fk_prfl_proposal_provenance
    foreign key (project_id, owner_id, batch_id, proposal_id, source_response_id)
    references public.feedback_proposals(project_id, owner_id, batch_id, id, source_response_id)
    on delete cascade
);

create index if not exists idx_prfl_project_batch
  on public.project_revision_feedback_links (project_id, batch_id, revision_id);

create index if not exists idx_prfl_proposal
  on public.project_revision_feedback_links (proposal_id, link_status);

create unique index if not exists idx_prfl_one_approved_proposal
  on public.project_revision_feedback_links (proposal_id)
  where (link_status = 'approved');

revoke all on table public.project_revision_feedback_links
  from public, anon, authenticated, service_role;
grant select on table public.project_revision_feedback_links to authenticated;

alter table public.project_revision_feedback_links enable row level security;
alter table public.project_revision_feedback_links force row level security;

drop policy if exists "prfl_select_own" on public.project_revision_feedback_links;
create policy "prfl_select_own"
  on public.project_revision_feedback_links
  for select
  to authenticated
  using (
    (select auth.uid()) = owner_id
    and exists (
      select 1
      from public.projects p
      where p.id = project_revision_feedback_links.project_id
        and p.owner_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Trigger synchronization & eligibility/immutability guards
-- ---------------------------------------------------------------------------
create or replace function public.guard_revision_feedback_link_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rev_kind text;
  v_rev_status text;
  v_prop_status text;
  v_quote_verified boolean;
  v_verbatim_quote text;
  v_already_approved boolean;
begin
  select r.revision_kind, r.status
  into v_rev_kind, v_rev_status
  from public.project_revisions r
  where r.id = new.revision_id
    and r.project_id = new.project_id
    and r.owner_id = new.owner_id;

  if v_rev_kind is distinct from 'feedback_rerun' then
    raise exception 'BRIEFREADY_INVALID_STATE: Only feedback_rerun revisions may link feedback proposals.';
  end if;

  if new.link_status is distinct from v_rev_status then
    raise exception 'BRIEFREADY_INVALID_STATE: Feedback link status must match parent revision status.';
  end if;

  select fp.owner_status, fp.quote_verified, fp.verbatim_quote
  into v_prop_status, v_quote_verified, v_verbatim_quote
  from public.feedback_proposals fp
  where fp.id = new.proposal_id
    and fp.project_id = new.project_id
    and fp.owner_id = new.owner_id
    and fp.batch_id = new.batch_id
    and fp.source_response_id = new.source_response_id;

  if v_prop_status not in ('accepted', 'edited')
     or not coalesce(v_quote_verified, false)
     or pg_catalog.btrim(coalesce(v_verbatim_quote, '')) = '' then
    raise exception 'BRIEFREADY_INVALID_STATE: Only verified accepted or edited proposals can be linked to a revision.';
  end if;

  select exists(
    select 1
    from public.project_revision_feedback_links l
    where l.proposal_id = new.proposal_id
      and l.revision_id <> new.revision_id
      and l.link_status = 'approved'
  )
  into v_already_approved;

  if v_already_approved then
    raise exception 'BRIEFREADY_INVALID_STATE: Proposal (%) has already been incorporated into an approved revision.', new.proposal_id;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_revision_feedback_link_insert()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_prfl_01_validate_insert on public.project_revision_feedback_links;
create trigger trg_prfl_01_validate_insert
  before insert on public.project_revision_feedback_links
  for each row
  execute function public.guard_revision_feedback_link_insert();

create or replace function public.sync_feedback_links_on_revision_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conflict_prop text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'approved' then
    select l.proposal_id
    into v_conflict_prop
    from public.project_revision_feedback_links l
    join public.project_revision_feedback_links existing
      on existing.proposal_id = l.proposal_id
     and existing.revision_id <> l.revision_id
     and existing.link_status = 'approved'
    where l.revision_id = new.id
      and l.project_id = new.project_id
    limit 1;

    if v_conflict_prop is not null then
      raise exception 'BRIEFREADY_INVALID_STATE: Proposal (%) is already incorporated into another approved revision.', v_conflict_prop;
    end if;

    update public.project_revision_feedback_links
    set link_status = 'approved'
    where revision_id = new.id
      and project_id = new.project_id
      and owner_id = new.owner_id
      and link_status = 'draft';
  elsif new.status = 'discarded' then
    update public.project_revision_feedback_links
    set link_status = 'discarded'
    where revision_id = new.id
      and project_id = new.project_id
      and owner_id = new.owner_id
      and link_status = 'draft';
  end if;

  return new;
end;
$$;

revoke all on function public.sync_feedback_links_on_revision_status()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_project_revisions_sync_feedback_links on public.project_revisions;
create trigger trg_project_revisions_sync_feedback_links
  after update of status on public.project_revisions
  for each row
  execute function public.sync_feedback_links_on_revision_status();

create or replace function public.prevent_retriaging_approved_proposal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (
    new.owner_status is distinct from old.owner_status
    or new.owner_edited_title is distinct from old.owner_edited_title
    or new.owner_edited_description is distinct from old.owner_edited_description
  ) and exists (
    select 1
    from public.project_revision_feedback_links l
    where l.proposal_id = old.id
      and l.link_status = 'approved'
  ) then
    raise exception 'BRIEFREADY_INVALID_STATE: Proposals already incorporated into an approved revision cannot be retriaged.';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_retriaging_approved_proposal()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_feedback_proposals_02_lock_approved on public.feedback_proposals;
create trigger trg_feedback_proposals_02_lock_approved
  before update on public.feedback_proposals
  for each row
  execute function public.prevent_retriaging_approved_proposal();

-- ---------------------------------------------------------------------------
-- 4. Atomic Phase 3 RPC: create_feedback_revision_draft
-- ---------------------------------------------------------------------------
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
  v_batch public.feedback_analysis_batches%rowtype;
  v_req_count integer;
  v_distinct_count integer;
  v_valid_count integer;
  v_pid text;
  v_prop record;
  v_rev jsonb;
  v_rev_id text;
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

  -- Delegate draft revision creation strictly to Phase 1 RPC forcing revision_kind = 'feedback_rerun'.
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
    p_snapshot_total_decisions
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
  text, text, text[], integer, text, integer, jsonb, text, boolean, text, text, text, integer, text, integer, integer
) from public, anon, authenticated, service_role;
grant execute on function public.create_feedback_revision_draft(
  text, text, text[], integer, text, integer, jsonb, text, boolean, text, text, text, integer, text, integer, integer
) to authenticated;

commit;
