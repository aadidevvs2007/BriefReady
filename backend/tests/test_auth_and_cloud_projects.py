"""Backend authentication, JWT verification, cloud storage ownership, concurrency, and migration tests."""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from typing import Any
from unittest.mock import patch

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
import jwt
from jwt.algorithms import ECAlgorithm
import pytest

from app.api.routes import get_cloud_store
from app.core.config import Settings, get_settings
from app.main import create_app
from app.schemas.analysis import AnalysisResponse
from app.services.auth import SupabaseJWTVerifier
from app.services.example_project import build_example_project_state
from app.services.project_store import InMemoryProjectStore


def _make_es256_keypair() -> tuple[ec.EllipticCurvePrivateKey, dict[str, Any]]:
    private_key = ec.generate_private_key(ec.SECP256R1())
    jwk_json = json.loads(ECAlgorithm.to_jwk(private_key.public_key()))
    jwk_json["kid"] = "test-kid-es256"
    jwk_json["use"] = "sig"
    jwk_json["alg"] = "ES256"
    return private_key, {"keys": [jwk_json]}


def _sign_es256_token(
    private_key: ec.EllipticCurvePrivateKey,
    *,
    sub: str = "11111111-1111-4111-8111-111111111111",
    email: str = "alice@example.com",
    iss: str = "https://example-project.supabase.co/auth/v1",
    aud: str = "authenticated",
    exp_offset_seconds: int = 3600,
    kid: str = "test-kid-es256",
) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": sub,
        "email": email,
        "role": "authenticated",
        "iss": iss,
        "aud": aud,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=exp_offset_seconds)).timestamp()),
    }
    pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    return jwt.encode(payload, pem, algorithm="ES256", headers={"kid": kid})


def _cloud_settings(**overrides: Any) -> Settings:
    defaults: dict[str, Any] = dict(
        app_env="development",
        supabase_url="https://example-project.supabase.co",
        supabase_publishable_key="sb_publishable_test_only",
        supabase_anon_key="",
        supabase_jwt_secret="",
        gemini_api_key="test-key-not-real",
        gemini_model="gemini-3.5-flash-lite",
        frontend_origin="http://localhost:3000",
    )
    defaults.update(overrides)
    return Settings(**defaults)


def _sample_state_payload(
    *,
    project_id: str = "proj-local-001",
    overview_override: str | None = None,
) -> dict[str, Any]:
    state = build_example_project_state().model_dump(mode="json")
    state["analysis"]["analysis_id"] = project_id
    for entry in state["decisionLedger"]:
        entry["projectId"] = project_id
    if overview_override is not None and state.get("editableBrief"):
        state["editableBrief"]["project_overview"] = overview_override
        state["editedBriefFields"] = {"project_overview": True}
    return state


def _make_cloud_client(
    settings: Settings,
    jwks_doc: dict[str, Any],
    store: InMemoryProjectStore | None = None,
) -> TestClient:
    app = create_app(settings)
    memory_store = store or InMemoryProjectStore()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_cloud_store] = lambda: memory_store
    return TestClient(app)


