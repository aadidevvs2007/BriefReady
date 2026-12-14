"""Tests for staged rollout safety: maintenance mode, DB capability /ready checks, fail-closed feature gates, and preflight."""

from __future__ import annotations

from pathlib import Path
import shutil
from typing import Any, Dict

from fastapi.testclient import TestClient
import httpx
import pytest

import app.api.routes as api_routes
from app.api.routes import (
    get_cloud_store,
    get_feedback_decomposer_override,
    get_feedback_revision_planner_override,
)
from app.core.config import Settings, get_settings
from app.main import create_app
from app.schemas.projects import PersistedProjectStatePayload, ProjectCreateOrUpdateRequest
from app.services.auth import AuthenticatedUser, SupabaseJWTVerifier
from app.services.deployment_preflight import (
    EXPECTED_MIGRATIONS,
    HOSTED_READONLY_AUDIT_SQL,
    POST_MIGRATION_READONLY_AUDIT_SQL,
    PRE_MIGRATION_READONLY_AUDIT_SQL,
    get_readonly_audit_sql,
    run_offline_repo_preflight,
    run_supabase_rpc_preflight,
)
from app.services.project_store import (
    FeatureMigrationPendingError,
    InMemoryProjectStore,
    SupabaseProjectStore,
)
from app.services.quota_store import InMemoryQuotaStore
from tests.test_auth_and_cloud_projects import (
    _cloud_settings,
    _make_es256_keypair,
    _sample_state_payload,
    _sign_es256_token,
)

USER_A = "11111111-1111-4111-8111-111111111111"


def _prod_ready_settings(**overrides: Any) -> Settings:
    base = dict(
        app_env="production",
        gemini_api_key="test-gemini-key",
        gemini_model="gemini-3.5-flash-lite",
        upstash_redis_rest_url="https://example.upstash.io",
        upstash_redis_rest_token="upstash-token",
        rate_limit_hmac_secret="prod-hmac-secret-0123456789abcdef012345",
        admin_usage_token="prod-admin-token-0123456789abcdef01234",
        turnstile_enabled=True,
        turnstile_secret_key="cf-secret-key",
        turnstile_allowed_hostnames="brief-ready-indol.vercel.app",
        turnstile_expected_action="briefready_analyze",
        turnstile_review_action="briefready_review",
        frontend_origin="https://brief-ready-indol.vercel.app",
        allowed_hosts="briefready-j8gb.onrender.com,testserver",
        supabase_url="https://example-project.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="sb_secret_test_only_123456789",
    )
    base.update(overrides)
    return Settings(**base)


def _setup_hardening_app(
    monkeypatch: pytest.MonkeyPatch,
    *,
    settings: Settings,
    store: Any,
    quota_store: InMemoryQuotaStore | None = None,
):
    priv_key, jwks_doc = _make_es256_keypair()
    monkeypatch.setattr(
        SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks_doc
    )
    qstore = quota_store or InMemoryQuotaStore()
    monkeypatch.setattr(api_routes, "get_quota_store", lambda _s: qstore)
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_cloud_store] = lambda: store
    alice = AuthenticatedUser(
        user_id=USER_A,
        email="alice@example.com",
        role="authenticated",
        access_token=_sign_es256_token(priv_key, sub=USER_A, email="alice@example.com"),
    )
    return app, TestClient(app), alice, qstore


