-- BriefReady Client Feedback Intelligence (Phase 2)
-- Migration 009: Provenance-Verified Feedback Analysis Batches & Owner Proposal Triage
--
-- Apply AFTER Migrations 001-008.
-- Safe and idempotent on repeated execution.
--
-- Security & Provenance guarantees:
--   1. Normalized junction table `public.feedback_analysis_batch_responses` + composite
--      foreign keys guarantee every analysed response belongs to the exact project,
--      owner, review link, and immutable snapshot_hash referenced by the batch.
--   2. Composite FK on `public.feedback_proposals` ensures no proposal can reference a
--      response outside its own `batch_id` or from another project/owner/snapshot.
--   3. DB check constraint `fp_verified_before_accept` + trigger + RPC validation prevent
--      unverified quotes (`quote_verified = false`) from ever becoming `accepted` or `edited`.
--   4. `FORCE ROW LEVEL SECURITY` + strict owner SELECT policies + zero direct INSERT/UPDATE/DELETE
--      grants on all Phase 2 tables for `authenticated`, `anon`, and `service_role`.
--   5. All mutations occur exclusively through narrow `SECURITY DEFINER` RPCs with
--      `search_path = ''`, explicit `auth.uid()` ownership verification, project row locking,
--      concurrency version/hash validation, and `EXECUTE` granted solely to `authenticated`.

begin;

-- ---------------------------------------------------------------------------
-- 1. Supporting composite uniqueness keys on review links & responses
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'uq_crl_project_owner_id_hash'
      and conrelid = 'public.client_review_links'::regclass
  ) then
    alter table public.client_review_links
      add constraint uq_crl_project_owner_id_hash
      unique (project_id, owner_id, id, snapshot_hash);
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'uq_crr_project_link_id_hash'
      and conrelid = 'public.client_review_responses'::regclass
  ) then
    alter table public.client_review_responses
      add constraint uq_crr_project_link_id_hash
      unique (project_id, review_link_id, id, snapshot_hash);
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Feedback analysis batches
-- ---------------------------------------------------------------------------
create table if not exists public.feedback_analysis_batches (
  id text primary key,
  project_id text not null,
  owner_id uuid not null,
  base_revision_id text not null,
  base_project_version integer not null,
  base_state_hash text not null,
  model_name text not null,
  usage_metadata jsonb not null default '{}'::jsonb,
  status text not null default 'completed',
  created_at timestamptz not null default now(),
  constraint fab_id_len check (char_length(id) between 4 and 128),
  constraint fab_base_version_pos check (base_project_version >= 1),
  constraint fab_base_hash_hex check (base_state_hash ~ '^[0-9a-f]{64}$'),
  constraint fab_model_len check (char_length(btrim(model_name)) between 1 and 120),
  constraint fab_usage_is_object check (jsonb_typeof(usage_metadata) = 'object'),
  constraint fab_status_valid check (status in ('completed')),
  constraint uq_fab_project_owner_id unique (project_id, owner_id, id),
  constraint uq_fab_project_id unique (project_id, id),
  constraint fk_fab_project_owner
    foreign key (project_id, owner_id)
    references public.projects(id, owner_id)
    on delete cascade,
  constraint fk_fab_base_revision
    foreign key (project_id, base_revision_id)
    references public.project_revisions(project_id, id)
    deferrable initially deferred
);

create index if not exists idx_feedback_batches_project_created
  on public.feedback_analysis_batches (project_id, created_at desc);

revoke all on table public.feedback_analysis_batches
  from public, anon, authenticated, service_role;
grant select on table public.feedback_analysis_batches to authenticated;

alter table public.feedback_analysis_batches enable row level security;
alter table public.feedback_analysis_batches force row level security;

