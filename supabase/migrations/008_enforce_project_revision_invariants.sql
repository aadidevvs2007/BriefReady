-- BriefReady Client Feedback Intelligence (Phase 1)
-- Migration 008: Finalize Initial Revision Enforcement & Revoke Direct Project INSERT
--
-- Apply STRICTLY AFTER Migration 007 AND AFTER deploying the backend using
-- `public.create_cloud_project_with_initial_revision(...)` across all project
-- creation paths (create, example, import, migrate, conflict copy).
--
-- Behavior:
--   1. Runs a catch-up backfill for any project created during the 007 rollout window.
--   2. Verifies every project has exactly one initial approved Revision 1 and a valid
--      current_revision_id pointing to an approved revision of the same project.
--   3. Enforces `public.projects.current_revision_id NOT NULL`.
--   4. Revokes direct `INSERT` on `public.projects` from `authenticated` (and drops
--      the direct insert RLS policy) so new cloud projects can be created solely
--      through `public.create_cloud_project_with_initial_revision(...)`.

begin;

-- 1. Catch-up backfill + invariant verification inside one locking transaction
do $$
declare
  v_proj record;
  v_rev_id text;
  v_hash text;
  v_bad_count integer;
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

  -- Verify every project has exactly one initial approved Revision 1
  select count(*)
  into v_bad_count
  from public.projects p
  where not exists (
    select 1
    from public.project_revisions r
    where r.project_id = p.id
      and r.owner_id = p.owner_id
      and r.revision_number = 1
      and r.revision_kind = 'initial'
      and r.status = 'approved'
      and char_length(r.snapshot_project_name) between 1 and 200
      and r.snapshot_readiness_score between 0 and 100
      and r.snapshot_unresolved_decisions <= r.snapshot_total_decisions
  )
  or (
    select count(*)
    from public.project_revisions r2
    where r2.project_id = p.id
      and r2.revision_number = 1
  ) <> 1;

  if v_bad_count > 0 then
    raise exception 'MIGRATION_008_INVARIANT_FAILED: % project(s) lack a unique initial approved Revision 1.', v_bad_count;
  end if;

  -- Verify every current_revision_id points to an approved revision of the exact same project
  select count(*)
  into v_bad_count
  from public.projects p
  where p.current_revision_id is null
     or not exists (
       select 1
       from public.project_revisions r
       where r.project_id = p.id
         and r.owner_id = p.owner_id
         and r.id = p.current_revision_id
         and r.status = 'approved'
     );

  if v_bad_count > 0 then
    raise exception 'MIGRATION_008_INVARIANT_FAILED: % project(s) have invalid current_revision_id pointers.', v_bad_count;
  end if;
end
$$;

-- 2. Flush deferred constraint triggers cleanly, then enforce NOT NULL on current_revision_id
set constraints all immediate;

alter table public.projects
  alter column current_revision_id set not null;

-- 3. Revoke direct INSERT on public.projects so creation is strictly RPC-only
revoke insert on table public.projects
  from public, anon, authenticated, service_role;

drop policy if exists "projects_insert_own" on public.projects;

commit;
