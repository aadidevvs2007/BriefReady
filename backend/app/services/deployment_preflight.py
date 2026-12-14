"""Read-only deployment preflight checks distinguishing offline SQL simulation from live DB verification.

This utility NEVER modifies database state, NEVER applies migrations, and NEVER
prints secrets. It supports:
  1. Offline repository SQL migration static audit (simulation mode).
  2. Hosted read-only Supabase capability RPC check (uses SUPABASE_SECRET_KEY strictly
     on get_briefready_schema_capabilities without mutating any state).
  3. Authoritative read-only PostgreSQL audit SQL bundle for verifying live catalog,
     overloads, RLS/FORCE RLS, grants, revision invariants, provenance, and hashes.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
import re
from typing import Dict, List, Sequence, Tuple

from app.core.config import Settings
from app.services.project_store import SupabaseProjectStore

EXPECTED_MIGRATIONS: Tuple[str, ...] = (
    "001_init_profiles_and_projects.sql",
    "002_client_review_links.sql",
    "003_harden_client_review_permissions.sql",
    "004_enable_server_gateway_review_rpc.sql",
    "005_restrict_review_rpc_to_server_gateway.sql",
    "006_restrict_trigger_function_execution.sql",
    "007_immutable_project_revisions.sql",
    "008_enforce_project_revision_invariants.sql",
    "009_client_feedback_intelligence.sql",
    "010_phase3_feedback_revision_lineage.sql",
    "011_phase4_draft_baseline_and_review_metadata.sql",
    "012_schema_capability_probe.sql",
    "013_preserve_edited_proposal_on_accept.sql",
)

EXPECTED_FINAL_RPC_SIGNATURES: Dict[str, Tuple[str, ...]] = {
    "create_cloud_project_with_initial_revision": (
        "text",
        "text",
        "text",
        "text",
        "integer",
        "integer",
        "text",
        "integer",
        "integer",
        "boolean",
        "jsonb",
    ),
    "create_manual_revision_checkpoint": ("text", "integer", "text"),
    "approve_project_revision": ("text", "text", "integer"),
    "discard_project_revision": ("text", "text"),
    "restore_project_revision": ("text", "text", "integer", "boolean", "text"),
    "create_project_revision_draft": (
        "text",
        "integer",
        "text",
        "integer",
        "jsonb",
        "text",
        "text",
        "boolean",
        "text",
        "text",
        "text",
        "integer",
        "text",
        "integer",
        "integer",
        "jsonb",
    ),
    "create_feedback_analysis_batch": (
        "text",
        "text",
        "integer",
        "text",
        "text",
        "jsonb",
        "text[]",
        "jsonb",
    ),
    "triage_feedback_proposal": (
        "text",
        "text",
        "text",
        "text",
        "text",
        "text",
        "text",
    ),
    "create_feedback_revision_draft": (
        "text",
        "text",
        "text[]",
        "integer",
        "text",
        "integer",
        "jsonb",
        "text",
        "boolean",
        "text",
        "text",
        "text",
        "integer",
        "text",
        "integer",
        "integer",
        "jsonb",
    ),
    "get_public_client_review": ("text",),
    "submit_public_client_review": (
        "text",
        "text",
        "text",
        "text",
        "text",
        "text",
        "text",
    ),
    "get_briefready_schema_capabilities": (),
}

EXPECTED_RLS_TABLES: Tuple[str, ...] = (
    "profiles",
    "projects",
    "client_review_links",
    "client_review_responses",
    "project_revisions",
    "feedback_analysis_batches",
    "feedback_analysis_batch_responses",
    "feedback_proposals",
    "project_revision_feedback_links",
)

# Strictly read-only SQL bundle compatible ONLY with the 001-006 schema (ZERO 007-013 objects).
# Inspects catalog baselines and Migration 007 initial backfill + coherence preconditions.
PRE_MIGRATION_READONLY_AUDIT_SQL = """
-- BriefReady Pre-Migration Read-Only Audit for Schema 001-006 (ZERO WRITES)
-- Safe to run BEFORE Migration 007 inside: BEGIN TRANSACTION READ ONLY; ... COMMIT;
-- References ONLY pg_catalog, auth.users, and 001-006 public objects.
select
  -- 1. Built-in sha256(bytea) required by Migration 007
  exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'pg_catalog'
      and p.proname = 'sha256'
  ) as sha256_builtin_available,
  -- 2. Baseline 001-006 RLS + FORCE RLS tables (must be 4)
  (
    select count(*)
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and c.relname in (
        'profiles',
        'projects',
        'client_review_links',
        'client_review_responses'
      )
      and c.relrowsecurity
      and c.relforcerowsecurity
  ) as baseline_rls_forced_table_count,
  -- 3. Baseline 001-006 functions present and unambiguous (expected 4 present, 0 overloads)
  (
    select count(distinct p.proname)
    from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::pg_catalog.regnamespace
      and p.proname in (
        'set_updated_at',
        'handle_new_user',
        'get_public_client_review',
        'submit_public_client_review'
      )
  ) as baseline_function_count,
  (
    select count(*)
    from (
      select p.proname
      from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname in (
          'set_updated_at',
          'handle_new_user',
          'get_public_client_review',
          'submit_public_client_review'
        )
      group by p.proname
      having count(*) <> 1
    ) bad_pre_overloads
  ) as bad_pre_migration_overload_count,
  -- 4. Projects violating primary field/owner/score/JSONB preconditions for Migration 007 backfill
  (
    select count(*)
    from public.projects p
    where p.id is null
       or pg_catalog.char_length(p.id) < 1
       or pg_catalog.char_length(p.id) > 128
       or p.owner_id is null
       or not exists (
         select 1
         from auth.users u
         where u.id = p.owner_id
       )
       or p.project_name is null
       or pg_catalog.char_length(p.project_name) < 1
       or pg_catalog.char_length(p.project_name) > 200
       or p.version is null
       or p.version < 1
       or p.schema_version is null
       or p.schema_version < 1
       or p.readiness_score is null
       or p.readiness_score < 0
       or p.readiness_score > 100
       or p.unresolved_decisions is null
       or p.unresolved_decisions < 0
       or p.total_decisions is null
       or p.total_decisions < 0
       or p.state is null
       or pg_catalog.jsonb_typeof(p.state) <> 'object'
       or p.created_at is null
  ) as invalid_project_backfill_fields,
  -- 5. Projects exceeding Migration 007 200-char limits on project_type or snippet
  (
    select count(*)
    from public.projects p
    where pg_catalog.char_length(coalesce(p.project_type, '')) > 200
       or pg_catalog.char_length(coalesce(p.snippet, '')) > 200
  ) as projects_exceeding_007_text_limits,
  -- 6. Projects whose metadata conflicts with Migration 007 assert_project_metadata_coherent()
  (
    select count(*)
    from public.projects p
    where (coalesce(p.unresolved_decisions, 0) > 0 and coalesce(p.readiness_score, 0) >= 85)
       or (
         pg_catalog.jsonb_typeof(p.state) = 'object'
         and pg_catalog.left(pg_catalog.btrim(coalesce(p.state->'analysis'->>'project_type', '')), 200) <> ''
         and pg_catalog.btrim(coalesce(p.project_type, '')) <> ''
         and pg_catalog.btrim(coalesce(p.project_type, '')) <>
             pg_catalog.left(pg_catalog.btrim(coalesce(p.state->'analysis'->>'project_type', '')), 200)
       )
       or (
         pg_catalog.jsonb_typeof(p.state) = 'object'
         and pg_catalog.jsonb_typeof(p.state->'decisionLedger') = 'array'
         and (
           coalesce(p.total_decisions, -1) <> pg_catalog.jsonb_array_length(p.state->'decisionLedger')
           or coalesce(p.unresolved_decisions, -1) <> (
             select count(*)
             from pg_catalog.jsonb_array_elements(p.state->'decisionLedger') e
             where coalesce(e->>'status', 'Unresolved') not in ('Confirmed', 'Rejected')
           )
         )
       )
  ) as projects_failing_007_coherence_guard,
  -- 7. Informational: rows whose readiness_classification or total_decisions < unresolved_decisions 007 backfill will normalize
  (
    select count(*)
    from public.projects p
    where coalesce(p.total_decisions, 0) < coalesce(p.unresolved_decisions, 0)
       or p.readiness_classification is distinct from (
         case
           when coalesce(p.readiness_score, 0) >= 85 then 'Ready for Agreement'
           when coalesce(p.readiness_score, 0) >= 70 then 'Ready for Estimation'
           when coalesce(p.readiness_score, 0) >= 40 then 'Needs Clarification'
           else 'Not Ready'
         end
       )
  ) as projects_needing_007_backfill_normalization,
  -- 8. Pre-check canonical JSONB -> UTF-8 -> SHA-256 hash generation across live projects
  (
    select count(*)
    from public.projects p
    where p.schema_version is null
       or p.state is null
       or pg_catalog.jsonb_typeof(p.state) <> 'object'
       or pg_catalog.encode(
         pg_catalog.sha256(
           pg_catalog.convert_to(
             pg_catalog.jsonb_build_object(
               'hash_format_version', 1,
               'schema_version', p.schema_version,
               'state', p.state
             )::text,
             'UTF8'
           )
         ),
         'hex'
       ) !~ '^[0-9a-f]{64}$'
  ) as invalid_pre_migration_hash_candidates,
  -- 9. Review link / response owner and snapshot consistency before feedback/lineage migrations
  (
    select count(*)
    from public.client_review_links crl
    where not exists (
      select 1
      from public.projects p
      where p.id = crl.project_id
        and p.owner_id = crl.owner_id
    )
  ) as orphaned_client_review_links,
  (
    select count(*)
    from public.client_review_responses crr
    where not exists (
      select 1
      from public.client_review_links crl
      where crl.id = crr.review_link_id
        and crl.project_id = crr.project_id
        and crl.snapshot_hash = crr.snapshot_hash
    )
  ) as mismatched_client_review_responses;