drop policy if exists "fab_select_own" on public.feedback_analysis_batches;
create policy "fab_select_own"
  on public.feedback_analysis_batches
  for select
  to authenticated
  using (
    (select auth.uid()) = owner_id
    and exists (
      select 1
      from public.projects p
      where p.id = feedback_analysis_batches.project_id
        and p.owner_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Normalized junction table proving selected response provenance
-- ---------------------------------------------------------------------------
create table if not exists public.feedback_analysis_batch_responses (
  batch_id text not null,
  project_id text not null,
  owner_id uuid not null,
  response_id text not null,
  review_link_id text not null,
  snapshot_hash text not null,
  created_at timestamptz not null default now(),
  primary key (batch_id, response_id),
  constraint fabr_snapshot_hash_hex check (snapshot_hash ~ '^[0-9a-f]{64}$'),
  constraint uq_fabr_batch_provenance unique (
    batch_id,
    project_id,
    owner_id,
    response_id,
    review_link_id,
    snapshot_hash
  ),
  constraint fk_fabr_batch
    foreign key (project_id, owner_id, batch_id)
    references public.feedback_analysis_batches(project_id, owner_id, id)
    on delete cascade,
  constraint fk_fabr_response_provenance
    foreign key (project_id, review_link_id, response_id, snapshot_hash)
    references public.client_review_responses(project_id, review_link_id, id, snapshot_hash)
    on delete cascade,
  constraint fk_fabr_link_provenance
    foreign key (project_id, owner_id, review_link_id, snapshot_hash)
    references public.client_review_links(project_id, owner_id, id, snapshot_hash)
    on delete cascade
);

create index if not exists idx_feedback_batch_responses_project_resp
  on public.feedback_analysis_batch_responses (project_id, response_id);

revoke all on table public.feedback_analysis_batch_responses
  from public, anon, authenticated, service_role;
grant select on table public.feedback_analysis_batch_responses to authenticated;

alter table public.feedback_analysis_batch_responses enable row level security;
alter table public.feedback_analysis_batch_responses force row level security;

drop policy if exists "fabr_select_own" on public.feedback_analysis_batch_responses;
create policy "fabr_select_own"
  on public.feedback_analysis_batch_responses
  for select
  to authenticated
  using (
    (select auth.uid()) = owner_id
    and exists (
      select 1
      from public.projects p
      where p.id = feedback_analysis_batch_responses.project_id
        and p.owner_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Individual atomic feedback proposals with provenance & owner triage state
-- ---------------------------------------------------------------------------
create table if not exists public.feedback_proposals (
  id text primary key,
  project_id text not null,
  owner_id uuid not null,
  batch_id text not null,
  source_response_id text not null,
  source_review_link_id text not null,
  source_snapshot_hash text not null,
  verbatim_quote text not null default '',
  quote_verified boolean not null default false,
  verification_failure_reason text not null default '',
  proposal_type text not null,
  target_entity_id text null,
  proposed_title text not null,
  proposed_description text not null default '',
  rationale text not null default '',
  impact_summary text not null default '',
  owner_status text not null default 'pending',
  owner_edited_title text null,
  owner_edited_description text null,
  owner_confirmation_note text not null default '',
  linked_decision_id text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fp_id_len check (char_length(id) between 4 and 128),
  constraint fp_snapshot_hash_hex check (source_snapshot_hash ~ '^[0-9a-f]{64}$'),
  constraint fp_quote_len check (char_length(verbatim_quote) <= 4000),
  constraint fp_verify_reason_len check (char_length(verification_failure_reason) <= 500),
  constraint fp_type_valid check (
    proposal_type in (
      'add_requirement',
      'modify_requirement',
      'remove_requirement',
      'clarify_decision',
      'add_deliverable',
      'modify_constraint'
    )
  ),
  constraint fp_target_id_len check (
    target_entity_id is null or char_length(target_entity_id) <= 120
  ),
  constraint fp_title_len check (char_length(btrim(proposed_title)) between 1 and 300),
  constraint fp_description_len check (char_length(proposed_description) <= 4000),
  constraint fp_rationale_len check (char_length(rationale) <= 2000),
  constraint fp_impact_len check (char_length(impact_summary) <= 2000),
  constraint fp_owner_status_valid check (
    owner_status in ('pending', 'accepted', 'edited', 'rejected')
  ),
  constraint fp_verified_before_accept check (
    quote_verified or owner_status in ('pending', 'rejected')
  ),
  constraint fp_edited_title_len check (
    owner_edited_title is null or char_length(btrim(owner_edited_title)) between 1 and 300
  ),
  constraint fp_edited_requires_title check (
    owner_status <> 'edited'
    or (
      owner_edited_title is not null
      and char_length(btrim(owner_edited_title)) between 1 and 300
    )
  ),
  constraint fp_edited_desc_len check (
    owner_edited_description is null or char_length(owner_edited_description) <= 4000
  ),
  constraint fp_confirm_note_len check (char_length(owner_confirmation_note) <= 2000),
  constraint fp_linked_decision_len check (
    linked_decision_id is null or char_length(linked_decision_id) <= 120
  ),
  constraint fp_project_owner
    foreign key (project_id, owner_id)
    references public.projects(id, owner_id)
    on delete cascade,
  constraint fp_batch_response_provenance
    foreign key (
      batch_id,
      project_id,
      owner_id,
      source_response_id,
      source_review_link_id,
      source_snapshot_hash
    )
    references public.feedback_analysis_batch_responses(
      batch_id,
      project_id,
      owner_id,
      response_id,
      review_link_id,
      snapshot_hash
    )
    on delete cascade
);

create index if not exists idx_feedback_proposals_project_batch_created
  on public.feedback_proposals (project_id, batch_id, created_at asc);

create index if not exists idx_feedback_proposals_project_status
  on public.feedback_proposals (project_id, owner_status);

drop trigger if exists trg_feedback_proposals_updated_at on public.feedback_proposals;
create trigger trg_feedback_proposals_updated_at
  before update on public.feedback_proposals
  for each row
  execute function public.set_updated_at();

create or replace function public.guard_feedback_proposal_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.project_id is distinct from old.project_id
     or new.owner_id is distinct from old.owner_id
     or new.batch_id is distinct from old.batch_id
     or new.source_response_id is distinct from old.source_response_id
     or new.source_review_link_id is distinct from old.source_review_link_id
     or new.source_snapshot_hash is distinct from old.source_snapshot_hash
     or new.verbatim_quote is distinct from old.verbatim_quote
     or new.quote_verified is distinct from old.quote_verified
     or new.verification_failure_reason is distinct from old.verification_failure_reason
     or new.proposal_type is distinct from old.proposal_type
     or new.target_entity_id is distinct from old.target_entity_id
     or new.proposed_title is distinct from old.proposed_title
     or new.proposed_description is distinct from old.proposed_description
     or new.rationale is distinct from old.rationale
     or new.impact_summary is distinct from old.impact_summary
     or new.created_at is distinct from old.created_at then
    raise exception 'PROPOSAL_PROVENANCE_IMMUTABLE: Feedback proposal source provenance and AI decomposition fields cannot be modified.';
  end if;

  if not new.quote_verified and new.owner_status in ('accepted', 'edited') then
    raise exception 'BRIEFREADY_INVALID_STATE: Unverified feedback proposals cannot be accepted or edited.';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_feedback_proposal_mutation()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_feedback_proposals_01_immutable on public.feedback_proposals;
create trigger trg_feedback_proposals_01_immutable
  before update on public.feedback_proposals
  for each row
  execute function public.guard_feedback_proposal_mutation();

revoke all on table public.feedback_proposals
  from public, anon, authenticated, service_role;
grant select on table public.feedback_proposals to authenticated;

alter table public.feedback_proposals enable row level security;
alter table public.feedback_proposals force row level security;

drop policy if exists "fp_select_own" on public.feedback_proposals;
create policy "fp_select_own"
  on public.feedback_proposals
  for select
  to authenticated
  using (
    (select auth.uid()) = owner_id
    and exists (
      select 1
      from public.projects p
      where p.id = feedback_proposals.project_id
        and p.owner_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Atomic Owner RPCs (SECURITY DEFINER, search_path = '', auth.uid())
-- ---------------------------------------------------------------------------
create or replace function public.create_feedback_analysis_batch(
  p_project_id text,
  p_base_revision_id text,
  p_base_project_version integer,
  p_base_state_hash text,
  p_model_name text,
  p_usage_metadata jsonb,
  p_response_ids text[],
  p_proposals jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_project public.projects%rowtype;
  v_req_count integer;
  v_distinct_count integer;
  v_verified_count integer;
  v_batch_id text;
  v_now timestamptz := pg_catalog.now();
  v_batch public.feedback_analysis_batches%rowtype;
  v_prop jsonb;
  v_source_resp_id text;
  v_resp_row record;
  v_prop_id text;
  v_quote text;
  v_quote_verified boolean;
  v_fail_reason text;
  v_proposals_out jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;

  if p_response_ids is null or coalesce(pg_catalog.array_length(p_response_ids, 1), 0) = 0 then
    raise exception 'BRIEFREADY_INVALID_STATE: At least one client feedback response must be selected.';
  end if;

  v_req_count := pg_catalog.array_length(p_response_ids, 1);
  if v_req_count > 20 then
    raise exception 'BRIEFREADY_INVALID_STATE: Too many client responses selected in a single analysis batch.';
  end if;

  select pg_catalog.count(distinct rid)::integer
  into v_distinct_count
  from pg_catalog.unnest(p_response_ids) as rid
  where rid is not null and pg_catalog.btrim(rid) <> '';

  if v_distinct_count <> v_req_count then
    raise exception 'BRIEFREADY_INVALID_STATE: Selected feedback response IDs must be unique and non-empty.';
  end if;

  if pg_catalog.jsonb_typeof(coalesce(p_proposals, '[]'::jsonb)) <> 'array' then
    raise exception 'BRIEFREADY_INVALID_STATE: Proposals payload must be a JSON array.';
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
     or v_project.state_hash is distinct from p_base_state_hash
     or v_project.current_revision_id is distinct from p_base_revision_id then
    raise exception 'BRIEFREADY_STALE_DRAFT: Project working state changed while feedback analysis was running.';
  end if;

  -- Verify every selected response belongs strictly to this exact project & owned review link
  select pg_catalog.count(*)::integer
  into v_verified_count
  from public.client_review_responses crr
  join public.client_review_links crl
    on crl.id = crr.review_link_id
   and crl.project_id = crr.project_id
   and crl.snapshot_hash = crr.snapshot_hash
  where crr.project_id = v_project.id
    and crl.owner_id = v_uid
    and crr.id = any(p_response_ids);

  if v_verified_count <> v_req_count then
    raise exception 'BRIEFREADY_FORBIDDEN: One or more selected feedback responses do not belong to this owned project.';
  end if;

  v_batch_id := 'fbat_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');

  insert into public.feedback_analysis_batches (
    id,
    project_id,
    owner_id,
    base_revision_id,
    base_project_version,
    base_state_hash,
    model_name,
    usage_metadata,
    status,
    created_at
  )
  values (
    v_batch_id,
    v_project.id,
    v_uid,
    p_base_revision_id,
    v_project.version,
    v_project.state_hash,
    pg_catalog.left(pg_catalog.btrim(coalesce(p_model_name, 'unknown')), 120),
    coalesce(p_usage_metadata, '{}'::jsonb),
    'completed',
    v_now
  )
  returning * into v_batch;

  insert into public.feedback_analysis_batch_responses (
    batch_id,
    project_id,
    owner_id,
    response_id,
    review_link_id,
    snapshot_hash,
    created_at
  )
  select
    v_batch.id,
    v_project.id,
    v_uid,
    crr.id,
    crr.review_link_id,
    crr.snapshot_hash,
    v_now
  from public.client_review_responses crr
  join public.client_review_links crl
    on crl.id = crr.review_link_id
   and crl.project_id = crr.project_id
   and crl.snapshot_hash = crr.snapshot_hash
  where crr.project_id = v_project.id
    and crl.owner_id = v_uid
    and crr.id = any(p_response_ids);

  for v_prop in
    select value
    from pg_catalog.jsonb_array_elements(coalesce(p_proposals, '[]'::jsonb))
  loop
    v_source_resp_id := nullif(pg_catalog.btrim(coalesce(v_prop->>'source_response_id', '')), '');
    if v_source_resp_id is null then
      raise exception 'BRIEFREADY_INVALID_STATE: Proposal is missing source_response_id.';
    end if;

    select
      crr.id as response_id,
      crr.review_link_id,
      crr.snapshot_hash,
      crr.comment
    into v_resp_row
    from public.feedback_analysis_batch_responses fabr
    join public.client_review_responses crr
      on crr.id = fabr.response_id
     and crr.project_id = fabr.project_id
    where fabr.batch_id = v_batch.id
      and fabr.response_id = v_source_resp_id;

    if not found then
      raise exception 'BRIEFREADY_INVALID_STATE: Proposal source_response_id (%) is not part of this analysis batch.', v_source_resp_id;
    end if;

    v_quote := pg_catalog.btrim(coalesce(v_prop->>'verbatim_quote', ''));
    v_quote_verified := coalesce((v_prop->>'quote_verified')::boolean, false);
    v_fail_reason := pg_catalog.left(coalesce(v_prop->>'verification_failure_reason', ''), 500);

    -- Defense-in-depth SQL verification: never store quote_verified = true unless
    -- verbatim_quote is a non-empty exact substring of the persisted comment row.
    if v_quote_verified then
      if v_quote = '' or pg_catalog.strpos(v_resp_row.comment, v_quote) = 0 then
        v_quote_verified := false;
        if v_fail_reason = '' then
          v_fail_reason := 'Proposed quotation was not found verbatim in persisted client comment.';
        end if;
      else
        v_fail_reason := '';
      end if;
    elsif v_fail_reason = '' then
      v_fail_reason := 'Quotation failed verbatim verification.';
    end if;

    v_prop_id := 'fprop_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');

    insert into public.feedback_proposals (
      id,
      project_id,
      owner_id,
      batch_id,
      source_response_id,
      source_review_link_id,
      source_snapshot_hash,
      verbatim_quote,
      quote_verified,
      verification_failure_reason,
      proposal_type,
      target_entity_id,
      proposed_title,
      proposed_description,
      rationale,
      impact_summary,
      owner_status,
      created_at,
      updated_at
    )
    values (
      v_prop_id,
      v_project.id,
      v_uid,
      v_batch.id,
      v_resp_row.response_id,
      v_resp_row.review_link_id,
      v_resp_row.snapshot_hash,
      pg_catalog.left(v_quote, 4000),
      v_quote_verified,
      v_fail_reason,
      coalesce(v_prop->>'proposal_type', 'modify_requirement'),
      nullif(pg_catalog.left(pg_catalog.btrim(coalesce(v_prop->>'target_entity_id', '')), 120), ''),
      pg_catalog.left(pg_catalog.btrim(coalesce(v_prop->>'proposed_title', '')), 300),
      pg_catalog.left(coalesce(v_prop->>'proposed_description', ''), 4000),
      pg_catalog.left(coalesce(v_prop->>'rationale', ''), 2000),
      pg_catalog.left(coalesce(v_prop->>'impact_summary', ''), 2000),
      'pending',
      v_now,
      v_now
    );

    v_proposals_out := v_proposals_out || pg_catalog.jsonb_build_array(
      (
        select pg_catalog.to_jsonb(fp)
        from public.feedback_proposals fp
        where fp.id = v_prop_id
      )
    );
  end loop;

  return pg_catalog.jsonb_build_object(
    'batch', pg_catalog.to_jsonb(v_batch),
    'response_ids', pg_catalog.to_jsonb(p_response_ids),
    'proposals', v_proposals_out
  );
end;
$$;

create or replace function public.triage_feedback_proposal(
  p_project_id text,
  p_proposal_id text,
  p_status text,
  p_edited_title text default null,
  p_edited_description text default null,
  p_confirmation_note text default '',
  p_linked_decision_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_project public.projects%rowtype;
  v_prop public.feedback_proposals%rowtype;
  v_clean_edited_title text;
  v_clean_edited_desc text;
  v_clean_note text;
  v_clean_decision_id text;
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;

  if p_status not in ('pending', 'accepted', 'edited', 'rejected') then
    raise exception 'BRIEFREADY_INVALID_STATE: Unsupported proposal status (%).', p_status;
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
  into v_prop
  from public.feedback_proposals fp
  where fp.id = p_proposal_id
    and fp.project_id = v_project.id
  for update;

  if v_prop.id is null then
    raise exception 'BRIEFREADY_NOT_FOUND: Feedback proposal was not found.';
  end if;
  if v_prop.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this feedback proposal.';
  end if;

  if not v_prop.quote_verified and p_status in ('accepted', 'edited') then
    raise exception 'BRIEFREADY_INVALID_STATE: Unverified feedback proposals cannot be accepted or edited.';
  end if;

  v_clean_edited_title := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_edited_title, '')), 300), '');
  v_clean_edited_desc := case
    when p_edited_description is null then null
    else pg_catalog.left(p_edited_description, 4000)
  end;
  v_clean_note := pg_catalog.left(pg_catalog.btrim(coalesce(p_confirmation_note, '')), 2000);
  v_clean_decision_id := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_linked_decision_id, '')), 120), '');

  if p_status = 'edited' and v_clean_edited_title is null then
    raise exception 'BRIEFREADY_INVALID_STATE: Edited proposal status requires a non-empty edited title.';
  end if;

  if p_status <> 'edited' then
    v_clean_edited_title := null;
    v_clean_edited_desc := null;
  end if;

  update public.feedback_proposals
  set owner_status = p_status,
      owner_edited_title = v_clean_edited_title,
      owner_edited_description = v_clean_edited_desc,
      owner_confirmation_note = v_clean_note,
      linked_decision_id = v_clean_decision_id
  where id = v_prop.id
    and project_id = v_project.id
    and owner_id = v_uid
  returning * into v_prop;

  return pg_catalog.to_jsonb(v_prop);
end;
$$;

revoke all on function public.create_feedback_analysis_batch(
  text, text, integer, text, text, jsonb, text[], jsonb
) from public, anon, authenticated, service_role;
grant execute on function public.create_feedback_analysis_batch(
  text, text, integer, text, text, jsonb, text[], jsonb
) to authenticated;

revoke all on function public.triage_feedback_proposal(
  text, text, text, text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.triage_feedback_proposal(
  text, text, text, text, text, text, text
) to authenticated;

commit;
