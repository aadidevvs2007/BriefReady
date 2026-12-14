# BriefReady Security Architecture & Controls

This document details the layered abuse-prevention, bot-protection, and data-hygiene controls implemented in BriefReady for public hackathon deployment.

---

## 1. Request Processing Pipeline (`POST /api/analyze`)

Every live analysis request passes through the following sequence before any outbound Gemini API call is made:

1. **HTTP Body-Size Limit (`BodySizeLimitMiddleware`):** Enforces `MAX_REQUEST_BODY_BYTES` (default `65536` bytes) on both `Content-Length` and actual streamed request bodies, returning HTTP `413`.
2. **Schema & Input Bounds (`AnalysisRequest`):** Validates non-empty text, `MAX_REQUEST_CHARS` (default `12000`), and explicit `privacy_acknowledged: true` (`400` if unacknowledged).
3. **Production Store Verification:** When `APP_ENV=production`, `get_quota_store` requires Upstash Redis credentials and `ping()` success (`503` fail-closed; never falls back to in-memory counters).
4. **Client IP Resolution & HMAC Rate Limiting:** Resolves the visitor IP safely, hashes it with keyed HMAC-SHA256 (`RATE_LIMIT_HMAC_SECRET`), and enforces `CLIENT_ANALYSES_PER_DAY` and `CLIENT_ANALYSES_PER_MINUTE` (`429` + `Retry-After`).
5. **Cloudflare Turnstile Verification & Replay Guard:** When `TURNSTILE_ENABLED=true` (required in production), verifies the single-use widget token (`<= 2048` characters) server-side via Cloudflare Siteverify (`hostname`, endpoint-specific `action`: `TURNSTILE_EXPECTED_ACTION=briefready_analyze` exclusively on `POST /api/analyze` and `TURNSTILE_REVIEW_ACTION=briefready_review` on `POST /api/public/reviews/respond`, timeout), then computes a keyed HMAC-SHA256 digest of the token and atomically reserves it in Redis (`SET ... NX EX 300`) so the same token can never be replayed concurrently or sequentially. An explicit temporary opt-in `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION` (default `false`) allows `/api/public/reviews/respond` alone to accept `briefready_analyze` during live frontend cutovers with operational warnings logged, while `/api/analyze` never accepts `briefready_review`. Fails closed on missing config (`503`), unreachable Siteverify/Redis (`503`), or invalid/expired/replayed/mismatched tokens (`403`). Public read inspection (`POST /api/public/reviews/inspect`) enforces rate limiting without a CAPTCHA challenge.
6. **Global Gemini Concurrency Lease & Atomic Quota Reservation:** Executed inside `GeminiQuotaCoordinator` and `GeminiRequirementExtractor` before sending any request to Google Gemini, with a daemon lease-renewal heartbeat during active calls and guaranteed `finally` release on success, errors, retries, timeouts, or cancellation.
7. **Deterministic Intelligence & Brief Builder:** Verifies quotations and builds the brief without extra LLM calls.

Non-Gemini routes (`POST /api/analyze/demo`, `POST /api/brief/rebuild`) enforce separate lightweight per-minute IP limits (`DEMO_ANALYSES_PER_MINUTE`, `BRIEF_REBUILDS_PER_MINUTE`) and never consume Gemini quota.

---

## 2. Client IP Resolution & Reverse-Proxy Limitations

- In non-production (`APP_ENV=development` / `test` with `TRUST_PROXY_HEADERS=false`), `resolve_client_ip` uses only the socket peer IP (`request.client.host`) and ignores `X-Forwarded-For`, `True-Client-IP`, and `CF-Connecting-IP` to prevent local header spoofing.
- In production behind Render's Cloudflare edge (`APP_ENV=production` / `TRUST_PROXY_HEADERS=true`), `resolve_client_ip` reads **only** `CF-Connecting-IP` and validates it via Python's `ipaddress.ip_address` module. It intentionally does **not** fall back to `X-Forwarded-For` or `True-Client-IP`, and `--forwarded-allow-ips=*` is never enabled.
- If `CF-Connecting-IP` is missing or invalid in production/trusted-proxy mode, requests fail safely with HTTP `400` (`UNTRUSTED_CLIENT_IP`) before reaching Turnstile or Gemini quota.
- **Documented Limitation:** Render sits behind Cloudflare edge proxies without a fixed user-configurable proxy CIDR list. Rate limiting relies on Render's edge network injecting `CF-Connecting-IP` and blocking direct public connections to the container port; shared NAT/corporate/mobile-carrier IPs also share per-IP buckets.
- **Privacy:** Raw visitor IPs are hashed with `hmac.new(RATE_LIMIT_HMAC_SECRET, ip, sha256)[:32]` before creating Redis keys.

---

## 3. Transport, Host & Response Hardening