def test_jwt_verification_rejects_missing_malformed_expired_issuer_audience_and_none_alg(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    priv_a, jwks_a = _make_es256_keypair()
    priv_other, _ = _make_es256_keypair()
    monkeypatch.setattr(SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks_a)

    settings = _cloud_settings()
    client = _make_cloud_client(settings, jwks_a)

    # 1. Missing Authorization header -> 401
    res_missing = client.get("/api/projects")
    assert res_missing.status_code == 401

    # 2. Malformed Bearer header -> 401
    res_bad_fmt = client.get("/api/projects", headers={"Authorization": "Token abc"})
    assert res_bad_fmt.status_code == 401

    # 3. Unsigned alg=none token -> 401
    alg_none = jwt.encode(
        {
            "sub": "11111111-1111-4111-8111-111111111111",
            "aud": "authenticated",
            "iss": "https://example-project.supabase.co/auth/v1",
            "exp": int((datetime.now(timezone.utc) + timedelta(minutes=10)).timestamp()),
        },
        key=None,
        algorithm="none",
    )
    res_none = client.get("/api/projects", headers={"Authorization": f"Bearer {alg_none}"})
    assert res_none.status_code == 401

    # 4. Wrong signature key -> 401
    wrong_sig = _sign_es256_token(priv_other)
    res_wrong_sig = client.get("/api/projects", headers={"Authorization": f"Bearer {wrong_sig}"})
    assert res_wrong_sig.status_code == 401

    # 5. Expired token -> 401 with TOKEN_EXPIRED
    expired = _sign_es256_token(priv_a, exp_offset_seconds=-120)
    res_expired = client.get("/api/projects", headers={"Authorization": f"Bearer {expired}"})
    assert res_expired.status_code == 401
    assert res_expired.json()["detail"]["code"] == "TOKEN_EXPIRED"

    # 6. Wrong issuer -> 401
    wrong_iss = _sign_es256_token(priv_a, iss="https://evil.supabase.co/auth/v1")
    assert (
        client.get("/api/projects", headers={"Authorization": f"Bearer {wrong_iss}"}).status_code
        == 401
    )

    # 7. Wrong audience -> 401
    wrong_aud = _sign_es256_token(priv_a, aud="anon")
    assert (
        client.get("/api/projects", headers={"Authorization": f"Bearer {wrong_aud}"}).status_code
        == 401
    )


def test_jwt_verifier_rejects_hs256_key_confusion_and_unsupported_algs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import base64
    import hashlib
    import hmac
    from cryptography.hazmat.primitives.asymmetric import rsa
    from jwt.algorithms import RSAAlgorithm

    priv_es, jwks_es = _make_es256_keypair()
    priv_rsa = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    rsa_jwk = json.loads(RSAAlgorithm.to_jwk(priv_rsa.public_key()))
    rsa_jwk["kid"] = "rsa-key-1"
    rsa_jwk["alg"] = "RS256"
    rsa_jwk["use"] = "sig"
    combined_jwks = {"keys": [jwks_es["keys"][0], rsa_jwk]}

    monkeypatch.setattr(
        SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: combined_jwks
    )

    settings = _cloud_settings(supabase_jwt_secret="")
    client = _make_cloud_client(settings, combined_jwks)

    now = datetime.now(timezone.utc)
    claims = {
        "sub": "11111111-1111-4111-8111-111111111111",
        "email": "alice@example.com",
        "role": "authenticated",
        "aud": "authenticated",
        "iss": "https://example-project.supabase.co/auth/v1",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=15)).timestamp()),
    }

    def _b64url(raw: bytes) -> str:
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")

    # 1. Construct raw HS256 JWT signed using the RSA public PEM bytes (classic key-confusion attack)
    pub_pem_bytes = priv_rsa.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    h_b64 = _b64url(json.dumps({"alg": "HS256", "typ": "JWT", "kid": "rsa-key-1"}).encode("utf-8"))
    p_b64 = _b64url(json.dumps(claims).encode("utf-8"))
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    sig_b64 = _b64url(hmac.new(pub_pem_bytes, signing_input, hashlib.sha256).digest())
    forged_hs256_token = f"{h_b64}.{p_b64}.{sig_b64}"

    res_hs256 = client.get(
        "/api/projects", headers={"Authorization": f"Bearer {forged_hs256_token}"}
    )
    assert res_hs256.status_code == 401

    # 2. Unsupported algorithms (HS384, PS256, empty alg, alg=none) MUST reject cleanly
    for bad_alg in ("HS384", "HS512", "PS256", "none", ""):
        bad_h = _b64url(json.dumps({"alg": bad_alg, "typ": "JWT"}).encode("utf-8"))
        bad_tok = f"{bad_h}.{p_b64}.{sig_b64}"
        assert (
            client.get("/api/projects", headers={"Authorization": f"Bearer {bad_tok}"}).status_code
            == 401
        )

    # 3. Missing subject claim rejected
    no_sub_claims = dict(claims)
    no_sub_claims["sub"] = ""
    es_pem = priv_es.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    no_sub_tok = jwt.encode(no_sub_claims, es_pem, algorithm="ES256", headers={"kid": "test-kid-es256"})
    assert (
        client.get("/api/projects", headers={"Authorization": f"Bearer {no_sub_tok}"}).status_code
        == 401
    )

    # 4. Legitimate ES256 and RS256 tokens signed by trusted private keys verify cleanly
    valid_es = _sign_es256_token(priv_es)
    assert client.get("/api/projects", headers={"Authorization": f"Bearer {valid_es}"}).status_code == 200

    rsa_pem = priv_rsa.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    valid_rsa = jwt.encode(claims, rsa_pem, algorithm="RS256", headers={"kid": "rsa-key-1"})
    assert client.get("/api/projects", headers={"Authorization": f"Bearer {valid_rsa}"}).status_code == 200