""".strip()

# Strictly read-only SQL bundle checking post-migration (007-013) catalog invariants AND live row integrity.
# Requires migrations 007 through 013 to be applied; do NOT run against a 001-006 database.
HOSTED_READONLY_AUDIT_SQL = """
-- BriefReady Post-Migration (007-013) Read-Only Invariant Audit (ZERO WRITES)
-- Requires migrations 007-013 applied. Safe inside: BEGIN TRANSACTION READ ONLY; ... COMMIT;
select
  -- 1. Capability probe check (012)
  coalesce((public.get_briefready_schema_capabilities()->>'all_capabilities_ready')::boolean, false)
    as all_capabilities_ready,
  -- 2. Required 9 RLS + FORCE RLS tables
  (
    select count(*)
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and c.relname in (
        'profiles',
        'projects',
        'client_review_links',
        'client_review_responses',
        'project_revisions',
        'feedback_analysis_batches',
        'feedback_analysis_batch_responses',
        'feedback_proposals',
        'project_revision_feedback_links'
      )
      and c.relrowsecurity
      and c.relforcerowsecurity
  ) as rls_forced_table_count,
  -- 3. Obsolete overload count (must be 0 extra overloads across canonical RPCs)
  (
    select count(*)
    from (
      select p.proname, count(*) as overload_count
      from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::pg_catalog.regnamespace
        and p.proname in (
          'create_cloud_project_with_initial_revision',
          'create_manual_revision_checkpoint',
          'approve_project_revision',
          'discard_project_revision',
          'restore_project_revision',
          'create_project_revision_draft',
          'create_feedback_analysis_batch',
          'triage_feedback_proposal',
          'create_feedback_revision_draft',
          'get_public_client_review',
          'submit_public_client_review',
          'get_briefready_schema_capabilities'
        )
      group by p.proname
      having count(*) <> 1
    ) bad_overloads
  ) as bad_overload_count,
  -- 4. Projects missing approved current_revision_id or initial Revision 1
  (
    select count(*)
    from public.projects p
    where p.current_revision_id is null
       or not exists (
         select 1 from public.project_revisions r
         where r.id = p.current_revision_id
           and r.project_id = p.id
           and r.owner_id = p.owner_id
           and r.status = 'approved'
       )
       or (
         select count(*) from public.project_revisions r1
         where r1.project_id = p.id
           and r1.revision_number = 1
           and r1.revision_kind = 'initial'
           and r1.status = 'approved'
       ) <> 1
  ) as invalid_project_revision_pointers,
  -- 5. Open-draft uniqueness violations (>1 draft per project)
  (
    select count(*)
    from (
      select r.project_id
      from public.project_revisions r
      where r.status = 'draft'
      group by r.project_id
      having count(*) > 1
    ) multi_drafts
  ) as duplicate_open_draft_projects,
  -- 6. Broken feedback proposal provenance or unverified accepted/edited proposals
  (
    select count(*)
    from public.feedback_proposals fp
    where (fp.owner_status in ('accepted', 'edited') and (not fp.quote_verified or pg_catalog.btrim(fp.verbatim_quote) = ''))
       or not exists (
         select 1
         from public.client_review_responses crr
         join public.client_review_links crl
           on crl.id = crr.review_link_id
          and crl.project_id = crr.project_id
          and crl.snapshot_hash = crr.snapshot_hash
         where crr.id = fp.source_response_id
           and crr.project_id = fp.project_id
           and crr.review_link_id = fp.source_review_link_id
           and crr.snapshot_hash = fp.source_snapshot_hash
           and crl.owner_id = fp.owner_id
       )
  ) as broken_feedback_proposal_provenance,
  -- 7. Invalid project state_hash, revision snapshot_hash, or draft base_state_hash
  (
    select count(*)
    from public.projects p
    where p.state_hash is distinct from public.compute_project_state_hash(p.schema_version, p.state)
  ) as invalid_project_state_hashes,
  (
    select count(*)
    from public.project_revisions r
    where r.snapshot_hash is distinct from public.compute_project_state_hash(r.snapshot_schema_version, r.snapshot_state)
       or (
         r.base_snapshot_state is not null
         and r.base_state_hash is distinct from public.compute_project_state_hash(r.base_snapshot_schema_version, r.base_snapshot_state)
       )
  ) as invalid_revision_hashes;