def test_maintenance_mode_blocks_api_traffic_preserves_health_and_security_headers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = InMemoryProjectStore()
    maint_settings = _prod_ready_settings(briefready_maintenance_mode=True)
    app, client, alice, _q = _setup_hardening_app(
        monkeypatch, settings=maint_settings, store=store
    )

    gemini_calls = 0

    class _ExplodingDecomposer:
        def decompose(self, **_kwargs):
            nonlocal gemini_calls
            gemini_calls += 1
            raise AssertionError("Gemini must never run during maintenance mode")

    app.dependency_overrides[get_feedback_decomposer_override] = lambda: _ExplodingDecomposer()

    # /health stays 200 for Render liveness; /ready stays accessible with 503 + maintenance_mode=true
    health_res = client.get("/health", headers={"X-Forwarded-Proto": "https"})
    assert health_res.status_code == 200
    assert health_res.json()["maintenance_mode"] is True
    assert health_res.headers["X-Content-Type-Options"] == "nosniff"
    assert health_res.headers["X-Frame-Options"] == "DENY"
    assert "Strict-Transport-Security" in health_res.headers

    ready_res = client.get("/ready")
    assert ready_res.status_code == 503
    ready_body = ready_res.json()
    assert ready_body["ready"] is False
    assert ready_body["maintenance_mode"] is True
    assert ready_body["checks"]["database_schema_ready"] is True

    # All normal application endpoints fail closed with 503 MAINTENANCE_MODE before handlers/Gemini/DB writes
    blocked_requests = [
        ("GET", "/api/samples", None),
        ("POST", "/api/analyze", {"original_request": "Build an app", "privacy_acknowledged": True}),
        ("POST", "/api/analyze/demo", {"preset_id": "ecommerce"}),
        ("GET", "/api/projects", None),
        ("POST", "/api/projects", {"project_name": "P", "state": _sample_state_payload(project_id="p-maint"), "expected_version": None}),
        ("POST", "/api/projects/p-maint/feedback/analyze", {"response_ids": ["resp_0001"], "privacy_acknowledged": True}),
        ("POST", "/api/public/reviews/inspect", {"token": "a" * 32}),
        ("GET", "/api/admin/usage", None),
    ]
    for method, path, body in blocked_requests:
        res = client.request(
            method,
            path,
            headers={
                "Authorization": f"Bearer {alice.access_token}",
                "Origin": "https://brief-ready-indol.vercel.app",
                "X-Admin-Token": maint_settings.admin_usage_token,
            },
            json=body,
        )
        assert res.status_code == 503, f"Expected 503 for {method} {path}"
        detail = res.json()["detail"]
        assert detail["code"] == "MAINTENANCE_MODE"
        assert "supabase" not in detail["message"].lower()
        assert "postgres" not in detail["message"].lower()
        assert res.headers.get("Retry-After") == "120"
        assert res.headers.get("X-Content-Type-Options") == "nosniff"
        assert res.headers.get("Access-Control-Allow-Origin") == "https://brief-ready-indol.vercel.app"

    assert gemini_calls == 0
    assert store._projects == {}

    # Normal application behavior & project creation/autosave resume cleanly once disabled
    normal_settings = _prod_ready_settings(briefready_maintenance_mode=False)
    _napp, nclient, nalice, _nq = _setup_hardening_app(
        monkeypatch, settings=normal_settings, store=store
    )
    assert nclient.get("/ready").status_code == 200
    assert nclient.get("/api/samples").status_code == 200
    create_res = nclient.post(
        "/api/projects",
        headers={
            "Authorization": f"Bearer {nalice.access_token}",
            "CF-Connecting-IP": "198.51.100.10",
        },
        json={
            "project_name": "Normal Ops",
            "state": _sample_state_payload(project_id="p-normal-ops"),
            "expected_version": None,
        },
    )
    assert create_res.status_code == 201
    update_res = nclient.put(
        "/api/projects/p-normal-ops",
        headers={
            "Authorization": f"Bearer {nalice.access_token}",
            "CF-Connecting-IP": "198.51.100.10",
        },
        json={
            "project_name": "Normal Ops Updated",
            "state": _sample_state_payload(project_id="p-normal-ops"),
            "expected_version": 1,
        },
    )
    assert update_res.status_code == 200
    assert update_res.json()["version"] == 2