def test_fail_closed_when_supabase_not_configured() -> None:
    unconfigured = _cloud_settings(
        supabase_url="",
        supabase_publishable_key="",
        supabase_anon_key="",
    )
    app = create_app(unconfigured)
    app.dependency_overrides[get_settings] = lambda: unconfigured
    client = TestClient(app)

    res = client.get("/api/projects", headers={"Authorization": "Bearer something"})
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "AUTH_NOT_CONFIGURED"

    # Public health & readiness routes remain available
    assert client.get("/health").status_code == 200
    assert client.get("/ready").status_code == 200


def test_authenticated_me_and_project_crud_with_owner_isolation_and_spoofing_protection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    priv_key, jwks_doc = _make_es256_keypair()
    monkeypatch.setattr(SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks_doc)

    store = InMemoryProjectStore()
    settings = _cloud_settings()
    client = _make_cloud_client(settings, jwks_doc, store=store)

    user_a_id = "11111111-1111-4111-8111-111111111111"
    user_b_id = "22222222-2222-4222-8222-222222222222"
    token_a = _sign_es256_token(priv_key, sub=user_a_id, email="alice@example.com")
    token_b = _sign_es256_token(priv_key, sub=user_b_id, email="bob@example.com")

    # /api/auth/me returns verified token identity
    me_res = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token_a}"})
    assert me_res.status_code == 200
    assert me_res.json()["id"] == user_a_id
    assert me_res.json()["email"] == "alice@example.com"

    # Create project under User A (even if state payload contains irrelevant fields)
    state_a = _sample_state_payload(project_id="proj-alice-1", overview_override="Alice custom text")
    create_res = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "project_name": "Vendor Portal",
            "expected_version": None,
            "state": state_a,
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()
    assert created["owner_id"] == user_a_id
    assert created["version"] == 1
    assert created["state"]["editableBrief"]["project_overview"] == "Alice custom text"

    # User A lists & opens project cleanly
    list_a = client.get("/api/projects", headers={"Authorization": f"Bearer {token_a}"})
    assert list_a.status_code == 200
    assert [p["id"] for p in list_a.json()["projects"]] == ["proj-alice-1"]

    # User B lists projects -> empty (cannot see User A's project)
    list_b = client.get("/api/projects", headers={"Authorization": f"Bearer {token_b}"})
    assert list_b.status_code == 200
    assert list_b.json()["projects"] == []

    # User B cannot GET, PUT, or DELETE User A's project
    assert (
        client.get("/api/projects/proj-alice-1", headers={"Authorization": f"Bearer {token_b}"}).status_code
        == 403
    )
    assert (
        client.put(
            "/api/projects/proj-alice-1",
            headers={"Authorization": f"Bearer {token_b}"},
            json={"project_name": "Hijack", "expected_version": 1, "state": state_a},
        ).status_code
        == 403
    )
    assert (
        client.delete("/api/projects/proj-alice-1", headers={"Authorization": f"Bearer {token_b}"}).status_code
        == 403
    )

    # User A updates project cleanly -> version increments to 2
    state_a_v2 = _sample_state_payload(project_id="proj-alice-1", overview_override="Alice v2 overview")
    upd_res = client.put(
        "/api/projects/proj-alice-1",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"project_name": "Vendor Portal v2", "expected_version": 1, "state": state_a_v2},
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["version"] == 2

    # Stale update with expected_version=1 fails cleanly with 409 + server_project
    conflict_res = client.put(
        "/api/projects/proj-alice-1",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"project_name": "Stale Edit", "expected_version": 1, "state": state_a},
    )
    assert conflict_res.status_code == 409
    assert conflict_res.json()["detail"]["code"] == "VERSION_CONFLICT"
    assert conflict_res.json()["detail"]["server_project"]["version"] == 2

    # Force update with server version=2 succeeds cleanly -> version 3
    resolve_res = client.put(
        "/api/projects/proj-alice-1",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"project_name": "Resolved Portal", "expected_version": 2, "state": state_a},
    )
    assert resolve_res.status_code == 200
    assert resolve_res.json()["version"] == 3

    # Reversible archive metadata persists in state & surfaces in CloudProjectSummary cleanly
    archived_state = dict(state_a)
    archived_state["archived"] = True
    archived_state["archivedAt"] = "2026-04-05T12:00:00Z"
    archived_state["lastOpenedAt"] = "2026-04-05T11:30:00Z"
    arch_res = client.put(
        "/api/projects/proj-alice-1",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"project_name": "Resolved Portal", "expected_version": 3, "state": archived_state},
    )
    assert arch_res.status_code == 200
    assert arch_res.json()["archived"] is True
    listed_arch = client.get("/api/projects", headers={"Authorization": f"Bearer {token_a}"}).json()["projects"][0]
    assert listed_arch["archived"] is True
    assert listed_arch["archived_at"] == "2026-04-05T12:00:00Z"
    assert listed_arch["last_opened_at"] == "2026-04-05T11:30:00Z"

    # Owner deletes project -> 404 thereafter
    del_res = client.delete("/api/projects/proj-alice-1", headers={"Authorization": f"Bearer {token_a}"})
    assert del_res.status_code == 200
    assert del_res.json() == {"deleted": True, "id": "proj-alice-1"}
    assert (
        client.get("/api/projects/proj-alice-1", headers={"Authorization": f"Bearer {token_a}"}).status_code
        == 404
    )


