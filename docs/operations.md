# BriefReady Operations & Monitoring Runbook

---

## 1. Health & Production Readiness Endpoints

- **`GET /health` (Liveness):** Always returns HTTP `200` while the FastAPI process is alive. Does not fail if Gemini or Redis is temporarily degraded, and exposes no secrets.
- **`GET /ready` (Readiness):** Evaluates production dependencies (`gemini_configured`, `turnstile_ready`, `redis_configured`, `redis_reachable`, `hmac_secret_configured`, `admin_usage_configured`, `cors_configured`, `allowed_hosts_configured`, `review_gateway_configured`, and PostgreSQL `database_capabilities` via Migration `012` probe). Returns HTTP `503` when `BRIEFREADY_MAINTENANCE_MODE=true` or in `APP_ENV=production` whenever required dependencies or schema capabilities are missing.

---

## 2. Owner-Only Usage Monitoring (`GET /api/admin/usage`)

Query today's (UTC) aggregated operational metrics on the active Oregon backend (`https://briefready-j8gb.onrender.com`) using the `X-Admin-Token` header:

```powershell
Invoke-RestMethod -Uri "https://briefready-j8gb.onrender.com/api/admin/usage" -Headers @{ "X-Admin-Token" = "<your_ADMIN_USAGE_TOKEN>" }
```

**Security guarantees:**
- Tokens sent in URL query parameters (`?token=...`) are rejected (`400`) to prevent server/proxy log leakage.
- Verified with constant-time `hmac.compare_digest`.
- Disabled (`503`) if `ADMIN_USAGE_TOKEN` is unset.
- Returns aggregated counts only (`accepted_analyses`, `blocked_requests`, `rate_limit_events`, `turnstile_failures`, `gemini_calls_attempted`, `gemini_calls_succeeded`, `gemini_calls_failed`, `provider_quota_errors`, `input_tokens`, `output_tokens`, `total_tokens`, `token_metadata_unavailable`, `demo_requests`, `brief_rebuild_requests`). Never exposes raw request text, visitor IPs, Redis keys, or API keys.

---

## 3. Incident & Failure Behaviour

| Failure Scenario | HTTP Status | Application Behaviour |
| :--- | :--- | :--- |
| Per-IP rate limit or daily IP cap exceeded | `429` + `Retry-After` | Rejects before Turnstile and Gemini; preserves user input |
| Turnstile missing / invalid / expired / wrong host or action | `403` | Rejects before Gemini quota reservation; resets frontend widget |
| Turnstile Siteverify unreachable or prod secrets missing | `503` | Fails closed; never bypasses protection |
| Upstash Redis unreachable in production | `503` | Fails closed; never falls back to in-memory counters |
| Global Gemini minute/daily cap or concurrency slot full | `429` + `Retry-After` | Stops before outbound Gemini request |
| Gemini provider 429 (`RESOURCE_EXHAUSTED`) | `429` + `Retry-After` | Not retried; increments `provider_quota_errors` |
| Gemini 5xx / timeout / malformed JSON | `502` | Preserves user input; retries at most once only if `GEMINI_MAX_RETRIES=1` |

---

## 4. Local Windows Development Commands

Example Windows setup using Conda environment `D:\project_env` (`Python 3.12`):

**Backend Terminal:**
```powershell
cd backend
conda run -p D:\project_env --no-capture-output python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

**Frontend Terminal:**
```powershell
cd frontend
npm.cmd run dev
```

*(Local development defaults to `APP_ENV=development` with in-memory rate-limit storage and `TURNSTILE_ENABLED=false` unless explicitly configured otherwise.)*