- **CORS (`CORSMiddleware`):** Production disallows `*` origins and restricts methods and headers (`Content-Type`, `Authorization`, `X-Admin-Token`) with `allow_credentials=False`.
- **Trusted Hosts (`TrustedHostMiddleware`):** Enforces `ALLOWED_HOSTS` in production (rejects unrecognized `Host` headers).
- **Backend Security Headers (`SecurityHeadersMiddleware`):** Adds `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cache-Control: no-store` and `Pragma: no-cache` on `/api/*` (`Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow` on `/api/public/reviews/*`), plus `Strict-Transport-Security: max-age=31536000; includeSubDomains` exclusively on HTTPS requests in production.
- **Frontend Security Headers (`frontend/next.config.ts`):** Sets global `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`; overrides `/review` (`Referrer-Policy: no-referrer`, `Cache-Control: no-store, max-age=0, must-revalidate`, `X-Robots-Tag: noindex, nofollow`) and `/auth/confirm` (`no-referrer`, `no-store`). *Defense-in-depth note:* A strict nonce-based `script-src` Content-Security-Policy is omitted because BriefReady's Next.js App Router pages are statically prerendered without per-request nonces and dynamically load Cloudflare Turnstile; adding `unsafe-inline` would weaken XSS defense while shipping an uncalibrated nonce policy would break hydration.
- **Open-Redirect Hardening (`frontend/src/lib/safeRedirect.ts`):** Both `GET /auth/confirm` and `/login` / `/signup` redirect handling share `sanitizeInternalRedirect`, rejecting scheme-relative `//`, backslashes (`/\`), control characters, encoded/double-encoded bypasses (`/%5C`, `/%255C`, `/%2F`, `%0d%0a`), external origins, and malformed percent encoding via WHATWG `URL` origin verification.
- **Supabase RPC Gateway & Migration Hardening (`004`–`013`):** Public review RPCs (`get_public_client_review`, `submit_public_client_review`) are gated behind FastAPI using server-only `SUPABASE_SECRET_KEY` (`apikey` header with caller `Authorization` omitted, never used for ordinary owner CRUD or exposed to Vercel). Migrations `004`–`006` isolate review RPCs to `service_role` and revoke trigger direct `EXECUTE`. Migrations `007`–`013` add immutable `project_revisions` with SHA-256 canonical `state_hash` and pre-draft `base_state_hash` verification, composite-FK provenance triggers on `feedback_analysis_batches`/`feedback_proposals`/`project_revision_feedback_links`, `triage_feedback_proposal` edit preservation (`013`), read-only schema capability probe (`012`), and fail-closed `503 FEATURE_MIGRATION_PENDING` checks before AI/quota execution.
- **Maintenance Mode Middleware (`BRIEFREADY_MAINTENANCE_MODE`):** When enabled, rejects normal `/api/*` traffic cleanly with HTTP `503 MAINTENANCE_MODE` while keeping `/health` (`200`) and `/ready` (`503`) responsive with security headers.
- **Production Error & Docs Hygiene:** Interactive `/docs`, `/redoc`, and `/openapi.json` routes are disabled when `APP_ENV=production`, and an unhandled exception handler ensures `500 INTERNAL_SERVER_ERROR` JSON responses never expose stack traces or secrets.
- **Secret Strength:** `validate_production_readiness` requires `RATE_LIMIT_HMAC_SECRET` and `ADMIN_USAGE_TOKEN` to each be at least `32` characters in production and requires `SUPABASE_SECRET_KEY` (`review_gateway_configured`) in production.
- **Logging Hygiene:** `backend/app/core/logging.py` logs metadata (`analysis_id`, character count, requirement counts) and redacts API keys (`AIza*`, `sb_secret_*`), Bearer tokens, raw client requests, and Turnstile tokens.

---

## 4. Dependency Security Advisory Review

### Frontend (`npm audit` and `npm audit --omit=dev` against `frontend/package-lock.json`)
`frontend/package.json` configures a targeted `overrides` rule (`"next": { "postcss": "^8.5.34" }`) so `next@15.5.29` dedupes to patched `postcss@8.5.34`, and `devDependencies` use `vitest@^4.1.12` (`4.1.12`) + `@vitejs/plugin-react@^5.1.4` (`5.2.0`):

- `npm audit --omit=dev` (production dependencies only): **0 vulnerabilities**.
- `npm audit` (all dependencies): **0 vulnerabilities**.

### Backend (`pip check` & `pip-audit` in `D:\project_env`)
- `D:\project_env\python.exe -m pip check` reports **zero broken requirements**.
- BriefReady's transitive closure (`pyasn1` upgraded to `0.6.5`, `opentelemetry-api` upgraded to `1.46.1` in `D:\project_env`) audited via `pip-audit` reports **no known vulnerabilities** across all direct and transitive dependencies of `backend/requirements.txt`. Unrelated ML/notebook packages installed globally in `D:\project_env` (`filelock`, `pillow`, `setuptools`, `tornado`) are not dependencies of BriefReady.
