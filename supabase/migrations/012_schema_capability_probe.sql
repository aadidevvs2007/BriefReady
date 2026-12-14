-- BriefReady Production Safety Hardening
-- Migration 012: Least-Privilege Read-Only Schema & RPC Capability Probe
--
-- Apply AFTER Migrations 001-011.
-- Safe and idempotent on repeated execution.
--
-- Security guarantees:
--   1. `public.get_briefready_schema_capabilities()` inspects ONLY PostgreSQL system
--      catalogs (`pg_catalog.*`) and returns ONLY boolean capability metadata.
--   2. Zero user/project/revision/feedback rows, user IDs, secrets, or counts are
--      ever read or returned.
--   3. Uses `SECURITY DEFINER` with `SET search_path = ''`, explicit `pg_catalog.*`
--      qualification, and `REVOKE ALL FROM public, anon, authenticated, service_role`.
--   4. `EXECUTE` is granted SOLELY to `service_role` so only the FastAPI backend
--      using `SUPABASE_SECRET_KEY` can invoke this capability check.
--   5. `anon` and `authenticated` retain zero direct table privileges beyond existing
--      least-privilege grants and cannot call this probe.

begin;

create or replace function public.get_briefready_schema_capabilities()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_projects_cols boolean := false;
  v_rev_table_ok boolean := false;
  v_rev_base_cols boolean := false;
  v_rev_p4_cols boolean := false;
  v_007_rpcs_ok boolean := false;
  v_008_invariants_ok boolean := false;
  v_009_tables_ok boolean := false;
  v_009_rpcs_ok boolean := false;
  v_010_table_ok boolean := false;
  v_011_rpcs_ok boolean := false;
  v_single_overloads_ok boolean := false;
  v_grants_rls_ok boolean := false;
  v_mig_007 boolean := false;
  v_mig_008 boolean := false;
  v_mig_009 boolean := false;
  v_mig_010 boolean := false;
  v_mig_011 boolean := false;
  v_revisions_ready boolean := false;
  v_compare_ready boolean := false;
  v_feedback_analysis_ready boolean := false;
  v_feedback_draft_ready boolean := false;
  v_all_ready boolean := false;
