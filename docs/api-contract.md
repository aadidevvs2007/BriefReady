# BriefReady API Contract

Base URL (local): `http://127.0.0.1:8000`

All Pydantic models reside in `backend/app/schemas/analysis.py` and mirror `frontend/src/types/analysis.ts`.

---

## Endpoints

### `GET /health`
Liveness probe returning service status and non-secret Gemini/Turnstile readiness flags. Remains `200 OK` even when Gemini or Redis is unconfigured.

### `GET /ready`
Production readiness probe evaluating `gemini_configured`, `turnstile_ready`, `redis_configured`, `redis_reachable`, `hmac_secret_configured`, `admin_usage_configured`, `cors_configured`, and `allowed_hosts_configured`. Returns HTTP `503` in `APP_ENV=production` when required security dependencies are missing or Redis is unreachable, without exposing secrets.

### `GET /api/samples`
Returns the three clearly labelled illustrative sample project presets (`SampleRequestPreset[]`).

### `POST /api/analyze`
Runs protected live requirement extraction via Google Gemini (`google-genai`) followed by deterministic verification, NLP gap analysis, contradiction checks, prioritisation, and brief generation.

**Request Body (`AnalysisRequest`):**
- `original_request` (`string`, required): Non-empty after trimming, up to `MAX_REQUEST_CHARS` (`12000` default). Preserved verbatim.
- `optional_project_type` (`string | null`, optional): User domain hint (`"website"`, `"ecommerce"`, `"mobile_app"`, `"software_platform"`, `"general"`).
- `turnstile_token` (`string | null`, optional; required when `TURNSTILE_ENABLED=true`): Single-use Cloudflare Turnstile token (`<= 2048` chars).
- `privacy_acknowledged` (`boolean`, required): Must be `true` to confirm the Google Gemini Free Tier privacy disclosure before live processing.

**Response `200 OK` (`AnalysisResponse`):**
Includes `analysis_id`, `mode`, `model_used`, `original_request`, `project_type`, `project_summary`, `counts`, `requirements[]`, `missing_decisions[]`, `vague_terms[]`, `contradictions[]`, `dependencies[]`, `clarification_questions[]`, `deliverables_checklist[]`, `generated_brief`, `analysis_warnings[]`, `usage_metadata` (`TokenUsageMetadata | null`), and `disclosure`.

**Error Responses:**
- `400 Bad Request`: `PRIVACY_ACKNOWLEDGEMENT_REQUIRED` or `UNTRUSTED_CLIENT_IP`.
- `403 Forbidden`: Turnstile verification failed (`TURNSTILE_TOKEN_MISSING`, `TURNSTILE_TOKEN_INVALID`, `TURNSTILE_TOKEN_EXPIRED`, `TURNSTILE_HOSTNAME_MISMATCH`, `TURNSTILE_ACTION_MISMATCH`).
- `413 Content Too Large`: HTTP body exceeds `MAX_REQUEST_BODY_BYTES` (`PAYLOAD_TOO_LARGE`).
- `422 Unprocessable Content`: Empty/whitespace-only or oversized (`> MAX_REQUEST_CHARS`) request.
- `429 Too Many Requests` (with `Retry-After` header): `CLIENT_RATE_LIMIT_EXCEEDED`, `CONCURRENCY_LIMIT_EXCEEDED`, `GLOBAL_GEMINI_QUOTA_EXCEEDED`, or `PROVIDER_QUOTA_EXHAUSTED`.
- `502 Bad Gateway`: Upstream Gemini API error (`GEMINI_PROVIDER_ERROR`) or invalid/truncated JSON (`INVALID_MODEL_RESPONSE`).
- `503 Service Unavailable`: `QUOTA_STORE_UNAVAILABLE`, `TURNSTILE_NOT_CONFIGURED`, `TURNSTILE_UNAVAILABLE`, or `GEMINI_NOT_CONFIGURED`.

### `POST /api/analyze/demo`
Explicitly labelled Sample Demonstration Mode protected by a separate per-IP minute rate limit (`DEMO_ANALYSES_PER_MINUTE`). Accepts only the three built-in sample presets (`400 SAMPLE_DEMO_ONLY` otherwise) and never calls Gemini or consumes Gemini quota.

### `POST /api/brief/rebuild`
Deterministically rebuilds `counts`, `generated_brief`, and `deliverables_checklist` after manual classification overrides or explicitly confirmed client answers, protected by `BRIEF_REBUILDS_PER_MINUTE`.

### `GET /api/admin/usage`
Owner-only operational usage metrics for the current UTC date.
- **Authentication:** Requires `X-Admin-Token` header matching `ADMIN_USAGE_TOKEN` via constant-time `hmac.compare_digest`. Query-parameter auth is rejected (`400`). Disabled (`503`) if `ADMIN_USAGE_TOKEN` is unset; invalid/missing token returns `401`.
- **Response:** Returns `utc_date`, `storage_backend`, `configured_limits`, and aggregated counters (`accepted_analyses`, `blocked_requests`, `rate_limit_events`, `turnstile_failures`, `gemini_calls_attempted`, `gemini_calls_succeeded`, `gemini_calls_failed`, `provider_quota_errors`, `input_tokens`, `output_tokens`, `total_tokens`, `token_metadata_unavailable`, `demo_requests`, `brief_rebuild_requests`).