""".strip()

POST_MIGRATION_READONLY_AUDIT_SQL = HOSTED_READONLY_AUDIT_SQL


def get_readonly_audit_sql(stage: str = "pre-migration") -> str:
    """Return the strictly read-only audit SQL for 'pre-migration' (001-006) or 'post-migration' (007-013)."""
    if stage == "pre-migration":
        return PRE_MIGRATION_READONLY_AUDIT_SQL
    if stage == "post-migration":
        return HOSTED_READONLY_AUDIT_SQL
    raise ValueError(f"Unsupported audit SQL stage: {stage}")


@dataclass
class PreflightResult:
    mode: str
    passed: bool
    simulation_only: bool
    checks: Dict[str, bool] = field(default_factory=dict)
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    details: Dict[str, object] = field(default_factory=dict)


def _strip_sql_comments(sql_text: str) -> str:
    without_block = re.sub(r"/\*.*?\*/", "", sql_text, flags=re.DOTALL)
    return re.sub(r"--[^\r\n]*", "", without_block)


def _extract_last_function_params(sql_text: str, fn_name: str) -> List[str]:
    pattern = re.compile(
        rf"create\s+or\s+replace\s+function\s+public\.{re.escape(fn_name)}\s*\((.*?)\)\s*returns\b",
        re.IGNORECASE | re.DOTALL,
    )
    matches = list(pattern.finditer(sql_text))
    if not matches:
        return []
    raw_params = matches[-1].group(1).strip()
    if not raw_params:
        return []
    types_out: List[str] = []
    for chunk in raw_params.split(","):
        cleaned = " ".join(chunk.strip().split())
        if not cleaned:
            continue
        # Remove optional "default ..." clause
        cleaned = re.split(r"\s+default\s+", cleaned, maxsplit=1, flags=re.IGNORECASE)[0].strip()
        tokens = cleaned.split()
        if len(tokens) >= 2:
            types_out.append(" ".join(tokens[1:]).lower())
        elif tokens:
            types_out.append(tokens[0].lower())
    return types_out


def run_offline_repo_preflight(
    migrations_dir: Path,
    *,
    expected_migrations: Sequence[str] = EXPECTED_MIGRATIONS,
) -> PreflightResult:
    """Validate migration sequence, exact final RPC signatures, overload drops, RLS/grants offline."""
    errors: List[str] = []
    warnings: List[str] = []
    checks: Dict[str, bool] = {}

    if not migrations_dir.is_dir():
        return PreflightResult(
            mode="offline-repo",
            passed=False,
            simulation_only=True,
            checks={"migrations_dir_exists": False},
            errors=[f"Migrations directory does not exist: {migrations_dir}"],
        )

    actual_files = sorted(p.name for p in migrations_dir.glob("*.sql"))
    seq_ok = list(expected_migrations) == actual_files
    checks["migration_sequence_001_to_013"] = seq_ok
    if not seq_ok:
        missing = sorted(set(expected_migrations) - set(actual_files))
        extra = sorted(set(actual_files) - set(expected_migrations))
        errors.append(
            f"Migration sequence mismatch. missing={missing or 'none'} extra={extra or 'none'}"
        )

    combined_sql_parts: List[str] = []
    per_file_sql: Dict[str, str] = {}
    for fname in expected_migrations:
        fpath = migrations_dir / fname
        if fpath.is_file():
            raw = _strip_sql_comments(fpath.read_text(encoding="utf-8"))
            per_file_sql[fname] = raw
            combined_sql_parts.append(raw)
    combined_sql = "\n".join(combined_sql_parts)

    # Verify final RPC signatures (using last CREATE OR REPLACE occurrence in sequence)
    sig_ok = True
    found_signatures: Dict[str, Tuple[str, ...]] = {}
    for fn_name, expected_types in EXPECTED_FINAL_RPC_SIGNATURES.items():
        # Check across migrations in chronological order -> last definition wins (unless 0 arg returns [])
        last_found: Tuple[str, ...] | None = None
        for fname in expected_migrations:
            raw = per_file_sql.get(fname, "")
            if re.search(rf"create\s+or\s+replace\s+function\s+public\.{re.escape(fn_name)}\s*\(", raw, re.IGNORECASE):
                last_found = tuple(_extract_last_function_params(raw, fn_name))
        if last_found is None:
            sig_ok = False
            errors.append(f"RPC definition not found in migrations: public.{fn_name}")
        else:
            found_signatures[fn_name] = last_found
            if last_found != expected_types:
                sig_ok = False
                errors.append(
                    f"RPC signature mismatch for public.{fn_name}: expected={expected_types} actual={last_found}"
                )
    checks["exact_rpc_signatures_and_arg_counts"] = sig_ok

    # Verify obsolete overload drops exist in 007 and 011
    sql_007 = per_file_sql.get("007_immutable_project_revisions.sql", "").lower()
    sql_011 = per_file_sql.get("011_phase4_draft_baseline_and_review_metadata.sql", "").lower()
    overloads_dropped = (
        "drop function if exists public.create_project_revision_draft(" in sql_007
        and "drop function if exists public.approve_project_revision(" in sql_007
        and "drop function if exists public.restore_project_revision(" in sql_007
        and "drop function if exists public.create_project_revision_draft(" in sql_011
        and "drop function if exists public.create_feedback_revision_draft(" in sql_011
    )
    checks["obsolete_overloads_explicitly_dropped"] = overloads_dropped
    if not overloads_dropped:
        errors.append("Expected DROP FUNCTION IF EXISTS statements for superseded overloads are missing in 007/011.")

    # Verify RLS & FORCE RLS statements present for all 9 application tables
    lowered_all = re.sub(r"\s+", " ", combined_sql.lower())
    rls_ok = True
    for table in EXPECTED_RLS_TABLES:
        if (
            f"alter table public.{table} enable row level security" not in lowered_all
            or f"alter table public.{table} force row level security" not in lowered_all
        ):
            rls_ok = False
            errors.append(f"Missing ENABLE/FORCE ROW LEVEL SECURITY for public.{table}")
    checks["rls_and_force_rls_declared"] = rls_ok

    # Verify strict grants/revokes: 008 revokes projects INSERT; 012 restricts probe to service_role;
    # trigger functions revoke from public, anon, authenticated, service_role
    sql_008 = re.sub(r"\s+", " ", per_file_sql.get("008_enforce_project_revision_invariants.sql", "").lower())
    sql_012 = re.sub(r"\s+", " ", per_file_sql.get("012_schema_capability_probe.sql", "").lower())
    sql_013 = re.sub(r"\s+", " ", per_file_sql.get("013_preserve_edited_proposal_on_accept.sql", "").lower())
    grants_ok = (
        "revoke insert on table public.projects from public, anon, authenticated, service_role" in sql_008
        and "grant execute on function public.get_briefready_schema_capabilities() to service_role" in sql_012
        and "grant execute on function public.triage_feedback_proposal( text, text, text, text, text, text, text ) to authenticated" in sql_013
        and "revoke all on function public.guard_project_revision_immutability() from public, anon, authenticated, service_role" in lowered_all
        and "revoke all on function public.guard_feedback_proposal_mutation() from public, anon, authenticated, service_role" in lowered_all
        and "notify pgrst, 'reload schema'" in sql_012
        and "notify pgrst, 'reload schema'" in sql_013
    )
    checks["grants_revokes_and_postgrest_reload_declared"] = grants_ok
    if not grants_ok:
        errors.append("Expected least-privilege REVOKE/GRANT or PostgREST reload statements missing in 007-012.")

    warnings.append(
        "OFFLINE SIMULATION ONLY: Live hosted Supabase PostgreSQL catalogs, PGRST schema cache, and existing production data rows were NOT queried."
    )

    return PreflightResult(
        mode="offline-repo",
        passed=(len(errors) == 0),
        simulation_only=True,
        checks=checks,
        errors=errors,
        warnings=warnings,
        details={"rpc_signatures": {k: list(v) for k, v in found_signatures.items()}},
    )


def run_supabase_rpc_preflight(settings: Settings) -> PreflightResult:
    """Invoke the read-only capability RPC on configured Supabase without mutating any data."""
    if not settings.supabase_cloud_configured or not settings.supabase_secret_key.strip():
        return PreflightResult(
            mode="supabase-rpc",
            passed=False,
            simulation_only=False,
            checks={"supabase_configured": False},
            errors=[
                "SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY (or ANON), and SUPABASE_SECRET_KEY are required for read-only hosted capability probing."
            ],
        )

    store = SupabaseProjectStore(
        supabase_url=settings.effective_supabase_url,
        apikey=settings.effective_supabase_apikey,
        secret_key=settings.supabase_secret_key,
        timeout_seconds=settings.supabase_timeout_seconds,
        capability_cache_ttl_seconds=0.0,
    )
    caps = store.get_schema_capabilities(force_refresh=True)
    stages = dict(caps.get("stages") or {})
    passed = bool(caps.get("probe_available")) and bool(caps.get("all_capabilities_ready"))
    errors: List[str] = []
    if not passed:
        code = str(caps.get("diagnostic_code") or "")
        hint = (
            " (supabase-rpc requires Migration 012 get_briefready_schema_capabilities(); use --print-pre-migration-audit-sql before applying 007-012)"
            if not caps.get("probe_available")
            else ""
        )
        errors.append(
            f"Hosted capability check incomplete: diagnostic_code={code}{hint}"
        )
    return PreflightResult(
        mode="supabase-rpc",
        passed=passed,
        simulation_only=False,
        checks={str(k): bool(v) for k, v in stages.items()},
        errors=errors,
        warnings=[
            "Read-only RPC check requires Migration 012 (get_briefready_schema_capabilities()); run --print-pre-migration-audit-sql on 001-006 before Migration 007, and --print-post-migration-audit-sql after Migrations 007-013 inside a READ ONLY session."
        ],
        details={
            "probe_available": caps.get("probe_available"),
            "diagnostic_code": caps.get("diagnostic_code"),
        },
    )


def build_preflight_summary(
    *,
    migrations_dir: Path,
    mode: str = "offline-repo",
    settings: Settings | None = None,
) -> Tuple[int, Dict[str, object]]:
    """Run requested read-only preflight mode and return (exit_code, json_report)."""
    if mode == "offline-repo":
        res = run_offline_repo_preflight(migrations_dir)
    elif mode == "supabase-rpc":
        res = run_supabase_rpc_preflight(settings or Settings())
    else:
        return (
            2,
            {
                "mode": mode,
                "passed": False,
                "errors": [f"Unsupported preflight mode: {mode}"],
            },
        )

    payload: Dict[str, object] = {
        "mode": res.mode,
        "simulation_only": res.simulation_only,
        "passed": res.passed,
        "checks": res.checks,
        "errors": res.errors,
        "warnings": res.warnings,
        "details": res.details,
    }
    return (0 if res.passed else 1), payload
