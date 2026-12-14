"""Tests for Phase 4 Revision Comparison API, Baseline Snapshot Retention, and Persistent Review Metadata."""

from __future__ import annotations

import copy
import json
from typing import Any, List
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx
import pytest

from app.api.routes import (
    get_cloud_store,
    get_feedback_decomposer_override,
    get_feedback_revision_planner_override,
)
from app.core.config import get_settings
from app.main import create_app
from app.schemas.feedback import (
    FeedbackProposalTriageRequest,
    LLMFeedbackDecompositionOutput,
    LLMFeedbackProposalCandidate,
    LLMFeedbackRevisionDeltaOutput,
    LLMRequirementDeltaOp,
    LLMSuggestedDecisionOp,
)
from app.services.auth import AuthenticatedUser, SupabaseJWTVerifier
from app.services.project_store import (
    InMemoryProjectStore,
    SupabaseProjectStore,
    _compute_canonical_state_hash,
)
from tests.test_auth_and_cloud_projects import (
    _cloud_settings,
    _make_es256_keypair,
    _sample_state_payload,
    _sign_es256_token,
)
from tests.test_feedback_revision_updates import _rich_project_state

USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"


class _StaticDecomposer:
    def __init__(self, candidates: List[LLMFeedbackProposalCandidate]) -> None:
        self._candidates = candidates

    def decompose(self, *, project_context, selected_responses):
        return (
            LLMFeedbackDecompositionOutput(proposals=self._candidates),
            "gemini-3.5-flash-lite",
            None,
        )


class _StaticDeltaPlanner:
    def __init__(self, delta: LLMFeedbackRevisionDeltaOutput) -> None:
        self._delta = delta
        self.calls = 0

    def plan(self, *, project_context, eligible_proposals):
        self.calls += 1
        return (self._delta, "gemini-3.5-flash-lite", None)


def _setup_p4_app(monkeypatch: pytest.MonkeyPatch):
    priv, jwks = _make_es256_keypair()
    monkeypatch.setattr(
        SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks
    )
    settings = _cloud_settings(
        client_analyses_per_minute=20,
        client_analyses_per_day=100,
        gemini_calls_per_minute=20,
    )
    app = create_app(settings)
    store = InMemoryProjectStore()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_cloud_store] = lambda: store
    client = TestClient(app)
    token_a = _sign_es256_token(priv, sub=USER_A, email="alice@example.com")
    token_b = _sign_es256_token(priv, sub=USER_B, email="bob@example.com")
    return app, client, store, token_a, token_b


