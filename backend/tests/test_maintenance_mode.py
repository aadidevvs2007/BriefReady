"""Tests for pre-migration maintenance mode bridge across FastAPI endpoints."""

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app


def _make_app(settings: Settings):
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    return app


def _make_settings(**overrides) -> Settings:
    base = dict(
        app_env="development",
        gemini_api_key="",
        turnstile_enabled=False,
        frontend_origin="http://localhost:3000",
        allowed_hosts="localhost,127.0.0.1,testserver",
        briefready_maintenance_mode=False,
        briefready_maintenance_message="",
    )
    base.update(overrides)
    return Settings(**base)


def test_maintenance_mode_blocks_api_and_permits_health_ready_options() -> None:
    maint_settings = _make_settings(
        briefready_maintenance_mode=True,
        briefready_maintenance_message="BriefReady database maintenance is underway.",
    )
    client = TestClient(_make_app(maint_settings))

    # GET & HEAD /health return 200 with maintenance_mode=True and security headers
    h_get = client.get("/health")
    assert h_get.status_code == 200
    assert h_get.json()["status"] == "ok"
    assert h_get.json()["maintenance_mode"] is True
    assert h_get.headers.get("X-Content-Type-Options") == "nosniff"
    assert h_get.headers.get("X-Frame-Options") == "DENY"

    h_head = client.head("/health")
    assert h_head.status_code == 200

    # GET & HEAD /ready return 503 during maintenance even in non-prod
    r_get = client.get("/ready")
    assert r_get.status_code == 503
    assert r_get.json()["ready"] is False
    assert r_get.json()["maintenance_mode"] is True

    r_head = client.head("/ready")
    assert r_head.status_code == 503

    # CORS OPTIONS preflight continues to be permitted cleanly
    opt_res = client.options(
        "/api/analyze/demo",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Content-Type",
        },
    )
    assert opt_res.status_code == 200
    assert opt_res.headers.get("access-control-allow-origin") == "http://localhost:3000"

    # Normal API endpoints return 503 MAINTENANCE_MODE with CORS + security headers
    for method, path, kwargs in [
        ("GET", "/api/samples", {}),
        ("POST", "/api/analyze/demo", {"json": {"original_request": "test", "privacy_acknowledged": True}}),
        ("GET", "/api/projects", {}),
        ("POST", "/api/public/reviews/inspect", {"json": {"token": "a" * 32}}),
        ("POST", "/api/public/reviews/respond", {"json": {"token": "a" * 32, "response_type": "comment", "comment": "hello"}}),
    ]:
        resp = client.request(
            method,
            path,
            headers={"Origin": "http://localhost:3000"},
            **kwargs,
        )
        assert resp.status_code == 503
        assert resp.headers.get("Retry-After") == "120"
        assert resp.headers.get("Cache-Control") == "no-store"
        assert resp.headers.get("access-control-allow-origin") == "http://localhost:3000"
        assert resp.json()["detail"]["code"] == "MAINTENANCE_MODE"
        assert resp.json()["detail"]["message"] == "BriefReady database maintenance is underway."
        assert resp.json()["detail"]["preserve_input"] is True


def test_maintenance_mode_disabled_preserves_normal_behaviour_and_default_message() -> None:
    normal_client = TestClient(_make_app(_make_settings(briefready_maintenance_mode=False)))
    assert normal_client.get("/health").json()["maintenance_mode"] is False
    assert normal_client.head("/health").status_code == 200
    assert normal_client.get("/ready").status_code == 200
    assert normal_client.get("/ready").json()["maintenance_mode"] is False
    assert normal_client.head("/ready").status_code == 200
    samples = normal_client.get("/api/samples")
    assert samples.status_code == 200
    assert isinstance(samples.json(), list)

    # Empty custom message falls back safely & long messages are bounded
    default_client = TestClient(
        _make_app(
            _make_settings(
                briefready_maintenance_mode=True,
                briefready_maintenance_message="   ",
            )
        )
    )
    res_def = default_client.get("/api/samples")
    assert res_def.status_code == 503
    assert "scheduled maintenance" in res_def.json()["detail"]["message"].lower()

    long_client = TestClient(
        _make_app(
            _make_settings(
                briefready_maintenance_mode=True,
                briefready_maintenance_message="M" * 400,
            )
        )
    )
    res_long = long_client.get("/api/samples")
    assert res_long.status_code == 503
    assert len(res_long.json()["detail"]["message"]) == 240