def test_ready_endpoint_verifies_real_database_capabilities_and_detects_missing_migrations_and_overloads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    prod_settings = _prod_ready_settings()

    # 1. Missing Migration 012 (PostgREST 404 PGRST202) -> /ready returns 503 with safe code
    def _missing_012_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/rpc/get_briefready_schema_capabilities"):
            return httpx.Response(
                404,
                json={
                    "code": "PGRST202",
                    "message": "Could not find the function public.get_briefready_schema_capabilities without parameters in the schema cache",
                },
            )
        return httpx.Response(500, json={})

    sb_missing_012 = SupabaseProjectStore(
        supabase_url="https://example-project.supabase.co",
        apikey="sb_publishable_test",
        secret_key="sb_secret_test_only_123456789",
        transport=httpx.MockTransport(_missing_012_handler),
    )
    _app, client_missing_012, _alice, _q = _setup_hardening_app(
        monkeypatch, settings=prod_settings, store=sb_missing_012
    )
    res_012 = client_missing_012.get("/ready")
    assert res_012.status_code == 503
    body_012 = res_012.json()
    assert body_012["ready"] is False
    assert body_012["checks"]["migration_012_ready"] is False
    assert body_012["checks"]["database_schema_ready"] is False
    assert any("MIGRATION_012_PENDING" in issue for issue in body_012["issues"])
    assert "sb_secret_test_only_123456789" not in res_012.text

    # 2. Outdated RPC overload detected by capability probe -> fails closed
    def _overload_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "capability_version": 1,
                "migration_007_revisions": True,
                "migration_008_project_invariants": True,
                "migration_009_feedback_tables": True,
                "migration_010_feedback_lineage": True,
                "migration_011_draft_baselines": False,
                "rpcs_single_canonical_overload": False,
                "grants_and_rls_enforced": True,
                "revisions_ready": False,
                "revision_compare_ready": False,
                "feedback_analysis_ready": True,
                "feedback_draft_ready": False,
                "all_capabilities_ready": False,
            },
        )

    sb_overload = SupabaseProjectStore(
        supabase_url="https://example-project.supabase.co",
        apikey="sb_publishable_test",
        secret_key="sb_secret_test_only_123456789",
        transport=httpx.MockTransport(_overload_handler),
    )
    _app2, client_overload, _alice2, _q2 = _setup_hardening_app(
        monkeypatch, settings=prod_settings, store=sb_overload
    )
    res_ov = client_overload.get("/ready")
    assert res_ov.status_code == 503
    assert res_ov.json()["ready"] is False
    assert any("RPC_OVERLOAD_CONFLICT" in issue for issue in res_ov.json()["issues"])

    # 3. Complete 007-012 capabilities -> 200 ready=true
    def _all_ready_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("apikey") == "sb_secret_test_only_123456789"
        assert "authorization" not in {k.lower() for k in request.headers.keys()}
        return httpx.Response(
            200,
            json={
                "capability_version": 1,
                "migration_007_revisions": True,
                "migration_008_project_invariants": True,
                "migration_009_feedback_tables": True,
                "migration_010_feedback_lineage": True,
                "migration_011_draft_baselines": True,
                "rpcs_single_canonical_overload": True,
                "grants_and_rls_enforced": True,
                "revisions_ready": True,
                "revision_compare_ready": True,
                "feedback_analysis_ready": True,
                "feedback_draft_ready": True,
                "all_capabilities_ready": True,
            },
        )

    sb_ready = SupabaseProjectStore(
        supabase_url="https://example-project.supabase.co",
        apikey="sb_publishable_test",
        secret_key="sb_secret_test_only_123456789",
        transport=httpx.MockTransport(_all_ready_handler),
    )
    _app3, client_ok, _alice3, _q3 = _setup_hardening_app(
        monkeypatch, settings=prod_settings, store=sb_ready
    )
    res_ok = client_ok.get("/ready")
    assert res_ok.status_code == 200
    assert res_ok.json()["ready"] is True
    assert res_ok.json()["checks"]["database_schema_ready"] is True
    assert res_ok.json()["checks"]["migration_012_ready"] is True