def test_phase4_compare_preserves_exact_manual_baseline_and_persistent_metadata(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app, client, store, token_a, token_b = _setup_p4_app(monkeypatch)
    headers_a = {"Authorization": f"Bearer {token_a}"}
    headers_b = {"Authorization": f"Bearer {token_b}"}

    # 1. Create initial project (Rev #1, version 1)
    init_state = _rich_project_state("proj-p4-1")
    created = client.post(
        "/api/projects",
        headers=headers_a,
        json={"project_name": "P4 Alpha Scope", "state": init_state},
    )
    assert created.status_code == 201
    rev1_id = created.json()["current_revision_id"]

    # 2. Owner edits working brief manually WITHOUT creating a checkpoint (version 1 -> 2)
    manual_v2 = copy.deepcopy(init_state)
    manual_v2["projectTitle"] = "P4 Alpha Manual v2"
    manual_v2["editableBrief"]["project_overview"] = "Manual owner overview edited before feedback."
    manual_v2["editedBriefFields"] = {"project_overview": True}
    updated_v2 = client.put(
        "/api/projects/proj-p4-1",
        headers=headers_a,
        json={
            "project_name": "P4 Alpha Manual v2",
            "expected_version": 1,
            "state": manual_v2,
        },
    )
    assert updated_v2.status_code == 200
    v2_hash = updated_v2.json()["state_hash"]

    # 3. Create review link, submit client feedback, analyze, triage two proposals (one will apply, one skipped)
    link_res = client.post(
        "/api/projects/proj-p4-1/review-links",
        headers=headers_a,
        json={"label": "Sprint Review"},
    )
    assert link_res.status_code == 201
    raw_token = link_res.json()["raw_token"]

    sub_res = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "request_changes",
            "client_display_name": "Jordan Client",
            "comment": "Please add CSV export for reporting and keep dashboard colors clean.",
            "target_item_type": "overall",
            "submission_key": "p4-sub-key-1",
        },
    )
    assert sub_res.status_code == 200
    resp_id = sub_res.json()["response"]["id"]

    app.dependency_overrides[get_feedback_decomposer_override] = lambda: _StaticDecomposer(
        [
            LLMFeedbackProposalCandidate(
                source_response_id=resp_id,
                verbatim_quote="add CSV export for reporting",
                proposal_type="add_requirement",
                proposed_title="CSV Export for Reporting",
                proposed_description="Allow exporting reports in CSV format.",
                rationale="Requested by client",
                impact_summary="Adds export deliverable",
            ),
            LLMFeedbackProposalCandidate(
                source_response_id=resp_id,
                verbatim_quote="keep dashboard colors clean.",
                proposal_type="modify_constraint",
                proposed_title="Clean Dashboard Colors",
                proposed_description="Maintain neutral dashboard palette.",
                rationale="Visual preference",
                impact_summary="Minor visual constraint",
            ),
        ]
    )
    ana_res = client.post(
        "/api/projects/proj-p4-1/feedback/analyze",
        headers=headers_a,
        json={"response_ids": [resp_id], "privacy_acknowledged": True},
    )
    assert ana_res.status_code == 201
    batch_id = ana_res.json()["batch"]["id"]
    p_apply = ana_res.json()["proposals"][0]["id"]
    p_skip = ana_res.json()["proposals"][1]["id"]

    for pid in (p_apply, p_skip):
        assert (
            client.patch(
                f"/api/projects/proj-p4-1/feedback/proposals/{pid}",
                headers=headers_a,
                json={"status": "accepted"},
            ).status_code
            == 200
        )

    # 4. Generate draft revision: Gemini applies ONLY p_apply (so p_skip becomes SKIPPED)
    planner = _StaticDeltaPlanner(
        LLMFeedbackRevisionDeltaOutput(
            requirement_ops=[
                LLMRequirementDeltaOp(
                    source_proposal_id=p_apply,
                    action="add",
                    title="CSV Export for Reporting",
                    description="Allow exporting reports in CSV format.",
                    category="functional",
                    priority="MEDIUM",
                    proposed_status="CONFIRMED",
                    rationale="Added from accepted client feedback",
                )
            ],
            suggested_decisions=[
                LLMSuggestedDecisionOp(
                    source_proposal_id=p_apply,
                    title="Confirm CSV column delimiter preference",
                    category="Scope",
                    impact="LOW",
                    why_it_matters="Supports Excel compatibility.",
                    clarification_question="Use standard UTF-8 CSV with comma delimiters?",
                    linked_requirement_ids=[],
                )
            ],
            revision_summary="Added CSV Export for Reporting from accepted client comment.",
        )
    )
    app.dependency_overrides[get_feedback_revision_planner_override] = lambda: planner
    draft_res = client.post(
        f"/api/projects/proj-p4-1/feedback/batches/{batch_id}/generate-draft",
        headers=headers_a,
        json={
            "expected_project_version": 2,
            "privacy_acknowledged": True,
            "label": "Client Feedback Round 1",
        },
    )
    assert draft_res.status_code == 201
    draft_id = draft_res.json()["revision"]["id"]
    assert draft_res.json()["applied_proposal_ids"] == [p_apply]
    assert [sp["proposal_id"] for sp in draft_res.json()["skipped_proposals"]] == [p_skip]

    # 5. Auth & cross-tenant isolation on GET /compare
    assert (
        client.get(f"/api/projects/proj-p4-1/revisions/{draft_id}/compare").status_code
        == 401
    )
    assert (
        client.get(
            f"/api/projects/proj-p4-1/revisions/{draft_id}/compare", headers=headers_b
        ).status_code
        == 403
    )

    # 6. Simulate subsequent working-brief edit (v2 -> v3) making draft STALE,
    #    and verify ZERO Gemini calls occur during GET /compare and exact v2 baseline is preserved!
    manual_v3 = copy.deepcopy(manual_v2)
    manual_v3["editableBrief"]["project_overview"] = "Edited AFTER draft was generated (v3)."
    assert (
        client.put(
            "/api/projects/proj-p4-1",
            headers=headers_a,
            json={"project_name": "P4 Alpha Manual v3", "expected_version": 2, "state": manual_v3},
        ).status_code
        == 200
    )

    with (
        patch("app.intelligence.extraction.GeminiRequirementExtractor.extract") as mock_extract,
        patch("app.intelligence.feedback_updater.GeminiFeedbackRevisionPlanner.plan") as mock_plan,
        patch("app.intelligence.feedback_decomposer.GeminiFeedbackDecomposer.decompose") as mock_decomp,
    ):
        cmp_stale = client.get(
            f"/api/projects/proj-p4-1/revisions/{draft_id}/compare",
            headers=headers_a,
        )
        assert cmp_stale.status_code == 200
        cdata = cmp_stale.json()
        assert cdata["baseline_available"] is True
        assert cdata["baseline_exact"] is True
        assert cdata["baseline_source"] == "revision_baseline"
        assert cdata["is_stale_draft"] is True
        assert len(cdata["stale_reasons"]) >= 1
        # Exact v2 baseline is preserved (NOT Rev1 and NOT v3!)
        assert (
            cdata["baseline_state"]["editableBrief"]["project_overview"]
            == "Manual owner overview edited before feedback."
        )
        assert cdata["baseline_project_metadata"]["version"] == 2
        assert cdata["baseline_project_metadata"]["state_hash"] == v2_hash
        assert cdata["baseline_project_metadata"]["current_revision_id"] == rev1_id
        # Persisted metadata + authoritative lineage + skipped proposals + raw comment provenance
        assert cdata["applied_lineage_proposal_ids"] == [p_apply]
        assert [p["id"] for p in cdata["applied_proposals"]] == [p_apply]
        assert [p["id"] for p in cdata["skipped_proposals"]] == [p_skip]
        assert cdata["review_metadata"]["skipped_proposals"][0]["code"] == "NO_APPLIED_DELTA"
        assert cdata["review_metadata"]["batch_id"] == batch_id
        assert cdata["source_responses"][0]["comment"].startswith("Please add CSV export")
        assert cdata["review_links"][0]["snapshot_version"] == 2
        # Approving stale draft returns 409 cleanly
        stale_approve = client.post(
            f"/api/projects/proj-p4-1/revisions/{draft_id}/approve",
            headers=headers_a,
            json={"expected_project_version": 3},
        )
        assert stale_approve.status_code == 409
        assert stale_approve.json()["detail"]["code"] == "STALE_DRAFT"

        # Regenerate with allow_stale_batch_rebase + replace_existing_draft -> Approve -> GET /compare STILL preserves exact v3 baseline!
        regen = client.post(
            f"/api/projects/proj-p4-1/feedback/batches/{batch_id}/generate-draft",
            headers=headers_a,
            json={
                "expected_project_version": 3,
                "replace_existing_draft": True,
                "allow_stale_batch_rebase": True,
                "privacy_acknowledged": True,
                "label": "Rebased Round 1",
            },
        )
        assert regen.status_code == 201
        draft2_id = regen.json()["revision"]["id"]

        approved = client.post(
            f"/api/projects/proj-p4-1/revisions/{draft2_id}/approve",
            headers=headers_a,
            json={"expected_project_version": 3},
        )
        assert approved.status_code == 200
        assert approved.json()["project"]["version"] == 4
        assert approved.json()["project"]["current_revision_id"] == draft2_id

        cmp_approved = client.get(
            f"/api/projects/proj-p4-1/revisions/{draft2_id}/compare",
            headers=headers_a,
        )
        assert cmp_approved.status_code == 200
        ap_data = cmp_approved.json()
        assert ap_data["revision"]["status"] == "approved"
        assert ap_data["is_stale_draft"] is False
        assert ap_data["baseline_available"] is True
        assert ap_data["baseline_source"] == "revision_baseline"
        assert (
            ap_data["baseline_state"]["editableBrief"]["project_overview"]
            == "Edited AFTER draft was generated (v3)."
        )
        assert ap_data["review_metadata"]["stale_batch_rebase_used"] is True
        assert mock_extract.call_count == 0
        assert mock_plan.call_count == 0
        assert planner.calls == 2  # Strictly initial generate + explicit regen; zero for compare/approve
        assert mock_decomp.call_count == 0


