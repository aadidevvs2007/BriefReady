# BriefReady Testing Documentation

## Testing Strategy

BriefReady separates automated verification into backend unit/API/security/evaluation tests (Pytest), frontend component/workflow tests (Vitest + React Testing Library), and full-stack browser end-to-end tests (Playwright).

---

## 1. Backend Test Suite (`backend/tests/`)

- **`test_intelligence.py` (13 tests):** Input validation, exact verbatim evidence matching and Python offsets (including Unicode curly quotes and accents), repeated occurrences, unverified quote rejection, contextual ambiguity detection, missing vs. unclear deadline distinction, quantity/date/static-vs-dynamic contradiction checks, and deterministic brief builder restrictions.
- **`test_api.py` (11 tests):** `GET /health`, `GET /api/samples`, Scenarios A–E, privacy acknowledgement enforcement, `/api/analyze/demo` preset restriction, `/api/brief/rebuild` provenance, and log privacy.
- **`test_evaluation.py` (2 tests):** Validates all **32 synthetic scenarios** (`SYN-001`–`SYN-032`) in `test-data/sample_requests.json` across evidence verification, ambiguity detection, missing-decision checklists, contradiction checks, and clarification question links.
- **`test_security.py` (21 tests covering all security, abuse-prevention & hardening controls):**
  - Per-IP minute & UTC daily rate limits with `Retry-After` headers.
  - Global per-minute & UTC daily Gemini limits and thread-safe atomic dual-window reservations.
  - Individual attempt & retry accounting, blocking auto-retries on Gemini `429`, `max_output_tokens` and `MAX_TOKENS` rejection, `tools=None`.
  - Concurrency lease limits, exception/`BaseException`/timeout `finally` release guarantees, and lease TTL heartbeat renewal during slow Gemini calls.
  - Production fail-closed behaviour when Upstash Redis or Turnstile is missing or unreachable (`/ready` -> `503`, `/api/analyze` -> `503`, `/health` -> `200`).
  - `UpstashRedisStore` mocked Lua `eval`, concurrency lease acquisition/renewal/release, atomic `SET NX` replay guard, and Redis outage checks.
  - HTTP `413` body-size enforcement and configured `MAX_REQUEST_CHARS` limit.
  - Cloudflare Turnstile validation (2,048-character token limit at `2048`/`2049`, valid, missing, invalid, expired/replayed `timeout-or-duplicate`, atomic Redis HMAC replay guard for sequential & concurrent reuse, wrong hostname, wrong action, Siteverify timeout).
  - Owner-only `GET /api/admin/usage` (`401` unauthorized, `400` query param rejected, `503` when disabled, `200` with aggregated counts only).
  - Keyed HMAC-SHA256 IP hashing and strict Render `CF-Connecting-IP` resolution via Python's `ipaddress` module (rejecting forged `X-Forwarded-For` / `True-Client-IP` / invalid headers when proxy headers are trusted).
  - Raw request and API key exclusion from logs, UTC midnight reset logic, and demo-mode isolation from Gemini quota.
  - Production `/docs`/`/redoc`/`/openapi.json` disablement, HTTPS-only HSTS enforcement, `>= 32`-char secret strength validation, lease-loss retry refusal, prompt-injection `UNTRUSTED DATA` / evidence-grounding tests, `gemini-3.5-flash-lite` SDK structured-output (`ThinkingLevel.LOW`, `180s` timeout / `X-Server-Timeout: 180`), and sanitized provider diagnostic logging & secret redaction (`400`, `403`, `404`, `429`, `503`, timeout, and network failures).

---

## 2. Frontend Test Suite (`frontend/tests/`)

- **`briefready.test.tsx` (5 tests):** Landing navigation, loading/error handling with preserved input, free-tier privacy acknowledgement gating, HTTP `429` `Retry-After` error messaging, split-view evidence highlighting, dashboard tabs, manual classification review, developer note vs. client confirmation workflow, brief editing with newline preservation, checklist interaction, clipboard copy, and Markdown/text export formatting.
- **`tests/e2e/workflow.spec.ts` (1 full-stack Chromium test):** Walks all 8 screens against live FastAPI + Next.js on desktop (`1280x800`) and mobile (`390x844`).

---

## 3. Actual Current Verification Status

- **Backend (`D:\project_env`, Python 3.12.15):**
  - `pip check`: **Passed** (0 broken requirements).
  - `pytest -v`: **47 passed** (zero skipped tests; mocked Gemini & mocked Upstash/Siteverify for deterministic CI execution).
  - `pip-audit` against `backend/requirements.txt` closure: **No known vulnerabilities found**.
- **Frontend (`Node.js v24.10.0`, `npm 11.6.1`):**
  - `npm ci`: **Passed**.
  - `npm audit` & `npm audit --omit=dev`: **0 vulnerabilities**.
  - `npm run typecheck`: **Passed** (0 errors).
  - `npm test` (`vitest v4.1.12`): **Passed (5/5)**.
  - `npm run build` (`next build`): **Passed** (Next.js `15.5.29`).
  - `npm run test:e2e` (Playwright Chromium): **Passed (1/1)** against live FastAPI + Next.js.
- **Live Production Verification:** Live Vercel (`https://brief-ready-indol.vercel.app`) + Render Oregon (`https://briefready-j8gb.onrender.com`) integration with `gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0`, Upstash Redis, and Cloudflare Turnstile completed end-to-end analysis in production (not re-executed from automated CI).
