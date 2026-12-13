"""Tests for Client Review Links & Persistent Cloud Collaboration security, snapshots, and RPCs."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import logging

from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
import httpx

from app.api.routes import get_cloud_store
import app.api.routes as api_routes
from app.core.config import Settings, get_settings
from app.main import create_app
from app.services.auth import SupabaseJWTVerifier
from app.services.project_store import InMemoryProjectStore, SupabaseProjectStore
from app.services.quota_store import InMemoryQuotaStore
from app.services.review_links import hash_review_token
from tests.test_auth_and_cloud_projects import (
    _make_es256_keypair,
    _cloud_settings,
    _sample_state_payload,
    _sign_es256_token,
)

USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"


def _setup_client(
    monkeypatch,
    store: InMemoryProjectStore | None = None,
    settings_override: Settings | None = None,
):
    priv_key, jwks_doc = _make_es256_keypair()
    settings = settings_override or _cloud_settings()
    active_store = store or InMemoryProjectStore()
    active_quota = InMemoryQuotaStore()

    monkeypatch.setattr(
        SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks_doc
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_cloud_store] = lambda: active_store
    monkeypatch.setattr(api_routes, "get_quota_store", lambda _s: active_quota)
    client = TestClient(app)
    return client, active_store, priv_key, settings


def _seed_rich_project(client: TestClient, priv_key, project_id: str = "proj-collab-1") -> str:
    token = _sign_es256_token(priv_key, sub=USER_A, email="alice@example.com")
    state = _sample_state_payload(project_id=project_id)
    state["decisionLedger"] = [
        {
            "id": "DEC-001",
            "projectId": project_id,
            "title": "Stripe Deposit Policy",
            "category": "Payments",
            "impact": "HIGH",
            "status": "Awaiting Client",
            "whyItMatters": "Determines refund automation.",
            "evidenceQuote": "Online booking",
            "evidenceVerified": True,
            "linkedRequirementIds": ["REQ-001"],
            "linkedQuestionId": None,
            "linkedMissingDecisionId": None,
            "linkedContradictionId": None,
            "clarificationQuestion": "Allow 24-hour refund window?",
            "clientResponse": "",
            "decisionSummary": "Clarification sent",
            "owner": "Client PO",
            "notes": "SECRET_INTERNAL_OWNER_NOTE_DO_NOT_SHARE",
            "aiSuggestedOptions": ["INTERNAL_AI_SUGGESTION_SECRET"],
            "needsReapproval": True,
            "internalReviewAcknowledged": True,
            "createdAt": "2026-04-02T10:00:00Z",
            "updatedAt": "2026-04-02T10:00:00Z",
            "confirmedAt": None,
            "history": [{"id": "evt1", "timestamp": "2026-04-02T10:00:00Z", "actor": "system", "action": "SECRET_HISTORY_EVENT", "fromStatus": None, "toStatus": "Awaiting Client", "note": "Private history"}],
        }
    ]
    res = client.post(
        "/api/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"project_name": "Clinic Booking Collab", "expected_version": None, "state": state},
    )
    assert res.status_code == 201
    return token


def test_review_link_auth_hash_only_and_allowlist_privacy(monkeypatch, caplog) -> None:
    client, store, priv_key, _ = _setup_client(monkeypatch)
    token_alice = _seed_rich_project(client, priv_key)
    token_bob = _sign_es256_token(priv_key, sub=USER_B, email="bob@example.com")

    # 1. Unauthenticated / non-owner denied cleanly
    unauth = client.post("/api/projects/proj-collab-1/review-links", json={})
    assert unauth.status_code == 401

    bob_create = client.post(
        "/api/projects/proj-collab-1/review-links",
        headers={"Authorization": f"Bearer {token_bob}"},
        json={},
    )
    assert bob_create.status_code == 403

    # 2. Owner creates review link -> raw token returned once, NEVER stored or logged
    with caplog.at_level(logging.INFO):
        create_res = client.post(
            "/api/projects/proj-collab-1/review-links",
            headers={"Authorization": f"Bearer {token_alice}"},
            json={"review_instructions": "Please check checkout and DEC-001."},
        )
    assert create_res.status_code == 201
    created = create_res.json()
    raw_token = created["raw_token"]
    assert len(raw_token) >= 32
    assert created["share_fragment_path"] == f"/review#token={raw_token}"
    review_id = created["review_link"]["id"]

    # Store holds SHA-256 hash only, never raw_token
    stored_row = store._review_links[review_id]
    assert stored_row["token_hash"] == hash_review_token(raw_token)
    assert stored_row["token_hash"] != raw_token
    assert raw_token not in caplog.text

    # Owner list NEVER re-exposes raw_token or token_hash
    list_res = client.get(
        "/api/projects/proj-collab-1/review-links",
        headers={"Authorization": f"Bearer {token_alice}"},
    )
    assert list_res.status_code == 200
    assert raw_token not in list_res.text
    assert stored_row["token_hash"] not in list_res.text

    # 3. Public inspect returns security headers & excludes ALL private/internal fields
    inspect_res = client.post(
        "/api/public/reviews/inspect",
        json={"token": raw_token},
    )
    assert inspect_res.status_code == 200
    assert inspect_res.headers.get("cache-control") == "no-store"
    assert inspect_res.headers.get("referrer-policy") == "no-referrer"
    assert inspect_res.headers.get("x-robots-tag") == "noindex, nofollow"

    body_text = inspect_res.text
    assert "SECRET_INTERNAL_OWNER_NOTE_DO_NOT_SHARE" not in body_text
    assert "INTERNAL_AI_SUGGESTION_SECRET" not in body_text
    assert "SECRET_HISTORY_EVENT" not in body_text
    assert "needsReapproval" not in body_text
    assert "alice@example.com" not in body_text
    assert USER_A not in body_text
    assert raw_token not in body_text

    inspect_json = inspect_res.json()
    assert inspect_json["snapshot_version"] == 1
    assert inspect_json["snapshot_is_latest"] is True


def test_review_snapshot_immutability_expiry_revocation_and_ledger_guardrails(monkeypatch) -> None:
    client, store, priv_key, _ = _setup_client(monkeypatch)
    token_alice = _seed_rich_project(client, priv_key)

    create_res = client.post(
        "/api/projects/proj-collab-1/review-links",
        headers={"Authorization": f"Bearer {token_alice}"},
        json={"expires_in_days": 14},
    )
    assert create_res.status_code == 201
    created = create_res.json()
    raw_token_v1 = created["raw_token"]
    review_id_v1 = created["review_link"]["id"]
    hash_v1 = created["review_link"]["snapshot_hash"]

    # Owner updates project afterwards -> version becomes 2
    updated_state = _sample_state_payload(project_id="proj-collab-1")
    updated_state["editableBrief"]["project_overview"] = "REVISED OVERVIEW V2"
    upd = client.put(
        "/api/projects/proj-collab-1",
        headers={"Authorization": f"Bearer {token_alice}"},
        json={"project_name": "Clinic Booking Collab V2", "expected_version": 1, "state": updated_state},
    )
    assert upd.status_code == 200
    assert upd.json()["version"] == 2

    # Old link still shows exact frozen v1 snapshot + flags snapshot_is_latest = False
    inspect_v1 = client.post("/api/public/reviews/inspect", json={"token": raw_token_v1})
    assert inspect_v1.status_code == 200
    assert inspect_v1.json()["snapshot_version"] == 1
    assert inspect_v1.json()["snapshot_hash"] == hash_v1
    assert inspect_v1.json()["snapshot_is_latest"] is False
    assert inspect_v1.json()["snapshot_payload"]["project_overview"] != "REVISED OVERVIEW V2"

    # Client change request requires explanation; approve_scope succeeds cleanly without auto-confirming decisions
    bad_req = client.post(
        "/api/public/reviews/respond",
        json={"token": raw_token_v1, "response_type": "request_changes", "comment": "x"},
    )
    assert bad_req.status_code == 422

    approve_res = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token_v1,
            "response_type": "approve_scope",
            "client_display_name": "Dr. Priya",
            "comment": "Looks great for v1",
            "submission_key": "sub-key-1",
        },
    )
    assert approve_res.status_code == 200
    assert approve_res.json()["duplicate"] is False
    assert approve_res.json()["review_status"] == "approved"

    # Duplicate submission replay deduplicates
    dup_res = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token_v1,
            "response_type": "approve_scope",
            "client_display_name": "Dr. Priya",
            "comment": "Looks great for v1",
            "submission_key": "sub-key-1",
        },
    )
    assert dup_res.status_code == 200
    assert dup_res.json()["duplicate"] is True

    # Project state remains untouched (overall scope approval NEVER auto-confirms Decision Ledger entries)
    proj_after = client.get(
        "/api/projects/proj-collab-1",
        headers={"Authorization": f"Bearer {token_alice}"},
    ).json()
    assert proj_after["version"] == 2

    # Revoke explicitly via owner POST endpoint -> public lookup returns generic REVIEW_UNAVAILABLE
    revoke_res = client.post(
        f"/api/projects/proj-collab-1/review-links/{review_id_v1}/revoke",
        headers={"Authorization": f"Bearer {token_alice}"},
    )
    assert revoke_res.status_code == 200
    assert revoke_res.json()["effective_status"] == "revoked"

    old_after_revoke = client.post("/api/public/reviews/inspect", json={"token": raw_token_v1})
    assert old_after_revoke.status_code == 404
    assert old_after_revoke.json()["detail"]["code"] == "REVIEW_UNAVAILABLE"

    # Replacement link also revokes prior active links cleanly
    replace_res = client.post(
        "/api/projects/proj-collab-1/review-links",
        headers={"Authorization": f"Bearer {token_alice}"},
        json={"revoke_existing_active": True},
    )
    assert replace_res.status_code == 201
    raw_token_v2 = replace_res.json()["raw_token"]

    # Expired link returns identical generic 404 REVIEW_UNAVAILABLE (anti-enumeration)
    v2_id = replace_res.json()["review_link"]["id"]
    store._review_links[v2_id]["expires_at"] = (
        datetime.now(timezone.utc) - timedelta(minutes=5)
    ).isoformat()
    expired_res = client.post("/api/public/reviews/inspect", json={"token": raw_token_v2})
    assert expired_res.status_code == 404
    assert expired_res.json()["detail"]["code"] == "REVIEW_UNAVAILABLE"

    invalid_res = client.post(
        "/api/public/reviews/inspect",
        json={"token": "completely_nonexistent_token_123456"},
    )
    assert invalid_res.status_code == 404
    assert invalid_res.json()["detail"]["code"] == "REVIEW_UNAVAILABLE"


def test_public_review_rate_limit_turnstile_and_postgrest_anon_rpc_headers(monkeypatch) -> None:
    settings = _cloud_settings().model_copy(
        update={
            "public_review_reads_per_minute": 2,
            "public_review_writes_per_minute": 1,
            "turnstile_enabled": True,
            "turnstile_secret_key": "test-secret-key",
        }
    )
    client, store, priv_key, _ = _setup_client(monkeypatch, settings_override=settings)
    token_alice = _seed_rich_project(client, priv_key)
    raw_token = client.post(
        "/api/projects/proj-collab-1/review-links",
        headers={"Authorization": f"Bearer {token_alice}"},
        json={},
    ).json()["raw_token"]

    # Turnstile required when enabled
    no_ts = client.post(
        "/api/public/reviews/respond",
        json={"token": raw_token, "response_type": "approve_scope"},
    )
    assert no_ts.status_code == 403
    assert no_ts.json()["detail"]["code"] == "TURNSTILE_TOKEN_MISSING"

    # Rate limit triggers cleanly after configured threshold
    r1 = client.post("/api/public/reviews/inspect", json={"token": raw_token})
    r2 = client.post("/api/public/reviews/inspect", json={"token": raw_token})
    r3 = client.post("/api/public/reviews/inspect", json={"token": raw_token})
    assert r1.status_code == 200
    assert r2.status_code == 200
    assert r3.status_code == 429
    assert "retry-after" in {k.lower() for k in r3.headers.keys()}

    # SupabaseProjectStore calls PostgREST RPC with apikey only (NO Authorization: Bearer <publishable> and NO service_role)
    captured_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        return httpx.Response(200, json={"ok": False, "code": "REVIEW_UNAVAILABLE"})

    sb_store = SupabaseProjectStore(
        supabase_url="https://example.supabase.co",
        apikey="sb_publishable_test_key",
        transport=httpx.MockTransport(handler),
    )
    try:
        sb_store.get_public_review("a" * 64)
    except Exception:
        pass
    assert len(captured_requests) == 1
    req = captured_requests[0]
    assert req.url.path.endswith("/rest/v1/rpc/get_public_client_review")
    assert req.headers.get("apikey") == "sb_publishable_test_key"
    assert "authorization" not in {k.lower() for k in req.headers.keys()}


def test_public_review_request_body_size_limit(monkeypatch) -> None:
    client, _store, priv_key, settings = _setup_client(monkeypatch)
    oversized_comment = "A" * (settings.max_request_body_bytes + 500)
    oversized_res = client.post(
        "/api/public/reviews/respond",
        json={
            "token": "oversized_test_token_1234567890",
            "response_type": "comment",
            "comment": oversized_comment,
        },
    )
    assert oversized_res.status_code == 413
    assert oversized_res.json()["detail"]["code"] == "PAYLOAD_TOO_LARGE"


def test_adversarial_idempotency_mismatch_concurrency_owner_forgery_and_proxy_ip(
    monkeypatch,
) -> None:
    client, store, priv_key, _ = _setup_client(monkeypatch)
    token_alice = _seed_rich_project(client, priv_key)
    token_bob = _sign_es256_token(priv_key, sub=USER_B, email="bob@example.com")

    created = client.post(
        "/api/projects/proj-collab-1/review-links",
        headers={"Authorization": f"Bearer {token_alice}"},
        json={},
    ).json()
    raw_token = created["raw_token"]
    review_id = created["review_link"]["id"]

    # 1. Cross-user owner forgery attempts blocked with 403/404
    assert (
        client.get(
            "/api/projects/proj-collab-1/review-links",
            headers={"Authorization": f"Bearer {token_bob}"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/projects/proj-collab-1/review-links/{review_id}/revoke",
            headers={"Authorization": f"Bearer {token_bob}"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/projects/nonexistent-proj/review-links",
            headers={"Authorization": f"Bearer {token_alice}"},
            json={},
        ).status_code
        == 404
    )

    # 2. Oversized included_requirement_ids (> 500) rejected cleanly
    assert (
        client.post(
            "/api/projects/proj-collab-1/review-links",
            headers={"Authorization": f"Bearer {token_alice}"},
            json={"included_requirement_ids": [f"REQ-{i}" for i in range(505)]},
        ).status_code
        == 422
    )

    # 3. Concurrent identical submission_key writes produce 1 non-duplicate + rest duplicate receipts cleanly
    def submit_once():
        return client.post(
            "/api/public/reviews/respond",
            json={
                "token": raw_token,
                "response_type": "approve_scope",
                "client_display_name": "Priya",
                "comment": "Concurrent approval check",
                "submission_key": "sub-race-key-1",
            },
        )

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = [f.result() for f in [pool.submit(submit_once) for _ in range(4)]]

    assert all(r.status_code == 200 for r in results)
    assert sum(1 for r in results if r.json()["duplicate"] is False) == 1
    assert len(store._review_responses) == 1

    # 4. Same submission_key + altered payload rejected with 409 IDEMPOTENCY_KEY_MISMATCH
    mismatch = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "request_changes",
            "client_display_name": "Priya",
            "comment": "Altered replay attack!",
            "submission_key": "sub-race-key-1",
        },
    )
    assert mismatch.status_code == 409
    assert mismatch.json()["detail"]["code"] == "IDEMPOTENCY_KEY_MISMATCH"
    assert len(store._review_responses) == 1
    assert store._review_responses[0]["response_type"] == "approve_scope"

    # 5. Cross-user attempt by Bob to mark Alice's client response as applied fails 403
    resp_id = store._review_responses[0]["id"]
    assert (
        client.post(
            f"/api/projects/proj-collab-1/review-links/{review_id}/responses/{resp_id}/applied",
            headers={"Authorization": f"Bearer {token_bob}"},
        ).status_code
        == 403
    )

    # 6. Repeated distinct submissions append history; revoking mid-session blocks next submission
    second = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "request_changes",
            "client_display_name": "Priya",
            "comment": "Please adjust milestone 1 wording.",
            "submission_key": "sub-change-key-2",
        },
    )
    assert second.status_code == 200
    assert len(store._review_responses) == 2

    client.post(
        f"/api/projects/proj-collab-1/review-links/{review_id}/revoke",
        headers={"Authorization": f"Bearer {token_alice}"},
    )
    after_revoke = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "comment",
            "comment": "Should fail after revoke.",
        },
    )
    assert after_revoke.status_code == 404
    assert after_revoke.json()["detail"]["code"] == "REVIEW_UNAVAILABLE"

    # 7. Proxy header spoofing check (trust_proxy_headers=True rejects X-Forwarded-For without CF-Connecting-IP)
    proxy_settings = _cloud_settings().model_copy(update={"trust_proxy_headers": True})
    proxy_client, _ps, _pk, _ = _setup_client(monkeypatch, settings_override=proxy_settings)
    spoof_res = proxy_client.post(
        "/api/public/reviews/inspect",
        headers={"X-Forwarded-For": "1.2.3.4"},
        json={"token": "any_valid_length_token_123456"},
    )
    assert spoof_res.status_code == 400
    assert spoof_res.json()["detail"]["code"] == "UNTRUSTED_CLIENT_IP"


def test_public_review_turnstile_full_security_and_retry_idempotency(monkeypatch) -> None:
    import app.services.turnstile as turnstile_mod

    settings = _cloud_settings().model_copy(
        update={
            "turnstile_enabled": True,
            "turnstile_secret_key": "test-cf-secret-key",
            "turnstile_allowed_hostnames": "brief-ready-indol.vercel.app,localhost",
            "turnstile_expected_action": "briefready_analyze",
            "turnstile_review_action": "briefready_review",
            "public_review_reads_per_minute": 30,
            "public_review_writes_per_minute": 30,
        }
    )
    client, store, priv_key, _ = _setup_client(monkeypatch, settings_override=settings)
    token_alice = _seed_rich_project(client, priv_key)
    token_bob = _sign_es256_token(priv_key, sub=USER_B, email="bob@example.com")

    # Owner preview matches allowlist & excludes private notes/AI/history without storing a link
    preview_res = client.post(
        "/api/projects/proj-collab-1/review-links/preview",
        headers={"Authorization": f"Bearer {token_alice}"},
        json={"review_instructions": "Preview instruction check."},
    )
    assert preview_res.status_code == 200
    preview_data = preview_res.json()
    assert preview_data["snapshot_payload"]["review_instructions"] == "Preview instruction check."
    assert "SECRET_INTERNAL_OWNER_NOTE_DO_NOT_SHARE" not in preview_res.text
    assert "INTERNAL_AI_SUGGESTION_SECRET" not in preview_res.text
    assert len(store._review_links) == 0

    bob_preview = client.post(
        "/api/projects/proj-collab-1/review-links/preview",
        headers={"Authorization": f"Bearer {token_bob}"},
        json={},
    )
    assert bob_preview.status_code == 403

    created = client.post(
        "/api/projects/proj-collab-1/review-links",
        headers={"Authorization": f"Bearer {token_alice}"},
        json={"review_instructions": "Preview instruction check."},
    ).json()
    assert created["review_link"]["snapshot_hash"] == preview_data["snapshot_hash"]
    raw_token = created["raw_token"]

    def _siteverify_handler(request: httpx.Request) -> httpx.Response:
        from urllib.parse import parse_qs

        form = parse_qs(request.content.decode("utf-8"))
        tok = (form.get("response") or [""])[0]
        if tok == "tok-network-down":
            raise httpx.ReadTimeout("Cloudflare Siteverify timeout")
        if tok == "tok-invalid":
            return httpx.Response(
                200, json={"success": False, "error-codes": ["invalid-input-response"]}
            )
        if tok == "tok-wrong-host":
            return httpx.Response(
                200,
                json={
                    "success": True,
                    "hostname": "attacker.example.com",
                    "action": "briefready_review",
                },
            )
        if tok == "tok-wrong-action":
            return httpx.Response(
                200,
                json={
                    "success": True,
                    "hostname": "brief-ready-indol.vercel.app",
                    "action": "briefready_analyze",
                },
            )
        return httpx.Response(
            200,
            json={
                "success": True,
                "hostname": "brief-ready-indol.vercel.app",
                "action": "briefready_review",
            },
        )

    real_httpx_client = httpx.Client

    class _MockHttpxClient:
        def __init__(self, *args, **kwargs):
            self._inner = real_httpx_client(transport=httpx.MockTransport(_siteverify_handler))

        def __enter__(self):
            return self._inner

        def __exit__(self, *args):
            self._inner.close()

    monkeypatch.setattr(turnstile_mod.httpx, "Client", _MockHttpxClient)

    # 1. Public inspect succeeds WITHOUT Turnstile even when Turnstile is enabled
    inspect_ok = client.post("/api/public/reviews/inspect", json={"token": raw_token})
    assert inspect_ok.status_code == 200

    # 2. Valid review token (action=briefready_review + allowed host) succeeds
    valid_res = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "comment",
            "client_display_name": "Priya",
            "comment": "Approved Phase 1 booking details.",
            "submission_key": "sub-valid-1",
            "turnstile_token": "tok-good-1",
        },
    )
    assert valid_res.status_code == 200
    assert valid_res.json()["duplicate"] is False
    assert len(store._review_responses) == 1

    # 3. Same Turnstile token cannot be replayed
    replay_res = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "comment",
            "comment": "Attempt replay",
            "submission_key": "sub-replay-1",
            "turnstile_token": "tok-good-1",
        },
    )
    assert replay_res.status_code == 403
    assert replay_res.json()["detail"]["code"] == "TURNSTILE_TOKEN_EXPIRED"
    assert len(store._review_responses) == 1

    # 4. Wrong action (briefready_analyze) rejected on public review endpoint
    wrong_action = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "comment",
            "comment": "Wrong action test",
            "submission_key": "sub-retry-flow",
            "turnstile_token": "tok-wrong-action",
        },
    )
    assert wrong_action.status_code == 403
    assert wrong_action.json()["detail"]["code"] == "TURNSTILE_ACTION_MISMATCH"
    assert len(store._review_responses) == 1

    # 5. Wrong hostname rejected
    wrong_host = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "comment",
            "comment": "Wrong host test",
            "submission_key": "sub-retry-flow",
            "turnstile_token": "tok-wrong-host",
        },
    )
    assert wrong_host.status_code == 403
    assert wrong_host.json()["detail"]["code"] == "TURNSTILE_HOSTNAME_MISMATCH"
    assert len(store._review_responses) == 1

    # 6. Invalid & missing tokens rejected without creating records
    bad_tok = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "comment",
            "comment": "Invalid token test",
            "submission_key": "sub-retry-flow",
            "turnstile_token": "tok-invalid",
        },
    )
    assert bad_tok.status_code == 403
    assert bad_tok.json()["detail"]["code"] == "TURNSTILE_TOKEN_INVALID"

    miss_tok = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "comment",
            "comment": "Missing token test",
            "submission_key": "sub-retry-flow",
        },
    )
    assert miss_tok.status_code == 403
    assert miss_tok.json()["detail"]["code"] == "TURNSTILE_TOKEN_MISSING"

    # 7. Siteverify timeout/network error fails closed with 503
    net_down = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "comment",
            "comment": "Siteverify timeout test",
            "submission_key": "sub-retry-flow",
            "turnstile_token": "tok-network-down",
        },
    )
    assert net_down.status_code == 503
    assert net_down.json()["detail"]["code"] == "TURNSTILE_UNAVAILABLE"
    assert len(store._review_responses) == 1

    # 8. Safe retry with fresh valid Turnstile token + SAME submission_key succeeds once & deduplicates repeats
    retry_ok = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "request_changes",
            "client_display_name": "Priya",
            "comment": "Please clarify sprint 2 deliverable.",
            "submission_key": "sub-retry-flow",
            "turnstile_token": "tok-good-2",
        },
    )
    assert retry_ok.status_code == 200
    assert retry_ok.json()["duplicate"] is False
    assert len(store._review_responses) == 2

    retry_dup = client.post(
        "/api/public/reviews/respond",
        json={
            "token": raw_token,
            "response_type": "request_changes",
            "client_display_name": "Priya",
            "comment": "Please clarify sprint 2 deliverable.",
            "submission_key": "sub-retry-flow",
            "turnstile_token": "tok-good-3",
        },
    )
    assert retry_dup.status_code == 200
    assert retry_dup.json()["duplicate"] is True
    assert len(store._review_responses) == 2

    # 9. Production mode fails closed when Turnstile is disabled OR Redis is unavailable
    prod_no_ts = _cloud_settings().model_copy(
        update={
            "app_env": "production",
            "turnstile_enabled": False,
            "upstash_redis_rest_url": "https://example.upstash.io",
            "upstash_redis_rest_token": "upstash-token",
            "rate_limit_hmac_secret": "prod-hmac-secret-0123456789abcdef012345",
            "admin_usage_token": "prod-admin-token-0123456789abcdef01234",
            "allowed_hosts": "testserver",
        }
    )
    prod_client, _pstore, _ppk, _ = _setup_client(monkeypatch, settings_override=prod_no_ts)
    # Restore real get_quota_store outage check when Redis is missing in production
    prod_no_redis = prod_no_ts.model_copy(
        update={
            "turnstile_enabled": True,
            "turnstile_secret_key": "prod-secret",
            "turnstile_allowed_hostnames": "brief-ready-indol.vercel.app",
            "upstash_redis_rest_url": "",
            "upstash_redis_rest_token": "",
        }
    )
    monkeypatch.undo()
    priv_key2, jwks2 = _make_es256_keypair()
    monkeypatch.setattr(SupabaseJWTVerifier, "_fetch_jwks", lambda self, force_refresh=False: jwks2)
    app_no_redis = create_app(prod_no_redis)
    app_no_redis.dependency_overrides[get_settings] = lambda: prod_no_redis
    app_no_redis.dependency_overrides[get_cloud_store] = lambda: store
    fail_redis_res = TestClient(app_no_redis).post(
        "/api/public/reviews/respond",
        headers={"CF-Connecting-IP": "198.51.100.10"},
        json={
            "token": raw_token,
            "response_type": "comment",
            "comment": "Should fail closed on missing Redis",
            "turnstile_token": "tok-good-4",
        },
    )
    assert fail_redis_res.status_code == 503
    assert fail_redis_res.json()["detail"]["code"] == "QUOTA_STORE_UNAVAILABLE"

    # Production with Redis present (ping=True) + turnstile_enabled=False fails closed 503 TURNSTILE_NOT_CONFIGURED
    app_no_ts = create_app(prod_no_ts)
    app_no_ts.dependency_overrides[get_settings] = lambda: prod_no_ts
    app_no_ts.dependency_overrides[get_cloud_store] = lambda: store
    monkeypatch.setattr(api_routes, "get_quota_store", lambda _s: InMemoryQuotaStore())
    fail_ts_res = TestClient(app_no_ts).post(
        "/api/public/reviews/respond",
        headers={"CF-Connecting-IP": "198.51.100.10"},
        json={
            "token": raw_token,
            "response_type": "comment",
            "comment": "Should fail closed when Turnstile disabled in production",
            "turnstile_token": "tok-good-5",
        },
    )
    assert fail_ts_res.status_code == 503
    assert fail_ts_res.json()["detail"]["code"] == "TURNSTILE_NOT_CONFIGURED"


def test_legacy_turnstile_transition_flag_and_strict_default(monkeypatch, caplog) -> None:
    import app.services.turnstile as turnstile_mod

    # Default setting must ALWAYS be False
    assert Settings().turnstile_review_allow_legacy_analyze_transition is False

    def _siteverify_handler(request: httpx.Request) -> httpx.Response:
        from urllib.parse import parse_qs

        form = parse_qs(request.content.decode("utf-8"))
        tok = (form.get("response") or [""])[0]
        if tok.startswith("tok-review"):
            return httpx.Response(
                200,
                json={"success": True, "hostname": "brief-ready-indol.vercel.app", "action": "briefready_review"},
            )
        if tok.startswith("tok-legacy"):
            return httpx.Response(
                200,
                json={"success": True, "hostname": "brief-ready-indol.vercel.app", "action": "briefready_analyze"},
            )
        if tok.startswith("tok-badhost"):
            return httpx.Response(
                200,
                json={"success": True, "hostname": "evil.example.com", "action": "briefready_analyze"},
            )
        return httpx.Response(
            200,
            json={"success": True, "hostname": "brief-ready-indol.vercel.app", "action": "other_unrelated_action"},
        )

    real_httpx_client = httpx.Client

    class _MockHttpxClient:
        def __init__(self, *args, **kwargs):
            self._inner = real_httpx_client(transport=httpx.MockTransport(_siteverify_handler))

        def __enter__(self):
            return self._inner

        def __exit__(self, *args):
            self._inner.close()

    monkeypatch.setattr(turnstile_mod.httpx, "Client", _MockHttpxClient)

    # 1. Compatibility disabled (default): only briefready_review succeeds; briefready_analyze fails
    strict_settings = _cloud_settings().model_copy(
        update={
            "turnstile_enabled": True,
            "turnstile_secret_key": "test-cf-secret-key",
            "turnstile_allowed_hostnames": "brief-ready-indol.vercel.app",
            "turnstile_expected_action": "briefready_analyze",
            "turnstile_review_action": "briefready_review",
            "turnstile_review_allow_legacy_analyze_transition": False,
        }
    )
    strict_client, strict_store, priv_key, _ = _setup_client(monkeypatch, settings_override=strict_settings)
    token_alice = _seed_rich_project(strict_client, priv_key)
    raw_token = strict_client.post(
        "/api/projects/proj-collab-1/review-links",
        headers={"Authorization": f"Bearer {token_alice}"},
        json={},
    ).json()["raw_token"]

    assert (
        strict_client.post(
            "/api/public/reviews/respond",
            json={"token": raw_token, "response_type": "comment", "comment": "New action ok", "turnstile_token": "tok-review-strict"},
        ).status_code
        == 200
    )
    legacy_denied = strict_client.post(
        "/api/public/reviews/respond",
        json={"token": raw_token, "response_type": "comment", "comment": "Legacy rejected", "turnstile_token": "tok-legacy-strict"},
    )
    assert legacy_denied.status_code == 403
    assert legacy_denied.json()["detail"]["code"] == "TURNSTILE_ACTION_MISMATCH"
    assert len(strict_store._review_responses) == 1

    # 2. Compatibility explicitly enabled: briefready_review + briefready_analyze succeed with warning,
    #    while unrelated actions, bad hostnames, missing tokens, and replays still fail.
    transition_settings = strict_settings.model_copy(
        update={"turnstile_review_allow_legacy_analyze_transition": True}
    )
    with caplog.at_level(logging.WARNING):
        trans_client, trans_store, priv_key2, _ = _setup_client(monkeypatch, settings_override=transition_settings)
        token_alice2 = _seed_rich_project(trans_client, priv_key2)
        raw_token2 = trans_client.post(
            "/api/projects/proj-collab-1/review-links",
            headers={"Authorization": f"Bearer {token_alice2}"},
            json={},
        ).json()["raw_token"]

        assert (
            trans_client.post(
                "/api/public/reviews/respond",
                json={"token": raw_token2, "response_type": "comment", "comment": "Review action ok", "turnstile_token": "tok-review-trans"},
            ).status_code
            == 200
        )
        assert (
            trans_client.post(
                "/api/public/reviews/respond",
                json={"token": raw_token2, "response_type": "comment", "comment": "Legacy action ok during transition", "turnstile_token": "tok-legacy-trans"},
            ).status_code
            == 200
        )
    assert "TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION" in caplog.text

    # Replay of legacy token still blocked
    replay_legacy = trans_client.post(
        "/api/public/reviews/respond",
        json={"token": raw_token2, "response_type": "comment", "comment": "Replay blocked", "turnstile_token": "tok-legacy-trans"},
    )
    assert replay_legacy.status_code == 403
    assert replay_legacy.json()["detail"]["code"] == "TURNSTILE_TOKEN_EXPIRED"

    # Unrelated action still rejected
    unrelated = trans_client.post(
        "/api/public/reviews/respond",
        json={"token": raw_token2, "response_type": "comment", "comment": "Other action denied", "turnstile_token": "tok-other-trans"},
    )
    assert unrelated.status_code == 403
    assert unrelated.json()["detail"]["code"] == "TURNSTILE_ACTION_MISMATCH"

    # Bad host & missing token still rejected
    assert (
        trans_client.post(
            "/api/public/reviews/respond",
            json={"token": raw_token2, "response_type": "comment", "comment": "Bad host", "turnstile_token": "tok-badhost-trans"},
        ).json()["detail"]["code"]
        == "TURNSTILE_HOSTNAME_MISMATCH"
    )
    assert (
        trans_client.post(
            "/api/public/reviews/respond",
            json={"token": raw_token2, "response_type": "comment", "comment": "No token"},
        ).json()["detail"]["code"]
        == "TURNSTILE_TOKEN_MISSING"
    )
    assert len(trans_store._review_responses) == 2