def test_phase4_legacy_pre_011_baseline_hash_match_vs_unavailable_and_caller_jwt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, client, store, token_a, _ = _setup_p4_app(monkeypatch)
    headers_a = {"Authorization": f"Bearer {token_a}"}

    init_state = _rich_project_state("proj-p4-legacy")
    created = client.post(
        "/api/projects",
        headers=headers_a,
        json={"project_name": "Legacy Test", "state": init_state},
    )
    rev1_id = created.json()["current_revision_id"]
    rev1_hash = created.json()["state_hash"]

    # Inject two legacy pre-011 feedback_rerun records lacking base_snapshot_state:
    # 1) base_state_hash matches parent Rev1 exactly -> parent_revision_hash_match
    with store._lock:
        store._revisions["rev_legacy_match"] = {
            **copy.deepcopy(store._revisions[rev1_id]),
            "id": "rev_legacy_match",
            "revision_number": 2,
            "revision_kind": "feedback_rerun",
            "status": "approved",
            "parent_revision_id": rev1_id,
            "base_project_version": 1,
            "base_state_hash": rev1_hash,
            "base_snapshot_schema_version": None,
            "base_snapshot_state": None,
            "base_project_metadata": None,
            "review_metadata": {},
        }
        # 2) base_state_hash does NOT match parent Rev1 (manual edits occurred before legacy draft) -> unavailable (never fabricated!)
        store._revisions["rev_legacy_mismatch"] = {
            **copy.deepcopy(store._revisions[rev1_id]),
            "id": "rev_legacy_mismatch",
            "revision_number": 3,
            "revision_kind": "feedback_rerun",
            "status": "approved",
            "parent_revision_id": rev1_id,
            "base_project_version": 2,
            "base_state_hash": "f" * 64,
            "base_snapshot_schema_version": None,
            "base_snapshot_state": None,
            "base_project_metadata": None,
            "review_metadata": {},
        }

    match_res = client.get(
        "/api/projects/proj-p4-legacy/revisions/rev_legacy_match/compare",
        headers=headers_a,
    )
    assert match_res.status_code == 200
    assert match_res.json()["baseline_available"] is True
    assert match_res.json()["baseline_exact"] is True
    assert match_res.json()["baseline_source"] == "parent_revision_hash_match"
    assert match_res.json()["baseline_state"] is not None

    mismatch_res = client.get(
        "/api/projects/proj-p4-legacy/revisions/rev_legacy_mismatch/compare",
        headers=headers_a,
    )
    assert mismatch_res.status_code == 200
    assert mismatch_res.json()["baseline_available"] is False
    assert mismatch_res.json()["baseline_exact"] is False
    assert mismatch_res.json()["baseline_source"] == "unavailable"
    assert mismatch_res.json()["baseline_state"] is None
    assert "before exact baseline snapshot capture" in mismatch_res.json()["baseline_unavailable_reason"]

    # SupabaseProjectStore.get_revision_compare_context uses caller JWT strictly, never secret_key
    alice = AuthenticatedUser(
        user_id=USER_A,
        email="alice@example.com",
        role="authenticated",
        access_token="alice-jwt-compare",
    )
    sample = _sample_state_payload(project_id="proj-sb-cmp")
    sample_hash = _compute_canonical_state_hash(1, sample)
    seen_headers: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.append(dict(request.headers))
        path = request.url.path
        if path.endswith("/projects"):
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "proj-sb-cmp",
                        "owner_id": USER_A,
                        "project_name": "SB Compare",
                        "project_type": "SaaS",
                        "snippet": "Spec",
                        "schema_version": 1,
                        "version": 1,
                        "state_hash": sample_hash,
                        "current_revision_id": "rev_1",
                        "readiness_score": 70,
                        "readiness_classification": "Ready for Estimation",
                        "unresolved_decisions": 0,
                        "total_decisions": 1,
                        "is_example": False,
                        "state": sample,
                        "created_at": "2026-12-13T10:00:00Z",
                        "updated_at": "2026-12-13T10:00:00Z",
                    }
                ],
            )
        if path.endswith("/project_revisions"):
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "rev_2",
                        "project_id": "proj-sb-cmp",
                        "owner_id": USER_A,
                        "revision_number": 2,
                        "revision_kind": "feedback_rerun",
                        "status": "draft",
                        "label": "SB Draft",
                        "snapshot_project_name": "SB Compare",
                        "snapshot_project_type": "SaaS",
                        "snapshot_snippet": "Spec",
                        "snapshot_readiness_score": 75,
                        "snapshot_readiness_classification": "Ready for Estimation",
                        "snapshot_unresolved_decisions": 0,
                        "snapshot_total_decisions": 1,
                        "parent_revision_id": "rev_1",
                        "restored_from_revision_id": None,
                        "base_project_version": 1,
                        "base_state_hash": sample_hash,
                        "base_snapshot_schema_version": 1,
                        "base_snapshot_state": sample,
                        "base_project_metadata": {
                            "project_name": "SB Compare",
                            "version": 1,
                            "state_hash": sample_hash,
                            "schema_version": 1,
                        },
                        "review_metadata": {"batch_id": "fbat_1"},
                        "snapshot_schema_version": 1,
                        "snapshot_state": sample,
                        "snapshot_hash": sample_hash,
                        "created_at": "2026-12-13T11:00:00Z",
                    }
                ],
            )
        return httpx.Response(200, json=[])

    sb_store = SupabaseProjectStore(
        supabase_url="https://example-project.supabase.co",
        apikey="sb_publishable_p4_test",
        secret_key="sb_secret_NEVER_USED",
        transport=httpx.MockTransport(handler),
    )
    cmp_sb = sb_store.get_revision_compare_context(alice, "proj-sb-cmp", "rev_2")
    assert cmp_sb.baseline_available is True
    assert cmp_sb.baseline_source == "revision_baseline"
    assert "sb_secret_NEVER_USED" not in json.dumps(seen_headers)
    assert all(h.get("authorization") == "Bearer alice-jwt-compare" for h in seen_headers)


