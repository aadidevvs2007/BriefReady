"""Tests for Phase 1 immutable project revisions, atomic initialization RPC, and security boundaries."""

from datetime import datetime, timedelta, timezone
import json
from typing import Any
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx
import pytest

from app.api.routes import get_cloud_store
from app.core.config import Settings, get_settings
from app.main import create_app
from app.schemas.projects import ProjectCreateOrUpdateRequest, PersistedProjectStatePayload
from app.services.auth import AuthenticatedUser, SupabaseJWTVerifier
from app.services.example_project import build_example_project_state
from app.services.project_store import (
    InMemoryProjectStore,
    ProjectVersionConflictError,
    RevisionConflictError,
    SupabaseProjectStore,
)
from tests.test_auth_and_cloud_projects import (
    _cloud_settings,
    _make_es256_keypair,
    _sample_state_payload,
    _sign_es256_token,
)


def _setup_client_and_users(monkeypatch: pytest.MonkeyPatch):
    priv_a, jwks_a = _make_es256_keypair()
    monkeypatch.setattr(
        SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks_a
    )
    settings = _cloud_settings()
    app = create_app(settings)
    store = InMemoryProjectStore()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_cloud_store] = lambda: store
    client = TestClient(app)

    alice_id = "11111111-1111-4111-8111-111111111111"
    bob_id = "22222222-2222-4222-8222-222222222222"
    token_a = _sign_es256_token(priv_a, sub=alice_id, email="alice@example.com")
    token_b = _sign_es256_token(priv_a, sub=bob_id, email="bob@example.com")
    return client, store, alice_id, bob_id, token_a, token_b