def test_deterministic_example_project_and_idempotent_migration_make_zero_gemini_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    priv_key, jwks_doc = _make_es256_keypair()
    monkeypatch.setattr(SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks_doc)

    store = InMemoryProjectStore()
    settings = _cloud_settings()
    client = _make_cloud_client(settings, jwks_doc, store=store)

    user_a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    user_b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    token_a = _sign_es256_token(priv_key, sub=user_a, email="alice@example.com")
    token_b = _sign_es256_token(priv_key, sub=user_b, email="bob@example.com")

    with patch("app.intelligence.extraction.GeminiRequirementExtractor.extract") as mock_gemini:
        # 1. Deterministic Example Project
        ex_res = client.post(
            "/api/projects/example",
            headers={"Authorization": f"Bearer {token_a}"},
        )
        assert ex_res.status_code == 201
        example = ex_res.json()
        assert example["is_example"] is True
        assert example["owner_id"] == user_a
        assert len(example["state"]["decisionLedger"]) >= 4
        assert len(example["state"]["analysis"]["requirements"]) >= 4
        mock_gemini.assert_not_called()

        # 2. First migration of local project -> migrated
        local_1 = _sample_state_payload(project_id="local-mig-1", overview_override="Initial local brief")
        mig1 = client.post(
            "/api/projects/migrate",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"items": [local_1]},
        )
        assert mig1.status_code == 200
        m1_json = mig1.json()
        assert m1_json["migrated_count"] == 1
        assert m1_json["results"][0]["status"] == "migrated"

        # 3. Repeat identical migration -> skipped_duplicate
        mig2 = client.post(
            "/api/projects/migrate",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"items": [local_1]},
        )
        assert mig2.status_code == 200
        m2_json = mig2.json()
        assert m2_json["skipped_count"] == 1
        assert m2_json["results"][0]["status"] == "skipped_duplicate"

        # 4. Diverged local copy -> conflict without overwriting server
        local_1_diverged = _sample_state_payload(
            project_id="local-mig-1",
            overview_override="Different edited local text",
        )
        mig3 = client.post(
            "/api/projects/migrate",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"items": [local_1_diverged]},
        )
        assert mig3.status_code == 200
        m3_json = mig3.json()
        assert m3_json["conflict_count"] == 1
        assert m3_json["results"][0]["status"] == "conflict"
        # Server state stayed intact!
        server_after = client.get(
            "/api/projects/local-mig-1",
            headers={"Authorization": f"Bearer {token_a}"},
        )
        assert (
            server_after.json()["state"]["editableBrief"]["project_overview"]
            == "Initial local brief"
        )

        # 5. Foreign-ID isolation: User B migrates same local ID without overwriting User A or leaking existence
        mig_b = client.post(
            "/api/projects/migrate",
            headers={"Authorization": f"Bearer {token_b}"},
            json={"items": [local_1]},
        )
        assert mig_b.status_code == 200
        mb_json = mig_b.json()
        assert mb_json["migrated_count"] == 1
        assert mb_json["results"][0]["status"] == "migrated"
        assert mb_json["results"][0]["project_id"] != "local-mig-1"
        assert mb_json["results"][0]["original_project_id"] == "local-mig-1"
        mock_gemini.assert_not_called()