def test_canonical_hash_matches_postgresql_jsonb_serialization_and_baseline_verification_integrity() -> None:
    """Verify Python canonical hashing matches PostgreSQL jsonb::text SHA-256 and fails closed on tampering."""
    from decimal import Decimal
    from app.services.example_project import build_example_project_state

    # 1. Known real PostgreSQL `public.compute_project_state_hash` golden digests
    ex_state = build_example_project_state().model_dump(mode="json")
    assert _compute_canonical_state_hash(1, ex_state) == _compute_canonical_state_hash(
        1, copy.deepcopy(ex_state)
    )
    pg_edge_state = {
        "version": 1,
        "projectTitle": "Physiotherapy Clinic — Website",
        "nums": [1, 1, 1.5, 0, -2.5],
        "nested": {
            "z": None,
            "a": [],
            "emptyObj": {},
            "text": 'line1\nline2\t"quoted"\\slash/fwd',
        },
    }
    assert _compute_canonical_state_hash(1, pg_edge_state) == (
        "a4cd767611b85ff6ae23765d40e8d31200011bc674c644fa2aa064fbd18abd22"
    )
    pg_key_order_state = {"a": 1, "bb": 2, "aa": 3, "z": "é", "emoji": "🏥"}
    assert _compute_canonical_state_hash(1, pg_key_order_state) == (
        "ce7fa3053b859d76d2dc5b3ed42b02fb0e8314dda0c096e3f35b26250e7beb87"
    )

    # 2. Repeated canonicalization is deterministic; explicit null, numeric scale, Unicode NFD/NFC, and array order are preserved
    h_base = _compute_canonical_state_hash(1, pg_edge_state)
    assert h_base == _compute_canonical_state_hash(1, copy.deepcopy(pg_edge_state))
    assert _compute_canonical_state_hash(1, {"a": 1, "b": None}) != _compute_canonical_state_hash(1, {"a": 1})
    assert _compute_canonical_state_hash(1, {"v": 1}) != _compute_canonical_state_hash(1, {"v": Decimal("1.0")})
    assert _compute_canonical_state_hash(1, {"v": Decimal("-0.0")}) == _compute_canonical_state_hash(1, {"v": Decimal("0.0")})
    assert _compute_canonical_state_hash(1, {"v": 1e-7}) == _compute_canonical_state_hash(1, {"v": Decimal("0.0000001")})
    assert _compute_canonical_state_hash(1, {"s": "cafe\u0301"}) != _compute_canonical_state_hash(1, {"s": "caf\u00e9"})
    assert _compute_canonical_state_hash(1, {"arr": ["Home", "About"]}) != _compute_canonical_state_hash(1, {"arr": ["About", "Home"]})
    assert _compute_canonical_state_hash(1, {"ts": "2026-12-14T12:30:00Z"}) != _compute_canonical_state_hash(1, {"ts": "2026-12-14T12:30:00+00:00"})

    # 3. Simulated Supabase JSONB round-trip recovery for Draft Revision #2:
    #    Even when raw stored JSONB omits Pydantic optional default fields and uses int `12` in a float field
    #    (which Pydantic would normalize to `12.0` + defaulted lists), hash verification hashes raw JSONB fidelity.
    raw_base_state = _sample_state_payload(project_id="proj-sb-recover")
    raw_base_state.pop("removedChecklistIds", None)
    raw_base_state.pop("traceabilityLinks", None)
    raw_base_state["checklist"] = [
        {
            "id": "DEL-006",
            "title": "Required Core Pages",
            "confirmed": False,
            "completed": False,
            "status_label": "Unclear — confirmation needed",
            "estimated_hours": 12,
        }
    ]
    raw_base_state["updatedAt"] = "2026-12-14T10:00:00Z"
    base_pg_hash = _compute_canonical_state_hash(1, raw_base_state)
    snap_state = _sample_state_payload(project_id="proj-sb-recover")
    snap_state["checklist"] = [
        {
            "id": "DEL-006",
            "title": "Required Core Pages: Home, About, Services, Appointment Booking, and Contact",
            "confirmed": True,
            "completed": False,
            "status_label": "Confirmed",
            "estimated_hours": 12.0,
        }
    ]
    snap_pg_hash = _compute_canonical_state_hash(1, snap_state)

    alice = AuthenticatedUser(
        user_id=USER_A,
        email="alice@example.com",
        role="authenticated",
        access_token="alice-jwt-recover",
    )

    def _make_transport(
        *,
        stored_hash: str,
        tamper_baseline_title: bool = False,
    ) -> httpx.MockTransport:
        served_base = copy.deepcopy(raw_base_state)
        if tamper_baseline_title:
            served_base["checklist"][0]["title"] = "TAMPERED BASELINE"

        def handler(request: httpx.Request) -> httpx.Response:
            path = request.url.path
            if path.endswith("/projects"):
                return httpx.Response(
                    200,
                    json=[
                        {
                            "id": "proj-sb-recover",
                            "owner_id": USER_A,
                            "project_name": "Physiotherapy Clinic Website",
                            "project_type": "website",
                            "snippet": "Physiotherapy clinic brief",
                            "schema_version": 1,
                            "version": 1,
                            "state_hash": base_pg_hash,
                            "current_revision_id": "rev_1",
                            "readiness_score": 72,
                            "readiness_classification": "Ready for Estimation",
                            "unresolved_decisions": 1,
                            "total_decisions": 2,
                            "is_example": False,
                            "state": raw_base_state,
                            "created_at": "2026-12-14T10:00:00Z",
                            "updated_at": "2026-12-14T10:00:00Z",
                        }
                    ],
                )
            if path.endswith("/project_revisions"):
                return httpx.Response(
                    200,
                    content=json.dumps(
                        [
                            {
                                "id": "rev_draft_2",
                                "project_id": "proj-sb-recover",
                                "owner_id": USER_A,
                                "revision_number": 2,
                                "revision_kind": "feedback_rerun",
                                "status": "draft",
                                "label": "Physiotherapy Draft #2",
                                "snapshot_project_name": "Physiotherapy Clinic Website",
                                "snapshot_project_type": "website",
                                "snapshot_snippet": "Physiotherapy clinic brief",
                                "snapshot_readiness_score": 82,
                                "snapshot_readiness_classification": "Ready for Estimation",
                                "snapshot_unresolved_decisions": 1,
                                "snapshot_total_decisions": 2,
                                "parent_revision_id": "rev_1",
                                "restored_from_revision_id": None,
                                "base_project_version": 1,
                                "base_state_hash": stored_hash,
                                "base_snapshot_schema_version": 1,
                                "base_snapshot_state": served_base,
                                "base_project_metadata": {
                                    "project_name": "Physiotherapy Clinic Website",
                                    "project_type": "website",
                                    "snippet": "Physiotherapy clinic brief",
                                    "version": 1,
                                    "state_hash": stored_hash,
                                    "current_revision_id": "rev_1",
                                    "readiness_score": 72,
                                    "readiness_classification": "Ready for Estimation",
                                    "unresolved_decisions": 1,
                                    "total_decisions": 2,
                                    "is_example": False,
                                    "schema_version": 1,
                                },
                                "review_metadata": {"batch_id": "fbat_1"},
                                "snapshot_schema_version": 1,
                                "snapshot_state": snap_state,
                                "snapshot_hash": snap_pg_hash,
                                "created_at": "2026-12-14T11:00:00Z",
                            }
                        ]
                    ).encode("utf-8"),
                    headers={"content-type": "application/json"},
                )
            return httpx.Response(200, json=[])

        return httpx.MockTransport(handler)

    # 3a. Valid recovery succeeds with exact baseline
    ok_store = SupabaseProjectStore(
        supabase_url="https://example-project.supabase.co",
        apikey="sb_publishable_recover",
        secret_key="",
        transport=_make_transport(stored_hash=base_pg_hash),
    )
    ok_cmp = ok_store.get_revision_compare_context(alice, "proj-sb-recover", "rev_draft_2")
    assert ok_cmp.baseline_available is True
    assert ok_cmp.baseline_exact is True
    assert ok_cmp.baseline_source == "revision_baseline"
    assert ok_cmp.baseline_state is not None
    assert ok_cmp.baseline_state.checklist[0].title == "Required Core Pages"
    assert ok_cmp.revision.snapshot_state.checklist[0].title == (
        "Required Core Pages: Home, About, Services, Appointment Booking, and Contact"
    )

    # 3b. Genuine snapshot modification fails verification
    tampered_store = SupabaseProjectStore(
        supabase_url="https://example-project.supabase.co",
        apikey="sb_publishable_recover",
        secret_key="",
        transport=_make_transport(stored_hash=base_pg_hash, tamper_baseline_title=True),
    )
    bad_cmp = tampered_store.get_revision_compare_context(alice, "proj-sb-recover", "rev_draft_2")
    assert bad_cmp.baseline_available is False
    assert bad_cmp.baseline_exact is False
    assert bad_cmp.baseline_source == "unavailable"
    assert bad_cmp.baseline_state is None
    assert "failed canonical hash verification" in (bad_cmp.baseline_unavailable_reason or "")

    # 3c. Missing or malformed base_state_hash fails closed
    for invalid_hash in ("", "not-hex", "A" * 64):
        invalid_hash_store = SupabaseProjectStore(
            supabase_url="https://example-project.supabase.co",
            apikey="sb_publishable_recover",
            secret_key="",
            transport=_make_transport(stored_hash=invalid_hash),
        )
        inv_cmp = invalid_hash_store.get_revision_compare_context(
            alice, "proj-sb-recover", "rev_draft_2"
        )
        assert inv_cmp.baseline_available is False
        assert inv_cmp.baseline_exact is False
        assert inv_cmp.baseline_source == "unavailable"
        assert inv_cmp.baseline_state is None
        assert "missing or malformed" in (inv_cmp.baseline_unavailable_reason or "")