def test_feature_gates_reject_missing_schemas_before_turnstile_quota_or_gemini(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Phase 1 present (007+008) but Phase 2-4 missing (009-011 absent)
    partial_caps: Dict[str, Any] = {
        "probe_available": True,
        "migration_007_revisions": True,
        "migration_008_project_invariants": True,
        "migration_009_feedback_tables": False,
        "migration_010_feedback_lineage": False,
        "migration_011_draft_baselines": False,
        "rpcs_single_canonical_overload": True,
        "grants_and_rls_enforced": True,
        "revisions_ready": False,
        "revision_compare_ready": False,
        "feedback_analysis_ready": False,
        "feedback_draft_ready": False,
        "all_capabilities_ready": False,
    }
    store = InMemoryProjectStore(simulated_capabilities=partial_caps)
    # Turnstile is intentionally enabled with NO token supplied: feature gate MUST fail BEFORE Turnstile/Gemini!
    settings = _cloud_settings(turnstile_enabled=True, turnstile_secret_key="cf-sec")
    qstore = InMemoryQuotaStore()
    app, client, alice, _ = _setup_hardening_app(
        monkeypatch, settings=settings, store=store, quota_store=qstore
    )

    ai_calls = 0

    class _NeverCalledAI:
        def decompose(self, **_kwargs):
            nonlocal ai_calls
            ai_calls += 1
            raise AssertionError("GeminiFeedbackDecomposer must not run when 009 is missing")

        def plan(self, **_kwargs):
            nonlocal ai_calls
            ai_calls += 1
            raise AssertionError("GeminiFeedbackRevisionPlanner must not run when 011 is missing")

    ai_stub = _NeverCalledAI()
    app.dependency_overrides[get_feedback_decomposer_override] = lambda: ai_stub
    app.dependency_overrides[get_feedback_revision_planner_override] = lambda: ai_stub

    turnstile_calls = 0
    monkeypatch.setattr(
        api_routes,
        "verify_turnstile_token",
        lambda **_kw: (_ for _ in ()).throw(AssertionError("Turnstile must not be consumed before capability gate")),
    )

    auth_hdr = {"Authorization": f"Bearer {alice.access_token}"}
    gated_calls = [
        ("POST", "/api/projects/p1/feedback/analyze", {"response_ids": ["resp_0001"], "privacy_acknowledged": True}),
        ("GET", "/api/projects/p1/feedback/batches", None),
        ("GET", "/api/projects/p1/feedback/batches/fbat_1", None),
        ("GET", "/api/projects/p1/feedback/proposals", None),
        ("PATCH", "/api/projects/p1/feedback/proposals/fprop_1", {"status": "accepted"}),
        ("POST", "/api/projects/p1/feedback/batches/fbat_1/generate-draft", {"expected_project_version": 1, "privacy_acknowledged": True}),
        ("GET", "/api/projects/p1/revisions/rev_1/compare", None),
        ("GET", "/api/projects/p1/revisions", None),
        ("GET", "/api/projects/p1/revisions/rev_1", None),
        ("POST", "/api/projects/p1/revisions/checkpoint", {"expected_version": 1, "label": "M1"}),
        ("POST", "/api/projects/p1/revisions/rev_2/approve", {"expected_project_version": 1}),
        ("POST", "/api/projects/p1/revisions/rev_2/discard", None),
        ("POST", "/api/projects/p1/revisions/rev_1/restore", {"expected_project_version": 1}),
    ]
    for method, path, body in gated_calls:
        res = client.request(method, path, headers=auth_hdr, json=body)
        assert res.status_code == 503, f"Expected 503 FEATURE_MIGRATION_PENDING for {method} {path}, got {res.status_code}"
        assert res.json()["detail"]["code"] == "FEATURE_MIGRATION_PENDING"

    assert ai_calls == 0
    assert turnstile_calls == 0
    assert qstore._counters == {}


def test_capability_cache_ttl_and_runtime_schema_mismatch_invalidation() -> None:
    probe_count = 0
    allow_rpc = True

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal probe_count
        if request.url.path.endswith("/rpc/get_briefready_schema_capabilities"):
            probe_count += 1
            return httpx.Response(
                200,
                json={
                    "capability_version": 1,
                    "migration_007_revisions": True,
                    "migration_008_project_invariants": True,
                    "migration_009_feedback_tables": allow_rpc,
                    "migration_010_feedback_lineage": allow_rpc,
                    "migration_011_draft_baselines": allow_rpc,
                    "rpcs_single_canonical_overload": allow_rpc,
                    "grants_and_rls_enforced": True,
                    "revisions_ready": True,
                    "revision_compare_ready": allow_rpc,
                    "feedback_analysis_ready": allow_rpc,
                    "feedback_draft_ready": allow_rpc,
                    "all_capabilities_ready": allow_rpc,
                },
            )
        if request.url.path.endswith("/rpc/create_feedback_revision_draft"):
            return httpx.Response(
                404,
                json={
                    "code": "PGRST202",
                    "message": "Could not find the function public.create_feedback_revision_draft in the schema cache",
                },
            )
        return httpx.Response(404, json={})

    store = SupabaseProjectStore(
        supabase_url="https://example-project.supabase.co",
        apikey="sb_publishable_test",
        secret_key="sb_secret_test_only_123456789",
        capability_cache_ttl_seconds=60.0,
        transport=httpx.MockTransport(_handler),
    )

    assert store.get_schema_capabilities()["feedback_draft_ready"] is True
    assert store.get_schema_capabilities()["feedback_draft_ready"] is True
    assert probe_count == 1  # Served from TTL cache

    # Runtime schema/cache mismatch immediately invalidates TTL cache & raises FeatureMigrationPendingError
    allow_rpc = False
    alice = AuthenticatedUser(user_id=USER_A, email="a@example.com", role="authenticated", access_token="jwt")
    with pytest.raises(FeatureMigrationPendingError):
        store.create_feedback_revision_draft(
            alice,
            "proj-1",
            batch_id="fbat_1",
            proposal_ids=["fprop_1"],
            base_project_version=1,
            base_state_hash="a" * 64,
            snapshot_schema_version=1,
            snapshot_state=PersistedProjectStatePayload.model_validate(
                _sample_state_payload(project_id="proj-1")
            ),
        )

    # Next check cannot use stale cached True; re-probes immediately
    caps_after = store.get_schema_capabilities()
    assert caps_after["feedback_draft_ready"] is False
    assert probe_count == 2


def test_offline_deployment_preflight_passes_repo_and_flags_missing_or_overload_defects(
    tmp_path: Path,
) -> None:
    real_migrations = Path(__file__).resolve().parents[2] / "supabase" / "migrations"
    res_ok = run_offline_repo_preflight(real_migrations)
    assert res_ok.passed is True
    assert res_ok.simulation_only is True
    assert res_ok.checks["migration_sequence_001_to_013"] is True
    assert res_ok.checks["exact_rpc_signatures_and_arg_counts"] is True
    assert res_ok.checks["obsolete_overloads_explicitly_dropped"] is True
    assert res_ok.checks["rls_and_force_rls_declared"] is True

    # Removing overload DROP FUNCTION from 011 must fail preflight
    copied = tmp_path / "migrations"
    shutil.copytree(real_migrations, copied)
    mig_011 = copied / "011_phase4_draft_baseline_and_review_metadata.sql"
    mig_011.write_text(
        mig_011.read_text(encoding="utf-8").replace(
            "drop function if exists public.create_feedback_revision_draft(",
            "-- removed drop(",
        ),
        encoding="utf-8",
    )
    res_bad = run_offline_repo_preflight(copied)
    assert res_bad.passed is False
    assert res_bad.checks["obsolete_overloads_explicitly_dropped"] is False


def test_pre_migration_audit_sql_uses_only_001_to_006_objects_and_covers_007_invariants() -> None:
    sql = PRE_MIGRATION_READONLY_AUDIT_SQL
    lowered = sql.lower()

    # Must be strictly read-only SELECT with zero DML/DDL statements
    assert "select" in lowered
    for write_kw in ("insert ", "update ", "delete ", "drop ", "alter ", "create ", "grant ", "revoke ", "truncate "):
        assert write_kw not in lowered

    # Must NEVER reference any 007-013 table, column, or RPC name
    forbidden_007_to_013_symbols = (
        "project_revisions",
        "current_revision_id",
        "state_hash",
        "compute_project_state_hash",
        "feedback_analysis_batches",
        "feedback_analysis_batch_responses",
        "feedback_proposals",
        "project_revision_feedback_links",
        "get_briefready_schema_capabilities",
        "create_cloud_project_with_initial_revision",
        "create_manual_revision_checkpoint",
        "approve_project_revision",
        "discard_project_revision",
        "restore_project_revision",
        "create_project_revision_draft",
        "create_feedback_analysis_batch",
        "triage_feedback_proposal",
        "create_feedback_revision_draft",
        "base_snapshot_state",
        "base_snapshot_schema_version",
        "base_project_metadata",
        "base_state_hash",
        "review_metadata",
        "owner_edited_title",
        "owner_edited_description",
    )
    for symbol in forbidden_007_to_013_symbols:
        assert symbol not in lowered, f"Pre-migration SQL unexpectedly references 007-013 symbol: {symbol}"

    # Must reference existing 001-006 schema objects and Migration 007 backfill/coherence checks
    for expected_pre_obj in (
        "pg_catalog.sha256",
        "public.projects",
        "auth.users",
        "public.client_review_links",
        "public.client_review_responses",
        "'profiles'",
        "'projects'",
        "'client_review_links'",
        "'client_review_responses'",
        "'set_updated_at'",
        "'handle_new_user'",
        "'get_public_client_review'",
        "'submit_public_client_review'",
        "sha256_builtin_available",
        "baseline_rls_forced_table_count",
        "baseline_function_count",
        "bad_pre_migration_overload_count",
        "invalid_project_backfill_fields",
        "projects_exceeding_007_text_limits",
        "projects_failing_007_coherence_guard",
        "projects_needing_007_backfill_normalization",
        "invalid_pre_migration_hash_candidates",
        "orphaned_client_review_links",
        "mismatched_client_review_responses",
    ):
        assert expected_pre_obj in sql

    assert get_readonly_audit_sql("pre-migration") == PRE_MIGRATION_READONLY_AUDIT_SQL
    assert get_readonly_audit_sql("post-migration") == HOSTED_READONLY_AUDIT_SQL
    assert POST_MIGRATION_READONLY_AUDIT_SQL == HOSTED_READONLY_AUDIT_SQL
    assert "007-013" in POST_MIGRATION_READONLY_AUDIT_SQL
    with pytest.raises(ValueError):
        get_readonly_audit_sql("unknown")


def test_preflight_cli_and_rpc_error_distinguish_pre_and_post_migration_stages(
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import scripts.deployment_preflight as preflight_cli

    assert preflight_cli.main(["--print-pre-migration-audit-sql"]) == 0
    pre_out = capsys.readouterr().out.strip()
    assert pre_out == PRE_MIGRATION_READONLY_AUDIT_SQL
    assert "project_revisions" not in pre_out

    assert preflight_cli.main(["--print-post-migration-audit-sql"]) == 0
    post_out = capsys.readouterr().out.strip()
    assert post_out == POST_MIGRATION_READONLY_AUDIT_SQL
    assert "get_briefready_schema_capabilities" in post_out

    assert preflight_cli.main(["--print-audit-sql"]) == 0
    alias_out = capsys.readouterr().out.strip()
    assert alias_out == POST_MIGRATION_READONLY_AUDIT_SQL

    monkeypatch.setattr(
        SupabaseProjectStore,
        "get_schema_capabilities",
        lambda self, force_refresh=False: {
            "probe_available": False,
            "all_capabilities_ready": False,
            "diagnostic_code": "MIGRATION_012_CAPABILITY_PROBE_MISSING",
            "stages": {},
        },
    )
    res = run_supabase_rpc_preflight(_prod_ready_settings())
    assert res.passed is False
    assert any("Migration 012" in err and "--print-pre-migration-audit-sql" in err for err in res.errors)

    docs_text = (Path(__file__).resolve().parents[2] / "docs" / "deployment.md").read_text(encoding="utf-8")
    assert "--print-pre-migration-audit-sql" in docs_text
    assert "--print-post-migration-audit-sql" in docs_text