def test_cors_preflight_allows_authorization_header_and_put_delete_methods(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, jwks_doc = _make_es256_keypair()
    monkeypatch.setattr(SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks_doc)
    settings = _cloud_settings(frontend_origin="https://brief-ready-indol.vercel.app")
    client = _make_cloud_client(settings, jwks_doc)

    preflight = client.options(
        "/api/projects/proj-123",
        headers={
            "Origin": "https://brief-ready-indol.vercel.app",
            "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert preflight.status_code == 200
    allow_methods = preflight.headers.get("access-control-allow-methods", "")
    allow_headers = preflight.headers.get("access-control-allow-headers", "").lower()
    assert "PUT" in allow_methods
    assert "DELETE" in allow_methods
    assert "authorization" in allow_headers


def test_unauthenticated_access_denied_on_all_protected_endpoints(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, jwks_doc = _make_es256_keypair()
    monkeypatch.setattr(SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks_doc)
    client = _make_cloud_client(_cloud_settings(), jwks_doc)

    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/projects").status_code == 401
    assert client.get("/api/projects/proj-1").status_code == 401
    assert (
        client.post(
            "/api/projects",
            json={"project_name": "Test", "expected_version": None, "state": _sample_state_payload()},
        ).status_code
        == 401
    )
    assert client.post("/api/projects/example").status_code == 401
    assert client.post("/api/projects/migrate", json={"items": []}).status_code == 401
    assert client.delete("/api/projects/proj-1").status_code == 401


def test_migration_sql_configures_explicit_privileges_and_force_rls() -> None:
    sql_path = Path(__file__).resolve().parents[2] / "supabase" / "migrations" / "001_init_profiles_and_projects.sql"
    sql = sql_path.read_text(encoding="utf-8")
    lower = sql.lower()

    assert "grant usage on schema public to authenticated;" in lower
    assert "revoke usage on schema public" not in lower
    assert "revoke all on table public.profiles from public, anon, authenticated, service_role;" in lower
    assert "grant select, insert, update on table public.profiles to authenticated;" in lower
    assert "revoke all on table public.projects from public, anon, authenticated, service_role;" in lower
    assert "grant select, insert, update, delete on table public.projects to authenticated;" in lower
    assert "alter table public.profiles force row level security;" in lower
    assert "alter table public.projects force row level security;" in lower
    assert "to anon" not in lower
    assert "grant " not in lower or all(
        not line.strip().startswith("grant ") or "to authenticated" in line
        for line in lower.splitlines()
    )


def test_cloud_persistence_preserves_traceability_scope_changes_and_effort_estimates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    priv_key, jwks_doc = _make_es256_keypair()
    monkeypatch.setattr(SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks_doc)

    store = InMemoryProjectStore()
    settings = _cloud_settings()
    client = _make_cloud_client(settings, jwks_doc, store=store)
    token = _sign_es256_token(priv_key, sub="11111111-1111-4111-8111-111111111111")

    state = _sample_state_payload(project_id="proj-trace-cloud")
    state["checklist"] = [
        {
            "id": "DEL-001",
            "title": "Booking checkout",
            "confirmed": True,
            "status_label": "Confirmed",
            "source_requirement_id": "REQ-001",
            "completed": False,
            "estimated_hours": 14.5,
        }
    ]
    state["traceabilityLinks"] = [
        {
            "id": "TRL-1",
            "requirementId": "REQ-001",
            "targetType": "deliverable",
            "targetId": "DEL-001",
            "relationship": "user_linked",
            "rationale": "Explicit link test",
            "approvedByUser": True,
            "createdAt": "2026-04-05T10:00:00Z",
        }
    ]
    state["scopeChangeHistory"] = [
        {
            "id": "CHG-001",
            "requirementId": "REQ-001",
            "previousTitle": "Old Booking",
            "previousDescription": "Old description",
            "previousStatus": "CONFIRMED",
            "proposedTitle": "Multi-currency Booking",
            "proposedDescription": "New description",
            "proposedStatus": "UNCLEAR",
            "changeSummary": "Added currency",
            "affectedRequirementIds": [],
            "affectedDecisionIds": ["DEC-001"],
            "affectedClarificationIds": [],
            "affectedRiskIds": [],
            "affectedDeliverableIds": ["DEL-001"],
            "reapprovalDecisionIds": [],
            "ripplePaths": ["REQ-001 -> DEL-001"],
            "effortImpact": {
                "status": "quantified",
                "affectedDeliverablesCount": 1,
                "estimatedDeliverablesCount": 1,
                "unestimatedDeliverablesCount": 0,
                "totalEstimatedHours": 14.5,
                "note": "14.5 est. hrs",
            },
            "readinessScoreBefore": 72,
            "readinessScoreAfter": 55,
            "createdAt": "2026-04-05T10:05:00Z",
            "appliedAt": "2026-04-05T10:05:00Z",
            "status": "applied",
        }
    ]

    create_res = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"project_name": "Trace Cloud Project", "expected_version": None, "state": state},
    )
    assert create_res.status_code == 201
    saved = create_res.json()
    assert saved["state"]["checklist"][0]["estimated_hours"] == 14.5
    assert saved["state"]["traceabilityLinks"][0]["id"] == "TRL-1"
    assert saved["state"]["scopeChangeHistory"][0]["id"] == "CHG-001"

    get_res = client.get("/api/projects/proj-trace-cloud", headers={"Authorization": f"Bearer {token}"})
    assert get_res.status_code == 200
    assert get_res.json()["state"]["scopeChangeHistory"][0]["effortImpact"]["totalEstimatedHours"] == 14.5

    # Reject out-of-range effort hours or unapproved traceability links cleanly at Pydantic validation layer
    bad_hours_state = _sample_state_payload(project_id="proj-bad-hours")
    bad_hours_state["checklist"] = [
        {
            "id": "DEL-001",
            "title": "Bad Effort",
            "confirmed": True,
            "status_label": "Confirmed",
            "source_requirement_id": "REQ-001",
            "completed": False,
            "estimated_hours": -5.0,
        }
    ]
    bad_hours_res = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"project_name": "Bad Hours", "expected_version": None, "state": bad_hours_state},
    )
    assert bad_hours_res.status_code == 422

    bad_link_state = _sample_state_payload(project_id="proj-bad-link")
    bad_link_state["traceabilityLinks"] = [
        {
            "id": "TRL-BAD",
            "requirementId": "REQ-001",
            "targetType": "deliverable",
            "targetId": "DEL-001",
            "relationship": "user_linked",
            "rationale": "Unapproved link must fail",
            "approvedByUser": False,
            "createdAt": "2026-04-05T10:00:00Z",
        }
    ]
    bad_link_res = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"project_name": "Bad Link", "expected_version": None, "state": bad_link_state},
    )
    assert bad_link_res.status_code == 422

    # Legacy payloads without traceabilityLinks / scopeChangeHistory continue creating cleanly
    legacy_state = _sample_state_payload(project_id="proj-legacy-compat")
    legacy_res = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"project_name": "Legacy Project", "expected_version": None, "state": legacy_state},
    )
    assert legacy_res.status_code == 201
    assert legacy_res.json()["state"]["traceabilityLinks"] == []
    assert legacy_res.json()["state"]["scopeChangeHistory"] == []