begin
  -- 1. Check public.projects required columns & 008 NOT NULL invariant
  select
    (count(*) filter (where a.attname in ('state_hash', 'current_revision_id')) = 2),
    coalesce(bool_or(a.attname = 'current_revision_id' and a.attnotnull), false)
  into v_projects_cols, v_008_invariants_ok
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_attribute a on a.attrelid = c.oid
  where n.nspname = 'public'
    and c.relname = 'projects'
    and c.relkind = 'r'
    and a.attnum > 0
    and not a.attisdropped;

  v_008_invariants_ok :=
    v_008_invariants_ok
    and not pg_catalog.has_table_privilege('authenticated', 'public.projects', 'INSERT')
    and not pg_catalog.has_column_privilege('authenticated', 'public.projects', 'schema_version', 'UPDATE')
    and not exists (
      select 1
      from pg_catalog.pg_policies pol
      where pol.schemaname = 'public'
        and pol.tablename = 'projects'
        and pol.policyname = 'projects_insert_own'
    );

  -- 2. Check public.project_revisions existence, RLS+FORCE RLS, Phase 1 cols, Phase 4 cols
  select
    coalesce(bool_and(c.relrowsecurity and c.relforcerowsecurity), false)
  into v_rev_table_ok
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'project_revisions'
    and c.relkind = 'r';

  if v_rev_table_ok then
    select
      (count(*) filter (where a.attname in (
        'id', 'project_id', 'owner_id', 'revision_number', 'revision_kind', 'status',
        'label', 'snapshot_project_name', 'snapshot_project_type', 'snapshot_snippet',
        'snapshot_readiness_score', 'snapshot_readiness_classification',
        'snapshot_unresolved_decisions', 'snapshot_total_decisions',
        'parent_revision_id', 'restored_from_revision_id',
        'base_project_version', 'base_state_hash',
        'snapshot_schema_version', 'snapshot_state', 'snapshot_hash',
        'created_at', 'approved_at', 'approved_by', 'discarded_at', 'discarded_by'
      )) = 26),
      (count(*) filter (where a.attname in (
        'base_snapshot_schema_version', 'base_snapshot_state',
        'base_project_metadata', 'review_metadata'
      )) = 4)
    into v_rev_base_cols, v_rev_p4_cols
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'public'
      and c.relname = 'project_revisions'
      and c.relkind = 'r'
      and a.attnum > 0
      and not a.attisdropped;
  end if;

  -- 3. Check Phase 2 (009) & Phase 3 (010) tables + RLS + FORCE RLS
  select
    (
      count(*) filter (
        where c.relname in (
          'feedback_analysis_batches',
          'feedback_analysis_batch_responses',
          'feedback_proposals'
        )
        and c.relrowsecurity
        and c.relforcerowsecurity
      ) = 3
    ),
    (
      count(*) filter (
        where c.relname = 'project_revision_feedback_links'
        and c.relrowsecurity
        and c.relforcerowsecurity
      ) = 1
    )
  into v_009_tables_ok, v_010_table_ok
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind = 'r';

  -- 4. Check exact RPC signatures & zero obsolete callable overloads
  v_007_rpcs_ok :=
    exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'create_cloud_project_with_initial_revision'
        and pg_catalog.oidvectortypes(p.proargtypes) =
            'text, text, text, text, integer, integer, text, integer, integer, boolean, jsonb'
    )
    and exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'create_manual_revision_checkpoint'
        and pg_catalog.oidvectortypes(p.proargtypes) = 'text, integer, text'
    )
    and exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'approve_project_revision'
        and pg_catalog.oidvectortypes(p.proargtypes) = 'text, text, integer'
    )
    and exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'discard_project_revision'
        and pg_catalog.oidvectortypes(p.proargtypes) = 'text, text'
    )
    and exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'restore_project_revision'
        and pg_catalog.oidvectortypes(p.proargtypes) = 'text, text, integer, boolean, text'
    )
    and exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'compute_project_state_hash'
        and pg_catalog.oidvectortypes(p.proargtypes) = 'integer, jsonb'
    );

  v_009_rpcs_ok :=
    exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'create_feedback_analysis_batch'
        and pg_catalog.oidvectortypes(p.proargtypes) =
            'text, text, integer, text, text, jsonb, text[], jsonb'
    )
    and exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'triage_feedback_proposal'
        and pg_catalog.oidvectortypes(p.proargtypes) =
            'text, text, text, text, text, text, text'
    );

  v_011_rpcs_ok :=
    exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'create_project_revision_draft'
        and pg_catalog.oidvectortypes(p.proargtypes) =
            'text, integer, text, integer, jsonb, text, text, boolean, text, text, text, integer, text, integer, integer, jsonb'
    )
    and exists (
      select 1 from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname = 'create_feedback_revision_draft'
        and pg_catalog.oidvectortypes(p.proargtypes) =
            'text, text, text[], integer, text, integer, jsonb, text, boolean, text, text, text, integer, text, integer, integer, jsonb'
    );

  select
    (select count(*) from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'approve_project_revision') = 1
    and (select count(*) from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'restore_project_revision') = 1
    and (select count(*) from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'create_project_revision_draft') = 1
    and (select count(*) from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'create_feedback_revision_draft') = 1
    and (select count(*) from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'create_feedback_analysis_batch') = 1
    and (select count(*) from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'triage_feedback_proposal') = 1
  into v_single_overloads_ok;

  -- 5. Least-privilege table grant checks (anon & service_role zero direct table grants;
  --    authenticated holds SELECT-only on revision & feedback tables)
  v_grants_rls_ok :=
    v_rev_table_ok
    and not pg_catalog.has_table_privilege('anon', 'public.projects', 'SELECT, INSERT, UPDATE, DELETE')
    and not pg_catalog.has_table_privilege('anon', 'public.project_revisions', 'SELECT, INSERT, UPDATE, DELETE')
    and not pg_catalog.has_table_privilege('authenticated', 'public.project_revisions', 'INSERT, UPDATE, DELETE')
    and (
      not v_009_tables_ok
      or (
        not pg_catalog.has_table_privilege('anon', 'public.feedback_analysis_batches', 'SELECT, INSERT, UPDATE, DELETE')
        and not pg_catalog.has_table_privilege('anon', 'public.feedback_proposals', 'SELECT, INSERT, UPDATE, DELETE')
        and not pg_catalog.has_table_privilege('authenticated', 'public.feedback_analysis_batches', 'INSERT, UPDATE, DELETE')
        and not pg_catalog.has_table_privilege('authenticated', 'public.feedback_proposals', 'INSERT, UPDATE, DELETE')
      )
    )
    and (
      not v_010_table_ok
      or (
        not pg_catalog.has_table_privilege('anon', 'public.project_revision_feedback_links', 'SELECT, INSERT, UPDATE, DELETE')
        and not pg_catalog.has_table_privilege('authenticated', 'public.project_revision_feedback_links', 'INSERT, UPDATE, DELETE')
      )
    );

  v_mig_007 := v_projects_cols and v_rev_table_ok and v_rev_base_cols and v_007_rpcs_ok;
  v_mig_008 := v_mig_007 and v_008_invariants_ok;
  v_mig_009 := v_mig_007 and v_009_tables_ok and v_009_rpcs_ok;
  v_mig_010 := v_mig_009 and v_010_table_ok;
  v_mig_011 := v_mig_010 and v_rev_p4_cols and v_011_rpcs_ok and v_single_overloads_ok;

  v_revisions_ready := v_mig_007 and v_rev_p4_cols and v_single_overloads_ok and v_grants_rls_ok;
  v_feedback_analysis_ready := v_mig_009 and v_grants_rls_ok;
  v_feedback_draft_ready := v_mig_011 and v_grants_rls_ok;
  v_compare_ready := v_mig_011 and v_grants_rls_ok;
  v_all_ready := v_mig_008 and v_mig_011 and v_grants_rls_ok;

  return pg_catalog.jsonb_build_object(
    'capability_version', 1,
    'migration_007_revisions', v_mig_007,
    'migration_008_project_invariants', v_mig_008,
    'migration_009_feedback_tables', v_mig_009,
    'migration_010_feedback_lineage', v_mig_010,
    'migration_011_draft_baselines', v_mig_011,
    'rpcs_single_canonical_overload', v_single_overloads_ok,
    'grants_and_rls_enforced', v_grants_rls_ok,
    'revisions_ready', v_revisions_ready,
    'revision_compare_ready', v_compare_ready,
    'feedback_analysis_ready', v_feedback_analysis_ready,
    'feedback_draft_ready', v_feedback_draft_ready,
    'all_capabilities_ready', v_all_ready
  );
end;
$$;

revoke all on function public.get_briefready_schema_capabilities()
  from public, anon, authenticated, service_role;
grant execute on function public.get_briefready_schema_capabilities()
  to service_role;

notify pgrst, 'reload schema';

commit;