def test_all_cloud_project_creation_paths_initialize_approved_revision_1_with_zero_gemini(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, alice_id, bob_id, token_a, token_b = _setup_client_and_users(monkeypatch)
    headers_a = {"Authorization": f"Bearer {token_a}"}
    headers_b = {"Authorization": f"Bearer {token_b}"}

    with patch("app.intelligence.extraction.GeminiRequirementExtractor.extract") as mock_gemini:
        # 1. Normal project creation
        s1 = _sample_state_payload(project_id="proj-normal-1", overview_override="Normal overview")
        res_normal = client.post(
            "/api/projects",
            headers=headers_a,
            json={"project_name": "Normal Project", "state": s1},
        )
        assert res_normal.status_code == 201
        normal_data = res_normal.json()
        assert normal_data["current_revision_id"]
        assert len(normal_data["state_hash"]) == 64

        revs_normal = client.get("/api/projects/proj-normal-1/revisions", headers=headers_a)
        assert revs_normal.status_code == 200
        assert len(revs_normal.json()["revisions"]) == 1
        assert revs_normal.json()["revisions"][0]["revision_number"] == 1
        assert revs_normal.json()["revisions"][0]["revision_kind"] == "initial"
        assert revs_normal.json()["revisions"][0]["status"] == "approved"

        # 2. Example project creation
        res_example = client.post("/api/projects/example", headers=headers_a)
        assert res_example.status_code == 201
        ex_id = res_example.json()["id"]
        assert res_example.json()["current_revision_id"]
        ex_revs = client.get(f"/api/projects/{ex_id}/revisions", headers=headers_a).json()
        assert len(ex_revs["revisions"]) == 1
        assert ex_revs["revisions"][0]["revision_kind"] == "initial"

        # 3. Backup import creation (uses POST /api/projects cleanly)
        s_import = _sample_state_payload(
            project_id="imp_backup_001", overview_override="Imported backup brief"
        )
        res_import = client.post(
            "/api/projects",
            headers=headers_a,
            json={"project_name": "Imported Backup", "expected_version": None, "state": s_import},
        )
        assert res_import.status_code == 201
        assert res_import.json()["current_revision_id"]
        imp_revs = client.get("/api/projects/imp_backup_001/revisions", headers=headers_a).json()
        assert len(imp_revs["revisions"]) == 1
        assert imp_revs["revisions"][0]["status"] == "approved"

        # 4. Local migration & 5. Migration conflict copy when Bob owns raw ID
        raw_shared_id = "shared-local-99"
        s_alice = _sample_state_payload(project_id=raw_shared_id, overview_override="Alice Owned")
        assert (
            client.post("/api/projects", headers=headers_a, json={"state": s_alice}).status_code
            == 201
        )
        s_local_new = _sample_state_payload(project_id="local-fresh-7", overview_override="Fresh Local")
        s_bob_copy = _sample_state_payload(project_id=raw_shared_id, overview_override="Bob Local Copy")
        res_mig = client.post(
            "/api/projects/migrate",
            headers=headers_b,
            json={"items": [s_local_new, s_bob_copy]},
        )
        assert res_mig.status_code == 200
        mig_body = res_mig.json()
        assert mig_body["migrated_count"] == 2
        for item in mig_body["results"]:
            created_proj = item["project"]
            assert created_proj["owner_id"] == bob_id
            assert created_proj["current_revision_id"]
            revs = client.get(
                f"/api/projects/{created_proj['id']}/revisions", headers=headers_b
            ).json()
            assert len(revs["revisions"]) == 1
            assert revs["revisions"][0]["revision_number"] == 1
            assert revs["revisions"][0]["status"] == "approved"

        mock_gemini.assert_not_called()


def test_checkpoint_draft_approval_stale_409_discard_restore_and_cross_tenant_isolation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, alice_id, bob_id, token_a, token_b = _setup_client_and_users(monkeypatch)
    headers_a = {"Authorization": f"Bearer {token_a}"}
    headers_b = {"Authorization": f"Bearer {token_b}"}

    # Create initial project
    s1 = _sample_state_payload(project_id="proj-rev-flow", overview_override="Overview v1")
    created = client.post("/api/projects", headers=headers_a, json={"state": s1}).json()
    rev1_id = created["current_revision_id"]
    assert created["version"] == 1

    # Autosave update preserves current_revision_id and updates state_hash cleanly
    s1_edited = _sample_state_payload(project_id="proj-rev-flow", overview_override="Overview v2 edited")
    s1_edited["archived"] = True
    s1_edited["archivedAt"] = "2026-12-13T10:00:00Z"
    upd = client.put(
        "/api/projects/proj-rev-flow",
        headers=headers_a,
        json={"expected_version": 1, "state": s1_edited},
    )
    assert upd.status_code == 200
    assert upd.json()["version"] == 2
    assert upd.json()["archived"] is True
    assert upd.json()["current_revision_id"] == rev1_id
    assert upd.json()["state_hash"] != created["state_hash"]

    # Manual checkpoint saves Rev #2 at current working state
    cp = client.post(
        "/api/projects/proj-rev-flow/revisions/checkpoint",
        headers=headers_a,
        json={"expected_version": 2, "label": "Milestone 2"},
    )
    assert cp.status_code == 201
    cp_body = cp.json()
    assert cp_body["revision"]["revision_number"] == 2
    assert cp_body["revision"]["revision_kind"] == "manual_checkpoint"
    assert cp_body["revision"]["status"] == "approved"
    assert cp_body["project"]["version"] == 3
    rev2_id = cp_body["revision"]["id"]

    # Create draft bound to version=3 & current state_hash
    alice_user = AuthenticatedUser(
        user_id=alice_id,
        email="alice@example.com",
        role="authenticated",
        access_token=token_a,
    )
    draft_state = PersistedProjectStatePayload.model_validate(
        _sample_state_payload(project_id="proj-rev-flow", overview_override="Draft Overview 3")
    )
    draft3 = store.create_revision_draft(
        alice_user,
        "proj-rev-flow",
        base_project_version=3,
        base_state_hash=cp_body["project"]["state_hash"],
        snapshot_schema_version=1,
        snapshot_state=draft_state,
        label="Draft 3",
    )
    assert draft3.status == "draft"
    assert draft3.revision_number == 3

    # Competing draft must NOT silently discard existing open draft
    with pytest.raises(RevisionConflictError) as conflict_exc:
        store.create_revision_draft(
            alice_user,
            "proj-rev-flow",
            base_project_version=3,
            base_state_hash=cp_body["project"]["state_hash"],
            snapshot_schema_version=1,
            snapshot_state=draft_state,
            replace_existing_draft=False,
        )
    assert conflict_exc.value.code == "OPEN_DRAFT_EXISTS"

    # Cross-tenant isolation: Bob cannot read history, checkpoint, approve, discard, or restore
    assert client.get("/api/projects/proj-rev-flow/revisions", headers=headers_b).status_code == 403
    assert client.get(f"/api/projects/proj-rev-flow/revisions/{rev1_id}", headers=headers_b).status_code == 403
    assert (
        client.post(
            "/api/projects/proj-rev-flow/revisions/checkpoint",
            headers=headers_b,
            json={"expected_version": 3, "label": "Bob Tamper"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/projects/proj-rev-flow/revisions/{draft3.id}/approve",
            headers=headers_b,
            json={"expected_project_version": 3},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/projects/proj-rev-flow/revisions/{draft3.id}/discard",
            headers=headers_b,
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/projects/proj-rev-flow/revisions/{rev1_id}/restore",
            headers=headers_b,
            json={"expected_project_version": 3},
        ).status_code
        == 403
    )
    # Unauthenticated access rejected with 401
    assert client.get("/api/projects/proj-rev-flow/revisions").status_code == 401

    # Stale draft approval: expect wrong version -> HTTP 409 without mutating project or draft
    stale_ver_resp = client.post(
        f"/api/projects/proj-rev-flow/revisions/{draft3.id}/approve",
        headers=headers_a,
        json={"expected_project_version": 2},
    )
    assert stale_ver_resp.status_code == 409
    assert stale_ver_resp.json()["detail"]["code"] == "VERSION_CONFLICT"
    assert stale_ver_resp.json()["detail"]["server_project"]["version"] == 3

    # Atomic approval succeeds when version/hash match
    approve_ok = client.post(
        f"/api/projects/proj-rev-flow/revisions/{draft3.id}/approve",
        headers=headers_a,
        json={"expected_project_version": 3},
    )
    assert approve_ok.status_code == 200
    assert approve_ok.json()["project"]["version"] == 4
    assert approve_ok.json()["project"]["current_revision_id"] == draft3.id
    assert approve_ok.json()["project"]["state"]["editableBrief"]["project_overview"] == "Draft Overview 3"
    assert approve_ok.json()["revision"]["status"] == "approved"

    # Re-approving an already approved revision fails cleanly (422 immutable)
    assert (
        client.post(
            f"/api/projects/proj-rev-flow/revisions/{draft3.id}/approve",
            headers=headers_a,
            json={"expected_project_version": 4},
        ).status_code
        == 422
    )

    # Create Draft #4, then test autosave making it stale -> HTTP 409 STALE_DRAFT on approve
    draft4 = store.create_revision_draft(
        alice_user,
        "proj-rev-flow",
        base_project_version=4,
        base_state_hash=approve_ok.json()["project"]["state_hash"],
        snapshot_schema_version=1,
        snapshot_state=draft_state,
        label="Draft 4",
    )
    # Restore blocked cleanly while open draft4 exists (unless replace_open_draft=true)
    restore_blocked = client.post(
        f"/api/projects/proj-rev-flow/revisions/{rev1_id}/restore",
        headers=headers_a,
        json={"expected_project_version": 4, "replace_open_draft": False},
    )
    assert restore_blocked.status_code == 409
    assert restore_blocked.json()["detail"]["code"] == "OPEN_DRAFT_EXISTS"

    # Manual edit advances working state to version=5 -> draft4 becomes stale
    s_manual_5 = _sample_state_payload(project_id="proj-rev-flow", overview_override="Manual Edit v5")
    assert (
        client.put(
            "/api/projects/proj-rev-flow",
            headers=headers_a,
            json={"expected_version": 4, "state": s_manual_5},
        ).status_code
        == 200
    )
    stale_hash_resp = client.post(
        f"/api/projects/proj-rev-flow/revisions/{draft4.id}/approve",
        headers=headers_a,
        json={"expected_project_version": 5},
    )
    assert stale_hash_resp.status_code == 409
    assert stale_hash_resp.json()["detail"]["code"] == "STALE_DRAFT"

    # Explicit discard moves draft4 to discarded
    discard_resp = client.post(
        f"/api/projects/proj-rev-flow/revisions/{draft4.id}/discard",
        headers=headers_a,
    )
    assert discard_resp.status_code == 200
    assert discard_resp.json()["revision"]["status"] == "discarded"
    # Cannot discard again
    assert (
        client.post(
            f"/api/projects/proj-rev-flow/revisions/{draft4.id}/discard",
            headers=headers_a,
        ).status_code
        == 422
    )

    # Restore Revision 1 creates NEW Rev #5 ('restore') without modifying Rev #1..4
    restored = client.post(
        f"/api/projects/proj-rev-flow/revisions/{rev1_id}/restore",
        headers=headers_a,
        json={"expected_project_version": 5, "label": "Back to v1"},
    )
    assert restored.status_code == 201
    restored_data = restored.json()
    assert restored_data["revision"]["revision_number"] == 5
    assert restored_data["revision"]["revision_kind"] == "restore"
    assert restored_data["revision"]["restored_from_revision_id"] == rev1_id
    assert restored_data["revision"]["status"] == "approved"
    assert restored_data["project"]["version"] == 6
    assert restored_data["project"]["state"]["editableBrief"]["project_overview"] == "Overview v1"

    history = client.get("/api/projects/proj-rev-flow/revisions", headers=headers_a).json()
    assert [r["revision_number"] for r in history["revisions"]] == [5, 4, 3, 2, 1]
    assert history["revisions"][-1]["id"] == rev1_id
    assert any(r["id"] == rev2_id and r["status"] == "approved" for r in history["revisions"])

    # Full Revision 1 record still intact
    rev1_full = client.get(
        f"/api/projects/proj-rev-flow/revisions/{rev1_id}", headers=headers_a
    ).json()
    assert rev1_full["snapshot_state"]["editableBrief"]["project_overview"] == "Overview v1"


def test_checkpoint_preserves_open_draft_and_project_name_restores_exact_history_across_mismatches(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, store, alice_id, _, token_a, _ = _setup_client_and_users(monkeypatch)
    headers_a = {"Authorization": f"Bearer {token_a}"}
    alice_user = AuthenticatedUser(
        user_id=alice_id,
        email="alice@example.com",
        role="authenticated",
        access_token=token_a,
    )

    # Case 1: Revision 1 with state.projectTitle = None and explicit project_name
    s_null_title = _sample_state_payload(project_id="proj-name-null", overview_override="Overview Null v1")
    s_null_title["projectTitle"] = None
    c1 = client.post(
        "/api/projects",
        headers=headers_a,
        json={"project_name": "Explicit Contract Name", "state": s_null_title},
    ).json()
    rev1_null_id = c1["current_revision_id"]

    # Revision 2 changes projectTitle & project_name
    s_null_v2 = _sample_state_payload(project_id="proj-name-null", overview_override="Overview v2")
    s_null_v2["projectTitle"] = "Temporary Phase 2 Title"
    assert (
        client.put(
            "/api/projects/proj-name-null",
            headers=headers_a,
            json={"project_name": "Renamed v2", "expected_version": 1, "state": s_null_v2},
        ).status_code
        == 200
    )

    # Open draft created at version 2 -> checkpoint at version 2 preserves open draft while advancing version
    draft_obj = store.create_revision_draft(
        alice_user,
        "proj-name-null",
        base_project_version=2,
        base_state_hash=client.get("/api/projects/proj-name-null", headers=headers_a).json()["state_hash"],
        snapshot_schema_version=1,
        snapshot_state=PersistedProjectStatePayload.model_validate(s_null_v2),
        label="Draft Before Checkpoint",
    )
    cp_res = client.post(
        "/api/projects/proj-name-null/revisions/checkpoint",
        headers=headers_a,
        json={"expected_version": 2, "label": "Checkpoint While Draft Open"},
    )
    assert cp_res.status_code == 201
    assert cp_res.json()["project"]["version"] == 3
    revs_after_cp = client.get("/api/projects/proj-name-null/revisions", headers=headers_a).json()["revisions"]
    assert any(r["id"] == draft_obj.id and r["status"] == "draft" for r in revs_after_cp)

    # Previously open draft is now stale -> 409 cleanly without altering history
    assert (
        client.post(
            f"/api/projects/proj-name-null/revisions/{draft_obj.id}/approve",
            headers=headers_a,
            json={"expected_project_version": 2},
        ).status_code
        == 409
    )
    assert (
        client.post(
            f"/api/projects/proj-name-null/revisions/{draft_obj.id}/approve",
            headers=headers_a,
            json={"expected_project_version": 3},
        ).status_code
        == 409
    )

    # Explicit confirm restore of Rev 1 reproduces exact original project_name ("Explicit Contract Name")
    rest1 = client.post(
        f"/api/projects/proj-name-null/revisions/{rev1_null_id}/restore",
        headers=headers_a,
        json={"expected_project_version": 3, "replace_open_draft": True},
    )
    assert rest1.status_code == 201
    assert rest1.json()["project"]["project_name"] == "Explicit Contract Name"
    assert rest1.json()["revision"]["snapshot_project_name"] == "Explicit Contract Name"

    # Case 2: Revision 1 with state.projectTitle different from explicit project_name
    s_mismatch = _sample_state_payload(project_id="proj-name-mismatch", overview_override="Mismatch v1")
    s_mismatch["projectTitle"] = "UI Draft Title"
    c2 = client.post(
        "/api/projects",
        headers=headers_a,
        json={"project_name": "Authoritative Cloud Title", "state": s_mismatch},
    ).json()
    rev1_mismatch_id = c2["current_revision_id"]
    s_mismatch_v2 = _sample_state_payload(project_id="proj-name-mismatch", overview_override="Mismatch v2")
    s_mismatch_v2["projectTitle"] = "Different v2 Name"
    assert (
        client.put(
            "/api/projects/proj-name-mismatch",
            headers=headers_a,
            json={"expected_version": 1, "state": s_mismatch_v2},
        ).status_code
        == 200
    )
    rest2 = client.post(
        f"/api/projects/proj-name-mismatch/revisions/{rev1_mismatch_id}/restore",
        headers=headers_a,
        json={"expected_project_version": 2},
    )
    assert rest2.status_code == 201
    assert rest2.json()["project"]["project_name"] == "Authoritative Cloud Title"

    # Case 3: Example project creation & restore preserves exact title & is_example=True
    ex_created = client.post("/api/projects/example", headers=headers_a).json()
    ex_id = ex_created["id"]
    ex_rev1_id = ex_created["current_revision_id"]
    assert ex_created["project_name"] == "Clinic Booking Portal (Illustrative Example)"
    assert ex_created["is_example"] is True

    ex_state_v2 = dict(ex_created["state"])
    ex_state_v2["projectTitle"] = "Edited Example Title"
    assert (
        client.put(
            f"/api/projects/{ex_id}",
            headers=headers_a,
            json={"project_name": "Edited Example Title", "expected_version": 1, "state": ex_state_v2},
        ).status_code
        == 200
    )
    ex_restored = client.post(
        f"/api/projects/{ex_id}/revisions/{ex_rev1_id}/restore",
        headers=headers_a,
        json={"expected_project_version": 2},
    )
    assert ex_restored.status_code == 201
    assert ex_restored.json()["project"]["project_name"] == "Clinic Booking Portal (Illustrative Example)"
    assert ex_restored.json()["project"]["is_example"] is True


def test_supabase_project_store_owner_rpcs_and_autosave_use_caller_jwt_never_secret_key() -> None:
    calls: list[tuple[str, str, dict[str, str], dict[str, Any]]] = []
    alice = AuthenticatedUser(
        user_id="11111111-1111-4111-8111-111111111111",
        email="alice@example.com",
        role="authenticated",
        access_token="alice-jwt-token",
    )
    sample_state = _sample_state_payload(project_id="proj-rpc-1", overview_override="RPC Overview")
    project_row = {
        "id": "proj-rpc-1",
        "owner_id": alice.user_id,
        "project_name": "RPC Project",
        "project_type": "SaaS",
        "snippet": "Build",
        "schema_version": 1,
        "version": 1,
        "state_hash": "a" * 64,
        "current_revision_id": "rev_1",
        "readiness_score": 70,
        "readiness_classification": "Ready for Estimation",
        "unresolved_decisions": 1,
        "total_decisions": 2,
        "is_example": False,
        "state": sample_state,
        "created_at": "2026-12-13T10:00:00Z",
        "updated_at": "2026-12-13T10:00:00Z",
    }
    rev_row = {
        "id": "rev_1",
        "project_id": "proj-rpc-1",
        "owner_id": alice.user_id,
        "revision_number": 1,
        "revision_kind": "initial",
        "status": "approved",
        "label": "Initial Approved Revision",
        "snapshot_project_name": "RPC Project",
        "parent_revision_id": None,
        "restored_from_revision_id": None,
        "base_project_version": 1,
        "base_state_hash": "a" * 64,
        "snapshot_schema_version": 1,
        "snapshot_state": sample_state,
        "snapshot_hash": "a" * 64,
        "created_at": "2026-12-13T10:00:00Z",
        "approved_at": "2026-12-13T10:00:00Z",
        "approved_by": alice.user_id,
        "discarded_at": None,
        "discarded_by": None,
    }
    draft_row = {
        **rev_row,
        "id": "rev_3",
        "revision_number": 3,
        "revision_kind": "feedback_rerun",
        "status": "draft",
        "label": "Draft 3",
        "approved_at": None,
        "approved_by": None,
    }
    approve_attempt = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else {}
        calls.append((request.method, request.url.path, dict(request.headers), body))
        path = request.url.path
        if path.endswith("/rpc/create_cloud_project_with_initial_revision"):
            return httpx.Response(200, json=project_row)
        if path.endswith("/projects") and request.method == "PATCH":
            return httpx.Response(200, json=[{**project_row, "version": 2, "state_hash": "b" * 64}])
        if path.endswith("/projects") and request.method == "GET":
            return httpx.Response(200, json=[project_row])
        if path.endswith("/project_revisions") and request.method == "GET":
            if "id" in request.url.params and "rev_3" in request.url.params.get("id", ""):
                return httpx.Response(200, json=[draft_row])
            return httpx.Response(200, json=[rev_row])
        if path.endswith("/rpc/create_manual_revision_checkpoint"):
            return httpx.Response(
                200,
                json={
                    "project": {**project_row, "version": 2, "current_revision_id": "rev_2"},
                    "revision": {**rev_row, "id": "rev_2", "revision_number": 2, "revision_kind": "manual_checkpoint"},
                },
            )
        if path.endswith("/rpc/create_project_revision_draft"):
            return httpx.Response(200, json=draft_row)
        if path.endswith("/rpc/approve_project_revision"):
            approve_attempt["n"] += 1
            if approve_attempt["n"] == 1:
                return httpx.Response(
                    400,
                    json={"code": "P0001", "message": "BRIEFREADY_STALE_DRAFT: Project changed."},
                )
            return httpx.Response(
                200,
                json={
                    "project": {**project_row, "version": 3, "current_revision_id": "rev_3"},
                    "revision": {**draft_row, "status": "approved", "approved_at": "2026-12-13T10:05:00Z"},
                },
            )
        if path.endswith("/rpc/discard_project_revision"):
            return httpx.Response(
                200,
                json={**draft_row, "status": "discarded", "discarded_at": "2026-12-13T10:06:00Z"},
            )
        if path.endswith("/rpc/restore_project_revision"):
            return httpx.Response(
                200,
                json={
                    "project": {**project_row, "version": 4, "current_revision_id": "rev_4"},
                    "revision": {
                        **rev_row,
                        "id": "rev_4",
                        "revision_number": 4,
                        "revision_kind": "restore",
                        "restored_from_revision_id": "rev_1",
                    },
                },
            )
        return httpx.Response(404, json={})

    store = SupabaseProjectStore(
        supabase_url="https://example-project.supabase.co",
        apikey="sb_publishable_test",
        secret_key="sb_secret_never_used_for_owner",
        transport=httpx.MockTransport(handler),
    )

    state_model = PersistedProjectStatePayload.model_validate(sample_state)
    created = store.save_project(
        alice,
        "proj-rpc-1",
        ProjectCreateOrUpdateRequest(project_name="RPC Project", expected_version=None, state=state_model),
    )
    assert created.current_revision_id == "rev_1"

    autosaved = store.save_project(
        alice,
        "proj-rpc-1",
        ProjectCreateOrUpdateRequest(project_name="RPC Project", expected_version=1, state=state_model),
    )
    assert autosaved.version == 2

    revs = store.list_revisions(alice, "proj-rpc-1")
    assert revs.revisions[0].snapshot_project_name == "RPC Project"
    single_rev = store.get_revision(alice, "proj-rpc-1", "rev_1")
    assert single_rev.id == "rev_1"

    cp = store.create_manual_checkpoint(alice, "proj-rpc-1", expected_version=1, label="CP")
    assert cp.project.version == 2

    draft = store.create_revision_draft(
        alice,
        "proj-rpc-1",
        base_project_version=1,
        base_state_hash="a" * 64,
        snapshot_schema_version=1,
        snapshot_state=state_model,
        label="Draft 3",
        snapshot_project_name="RPC Project",
    )
    assert draft.status == "draft"

    with pytest.raises(RevisionConflictError) as exc:
        store.approve_revision(alice, "proj-rpc-1", "rev_3", expected_project_version=2)
    assert exc.value.code == "STALE_DRAFT"

    approved = store.approve_revision(alice, "proj-rpc-1", "rev_3", expected_project_version=2)
    assert approved.project.current_revision_id == "rev_3"

    discarded = store.discard_revision(alice, "proj-rpc-1", "rev_3")
    assert discarded.status == "discarded"

    restored = store.restore_revision(
        alice, "proj-rpc-1", "rev_1", expected_project_version=3, replace_open_draft=False, label="R"
    )
    assert restored.revision.revision_kind == "restore"
    assert restored.revision.snapshot_project_name == "RPC Project"

    # Every owner call uses publishable key + caller Bearer JWT, NEVER secret_key
    forbidden_rpc_meta_keys = {
        "p_project_name",
        "p_project_type",
        "p_snippet",
        "p_readiness_score",
        "p_readiness_classification",
        "p_unresolved_decisions",
        "p_total_decisions",
    }
    for method, path, hdrs, body in calls:
        assert hdrs.get("apikey") == "sb_publishable_test"
        assert hdrs.get("authorization") == f"Bearer {alice.access_token}"
        assert "sb_secret_never_used_for_owner" not in json.dumps(hdrs)
        if path.endswith("/projects") and method == "PATCH":
            assert body.get("version") == 2
            assert "schema_version" not in body
            assert "state_hash" not in body
            assert "current_revision_id" not in body
            assert "is_example" not in body
        if path.endswith("/rpc/approve_project_revision"):
            assert set(body.keys()) == {"p_project_id", "p_revision_id", "p_expected_project_version"}
            assert not forbidden_rpc_meta_keys.intersection(body.keys())
        if path.endswith("/rpc/restore_project_revision"):
            assert set(body.keys()) == {
                "p_project_id",
                "p_revision_id",
                "p_expected_project_version",
                "p_replace_open_draft",
                "p_label",
            }
            assert not forbidden_rpc_meta_keys.intersection(body.keys())
        if path.endswith("/rpc/create_project_revision_draft"):
            assert body.get("p_snapshot_schema_version") == 1
            assert "p_snapshot_project_type" in body
            assert "p_snapshot_readiness_score" in body

    expected_rpc_paths = {
        "/rest/v1/rpc/create_cloud_project_with_initial_revision",
        "/rest/v1/rpc/create_manual_revision_checkpoint",
        "/rest/v1/rpc/create_project_revision_draft",
        "/rest/v1/rpc/approve_project_revision",
        "/rest/v1/rpc/discard_project_revision",
        "/rest/v1/rpc/restore_project_revision",
    }
    called_paths = {path for _, path, _, _ in calls}
    assert expected_rpc_paths.issubset(called_paths)


def test_exact_metadata_preservation_on_restore_and_schema_version_guards(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.services.project_store import RevisionValidationError

    client, store, alice_id, _, token_a, _ = _setup_client_and_users(monkeypatch)
    headers_a = {"Authorization": f"Bearer {token_a}"}
    alice_user = AuthenticatedUser(
        user_id=alice_id,
        email="alice@example.com",
        role="authenticated",
        access_token=token_a,
    )

    s1 = _sample_state_payload(project_id="proj-meta-guard", overview_override="Historical v1")
    # Unsupported schema_version rejected cleanly on creation, autosave, and draft creation
    assert (
        client.post(
            "/api/projects",
            headers=headers_a,
            json={"project_name": "Bad Schema", "schema_version": 999, "state": s1},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/projects",
            headers=headers_a,
            json={"project_name": "Bad Schema v2", "schema_version": 2, "state": s1},
        ).status_code
        == 422
    )

    created = client.post(
        "/api/projects",
        headers=headers_a,
        json={"project_name": "Initial Scope", "state": s1},
    )
    assert created.status_code == 201
    created_data = created.json()
    rev1_id = created_data["current_revision_id"]

    # PUT with unsupported schema_version rejected cleanly; ordinary PUT without schema_version succeeds
    assert (
        client.put(
            "/api/projects/proj-meta-guard",
            headers=headers_a,
            json={"expected_version": 1, "schema_version": 999, "state": s1},
        ).status_code
        == 422
    )
    with pytest.raises(RevisionValidationError) as draft_schema_exc:
        store.create_revision_draft(
            alice_user,
            "proj-meta-guard",
            base_project_version=1,
            base_state_hash=created_data["state_hash"],
            snapshot_schema_version=999,
            snapshot_state=PersistedProjectStatePayload.model_validate(s1),
        )
    assert draft_schema_exc.value.code == "UNSUPPORTED_SCHEMA_VERSION"

    # Deliberately record distinct historical metadata on Revision 1 (different from derived JSON values)
    historical_rev1 = store._revisions[rev1_id]
    historical_rev1["snapshot_project_name"] = "Historical Contract v1"
    historical_rev1["snapshot_project_type"] = "Historical Type Override"
    historical_rev1["snapshot_snippet"] = "Historical exact v1 snippet"
    historical_rev1["snapshot_readiness_score"] = 45
    historical_rev1["snapshot_readiness_classification"] = "Needs Clarification"
    historical_rev1["snapshot_unresolved_decisions"] = 2
    historical_rev1["snapshot_total_decisions"] = 5

    # Advance project to Revision 2 with completely different metadata
    s2 = _sample_state_payload(project_id="proj-meta-guard", overview_override="Updated v2")
    s2["analysis"]["project_type"] = "Enterprise SaaS"
    s2["analysis"]["original_request"] = "Completely different second revision client request text."
    upd = client.put(
        "/api/projects/proj-meta-guard",
        headers=headers_a,
        json={"project_name": "Modern Rev2 Name", "expected_version": 1, "state": s2},
    )
    assert upd.status_code == 200
    assert (
        client.post(
            "/api/projects/proj-meta-guard/revisions/checkpoint",
            headers=headers_a,
            json={"expected_version": 2, "label": "Milestone 2"},
        ).status_code
        == 201
    )

    # Restoring Revision 1 reproduces ALL 8 exact historical fields rather than recomputing from JSON
    restored = client.post(
        "/api/projects/proj-meta-guard/revisions/" + rev1_id + "/restore",
        headers=headers_a,
        json={"expected_project_version": 3, "label": "Restore exact v1"},
    )
    assert restored.status_code == 201
    rest_proj = restored.json()["project"]
    rest_rev = restored.json()["revision"]
    assert rest_proj["project_name"] == "Historical Contract v1"
    assert rest_proj["project_type"] == "Historical Type Override"
    assert rest_proj["snippet"] == "Historical exact v1 snippet"
    assert rest_proj["readiness_score"] == 45
    assert rest_proj["readiness_classification"] == "Needs Clarification"
    assert rest_proj["unresolved_decisions"] == 2
    assert rest_proj["total_decisions"] == 5
    assert rest_proj["schema_version"] == 1
    assert rest_rev["snapshot_project_name"] == "Historical Contract v1"
    assert rest_rev["snapshot_project_type"] == "Historical Type Override"
    assert rest_rev["snapshot_snippet"] == "Historical exact v1 snippet"
    assert rest_rev["snapshot_readiness_score"] == 45
    assert rest_rev["snapshot_readiness_classification"] == "Needs Clarification"
    assert rest_rev["snapshot_unresolved_decisions"] == 2
    assert rest_rev["snapshot_total_decisions"] == 5
    assert rest_rev["snapshot_schema_version"] == 1

    # Draft approval also promotes exact stored draft snapshot metadata
    draft_s3 = PersistedProjectStatePayload.model_validate(
        _sample_state_payload(project_id="proj-meta-guard", overview_override="Draft 3")
    )
    draft3 = store.create_revision_draft(
        alice_user,
        "proj-meta-guard",
        base_project_version=4,
        base_state_hash=rest_proj["state_hash"],
        snapshot_schema_version=1,
        snapshot_state=draft_s3,
        snapshot_project_name="Draft 3 Historical Name",
    )
    store._revisions[draft3.id]["snapshot_readiness_score"] = 52
    store._revisions[draft3.id]["snapshot_readiness_classification"] = "Needs Clarification"
    approved3 = client.post(
        f"/api/projects/proj-meta-guard/revisions/{draft3.id}/approve",
        headers=headers_a,
        json={"expected_project_version": 4},
    )
    assert approved3.status_code == 200
    assert approved3.json()["project"]["project_name"] == "Draft 3 Historical Name"
    assert approved3.json()["project"]["readiness_score"] == 52
    assert approved3.json()["project"]["readiness_classification"] == "Needs Clarification"
