# BriefReady — Evidence-Grounded Client Scoping & Feedback Intelligence Platform

**Version:** `0.2.0` (`main` · Deployed Live on [Vercel](https://brief-ready-indol.vercel.app) & [Render Oregon](https://briefready-j8gb.onrender.com))<br />
**Round 3 Documentation:** [`BriefReady_Round3_Final_Product_Documentation.pdf`](docs/submission/BriefReady_Round3_Final_Product_Documentation.pdf) · [`Markdown Edition`](docs/submission/BriefReady_Round3_Final_Product_Documentation.md)

BriefReady helps software agencies, freelancers, and product leads turn ambiguous, unstructured client requests into **verbatim-evidence-backed requirements, governed scope decisions, deterministic readiness scores, client-reviewable snapshots, and audit-safe brief revisions**—with strict human confirmation gates at every boundary.

![BriefReady Intelligence Dashboard & Evidence Verification](docs/submission/screenshots/03_dashboard_evidence.png)

---

## The Problem BriefReady Solves

Informal client emails and discovery notes often mix firm requirements with vague phrasing (`"make it modern and fast"`), unspoken assumptions (`"ASAP"`), contradictory counts, and casual preferences (`"we prefer Razorpay"`). Treating those guesses as final project commitments creates scope creep, inaccurate estimates, and client disputes later in delivery.

BriefReady enforces an explicit engineering discipline:

1. **Extract, Never Invent:** Generative AI (`gemini-3.5-flash-lite`) proposes structured requirement candidates, while deterministic Python intelligence verifies every quote character-for-character against the raw client text.
2. **Governance Before Commitment:** Every ambiguity, dependency, and decision is tracked separately from internal developer notes.
3. **Closed-Loop Client Feedback Without Silent Overwrites:** Scoped capability review links freeze an immutable snapshot for client sign-off or change requests; owner triage converts verified feedback into an **unapproved draft revision** with canonical hash-verified side-by-side comparison before explicit approval.

---

## Core Differentiators

- **Character-Exact Evidence Verification:** Every requirement and feedback proposal carries a `verbatim_quote` verified against the source request or client review comment. Unverified quotes cannot be promoted as confirmed scope.
- **Deterministic Readiness Scoring Parity (`ROUND_HALF_UP`):** Python (`readiness.py`) and TypeScript (`readiness.ts`) run identical scoring across 4 weighted dimensions (`35%` Scope Clarity, `30%` Decision Completeness, `20%` Dependency Resolution, `15%` Delivery Definition) with automatic high-blocker caps (`64` max score for open `HIGH` risks; `84` max for open `MEDIUM` risks or unclosed decisions).
- **Clear Semantic Separation Across Client & Owner Actions:**
  - **Client feedback** (`/review#token=...` submission) records raw client comments against a frozen snapshot hash.
  - **Owner-accepted proposals** (`accepted` / `edited` in Proposal Triage) stage candidate scope updates for draft generation—they **never** auto-confirm a formal Decision Ledger entry.
  - **Draft revisions** (`status: draft`) store bounded deltas on a separate copy (`base_snapshot_state` + `base_state_hash`) while keeping the approved brief completely untouched.
  - **Owner approval** (`Approve Draft & Make Current`) locks the verified draft into an immutable milestone and supersedes the prior active revision.
  - **Explicit client confirmation** requires non-empty `clientResponse` text recorded on a Decision Ledger item (`Confirmed`), distinct from internal acknowledgement flags (`needsReapproval`).
- **Triage Edit Preservation & Semantic Guardrails (`013` + Phase 3–4):** Owner-edited proposal titles, descriptions, and notes remain preserved when accepting or rejecting proposals; payment gateway preferences (such as preferring Razorpay) remain flagged `UNCLEAR` with pending final gateway selection and merchant onboarding under `DEC-007` instead of being promoted as finalized technical architecture.

---

## Feature Overview

### Five-Stage Workspace (`AuthContext` + `AnalysisContext` + `AppShell`)

1. **Stage 1 — Analyse (`/workspace`, `/dashboard`)**
   - Import `.txt`, `.md`, `.docx`, or text-based `.pdf` transcripts (`documentImport.ts`), enter client text directly, or explore offline fixtures (`POST /api/analyze/demo`).
   - Highlights exact verbatim evidence spans inside the original request (`EvidenceHighlighter`) alongside detected ambiguities, contradictions, and dependency links.
2. **Stage 2 — Clarify (`/clarifications`)**
   - Converts missing domain decisions and vague terms into prioritized client questions while isolating internal developer estimate notes.
3. **Stage 3 — Decide (`/decisions`)**
   - Six-state **Decision Ledger** (`Unresolved`, `Question Prepared`, `Awaiting Client`, `Confirmed`, `Rejected`, `Deferred`) with chronological audit history and strict validation blocking empty `Confirmed` transitions.
   - Decision Ledger synchronizes deterministically with Project Brief sections and Deliverables Checklists while guarding already-confirmed decisions with explicit `needsReapproval` flags when scope changes occur.
4. **Stage 4 — Assess (`/readiness`)**
   - Live `0–100` Scope Risk & Readiness meter (`Not Ready`, `Needs Clarification`, `Ready for Estimation`, `Ready for Agreement`).
   - **Requirement Traceability & Scope Change Impact Simulator (`traceability.ts`):** Cycle-safe BFS downstream ripple analysis distinguishing explicit references, user-approved links, and unapproved suggestions, plus baseline workload impact for deliveries with optional `estimated_hours` (`0–10000`).
5. **Stage 5 — Deliver (`/brief`)**
   - **Editable Project Brief & Checklists (`briefMerge.ts`):** Manual brief section edits (`editedBriefFields`), optional hour estimates, and custom deliverables (`DEL-CUSTOM-*`) persist safely across rebuilds and feedback re-runs via stable deletion keys and explicit conflict review (`Keep My Current Edits` vs. `Merge Newly Confirmed Items`).
   - **Scoped Client Review Portal (`/review#token=...`):** Capability tokens (`secrets.token_urlsafe(32)`) passed strictly in URL fragments, extracted to `sessionStorage`, scrubbed immediately via `window.history.replaceState`, hashed via SHA-256 before database storage, and bounded by `14`-day default expiry, manual revocation, and outdated-snapshot badges (`snapshot_is_latest`).
   - **Client Feedback Intelligence (Phases 1–4 + Migration `013`):**
     1. Client review links capture comments against frozen allowlisted snapshots.
     2. Owners select responses and trigger Gemini-assisted decomposition into quote-verified atomic proposals (`POST /api/projects/{id}/feedback/analyze`).
     3. Owners accept, edit (`Save Edit`), or reject proposals while preserving saved edits on subsequent status transitions (Migration `013`).
     4. Generating an updated brief draft (`POST .../generate-draft`) validates compact delta operations against deterministic semantic/provenance guards and opens `OPEN_DRAFT_EXISTS` protection (`Discard Existing Draft & Regenerate` with `replace_existing_draft: true`).
     5. **Side-by-Side Comparison & Canonical Baseline Verification (`RevisionComparisonDialog`):** Verifies SHA-256 `base_state_hash` against `base_snapshot_state`, displaying requirement/deliverable/decision/brief diffs and proposal quote provenance before owner approval.
     6. **Immutable Revision History & Restore (`RevisionHistoryPanel`):** Supports checkpoints (`manual_checkpoint`), draft approval/discard, and bidirectional non-destructive restoration (`restore` creates a new approved revision while preserving all prior history).
   - **Exports & Portable Backups (`exportBrief.ts`, `projectBackup.ts`):** Export Markdown (`.md`), Plain Text (`.txt`), Word (`.docx`), Complete Project Report, PDF print view, or `.briefready.json` portable backup (excluding credentials).
6. **Integrated Walkthrough Tutorial v3 (`TutorialPlayer` in `AppShell`)**
   - Persistent, zero-autoplay bottom-left **Tutorial** launcher scoped strictly to authenticated workspace and Project Library routes (`/projects`, `/workspace`, `/dashboard`, `/clarifications`, `/decisions`, `/readiness`, `/brief`).
   - Expands smoothly between Corner Mini-Player and Maximized Modal featuring **12 chapters** (`06:00`, `1280×720` H.264 + AAC faststart MP4), WebVTT & SRT captions, WebVTT chapters, synchronized clickable transcript, poster thumbnail, and `Escape` focus restoration.

---

## Architecture & Technology Stack

- **Frontend:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, `@supabase/ssr` / `@supabase/supabase-js`, Lucide icons, `docx` export.
- **Backend:** FastAPI, Pydantic v2, PyJWT + cryptography (JWKS `ES256`/`RS256` verification), `google-genai` (`gemini-3.5-flash-lite`), `upstash-redis`, `httpx`.
- **Database & Security Infra:** Supabase Auth & PostgreSQL (`FORCE ROW LEVEL SECURITY` + explicit `GRANT`/`REVOKE`), Upstash Redis (atomic Lua rate limits & Gemini concurrency leases), Cloudflare Turnstile (`briefready_analyze` & `briefready_review`).

```mermaid
flowchart TB
    subgraph Frontend["Next.js 15 Frontend (Vercel)"]
        PAGES["App Router\n/ · /login · /signup · /projects\n/workspace · /dashboard · /clarifications\n/decisions · /readiness · /brief · /review"]
        CTX["AuthContext & AnalysisContext\nWake-up Gating · Cloud Sync · Revision & Triage UI"]
        DET_TS["Deterministic TS Engine\nreadiness · decisionLedger · traceability\nbriefMerge · revisionDiff · exportBrief"]
    end

    subgraph Backend["FastAPI Backend (Render Oregon)"]
        API["REST API & Middleware\n/health · /ready · /api/analyze*\n/api/projects* · /revisions* · /feedback* · /public/reviews*"]
        GUARD["Security & Quota Guards\nJWT JWKS · Turnstile Action Check\nHMAC IP Rate Limit · Global Gemini Quota · Maintenance Mode"]
        GEMINI_MOD["Bounded Gemini Clients\nextraction.py · feedback_decomposer.py\nfeedback_updater.py (Compact Wire Delta)"]
        DET_PY["Deterministic Python Core\nCanonical SHA-256 Hashing · Quote Provenance\nSemantic & Workflow Validators · brief_builder · readiness"]
    end

    subgraph External["Cloud Infrastructure"]
        GEMINI[("Google Gemini API")]
        REDIS[("Upstash Redis")]
        CF["Cloudflare Turnstile"]
        SUPA[("Supabase Auth & PostgreSQL\nprofiles · projects · project_revisions\nclient_review_links · feedback_* · FORCE RLS")]
    end

    PAGES --> CTX --> DET_TS
    CTX -->|"HTTPS Bearer JWT"| API
    PAGES -->|"/review#token= (no auth)"| API
    API --> GUARD
    GUARD <--> REDIS
    GUARD <--> CF
    API --> GEMINI_MOD <--> GEMINI
    API --> DET_PY
    API <-->|"PostgREST Caller JWT / Secret RPC Gateway"| SUPA
```

For full subsystem diagrams, API contracts, and cold-start wake-up sequences, see [`docs/architecture.md`](docs/architecture.md) and [`docs/api-contract.md`](docs/api-contract.md).

---

## Local Installation & Developer Setup

BriefReady separates Python (`backend/`) and Node.js (`frontend/`). On Windows PowerShell, invoke `npm.cmd` and your Conda/venv Python interpreter (for example, `python` or `D:\project_env\python.exe`).

### Prerequisites

- **Python** `3.12+` (`python --version`)
- **Node.js** `20+` and `npm` (`node --version`, `npm.cmd --version`)
- **Git** (`git --version`)
- **Optional external accounts** (not required for offline UI exploration, demo analysis, or automated unit/DB tests):
  - **Google Gemini API Key** (`gemini-3.5-flash-lite`) for live AI extraction and feedback proposal decomposition/draft planning
  - **Supabase Project** (`URL`, publishable key, and server-only secret key) for cloud authentication, `FORCE RLS` storage, and client review persistence
  - **Upstash Redis** + **Cloudflare Turnstile** for production distributed rate limiting and bot protection

### 1. Clone the Repository

```powershell
git clone https://github.com/aadidevvs2007/BriefReady.git
cd BriefReady
```

### 2. Configure Environment Files (Never Commit `.env`)

Copy the sanitized templates and populate only the placeholders needed for your local environment:

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env.local
```

> Both `.env` and `.env.local` are ignored by `.gitignore` and contain zero live credentials. You can run BriefReady offline without Supabase, Redis, Turnstile, or Gemini credentials by using `APP_ENV=development` (default in `.env.example`), illustrative sample presets (`/api/analyze/demo`), and browser `localStorage` persistence.

### 3. Backend Setup & Startup (`backend/`)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### 4. Frontend Setup & Startup (`frontend/`)

Open a second terminal in the repository root:

```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```

Open `http://localhost:3000`. Wait for `BackendConnectionStatus` to probe `/health` -> `/ready` before submitting analysis requests.

---

## Environment Variables Reference

Values are read from `backend/.env` and `frontend/.env.local` locally (or Render / Vercel settings in cloud deployments). See [`backend/.env.example`](backend/.env.example) and [`frontend/.env.example`](frontend/.env.example) for defaults.

### Backend (`backend/.env`)

| Variable Group | Variables | Purpose |
| :--- | :--- | :--- |
| **Runtime & CORS** | `APP_ENV`, `FRONTEND_ORIGIN`, `ALLOWED_HOSTS`, `TRUST_PROXY_HEADERS` | Environment mode (`development`/`test`/`production`), strict CORS origins, allowed host headers, and trusted `CF-Connecting-IP` handling behind Cloudflare/Render |
| **Gemini & Quotas** | `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_DAILY_CALL_LIMIT`, `GEMINI_CALLS_PER_MINUTE`, `GEMINI_MAX_CONCURRENT_CALLS`, `GEMINI_MAX_OUTPUT_TOKENS`, `GEMINI_MAX_RETRIES`, `GEMINI_TIMEOUT_SECONDS` | API authentication (`gemini-3.5-flash-lite` recommended), single-attempt timeout (`180s`), global concurrency lease, and daily/minute free-tier protection |
| **Rate Limits & Bounds** | `CLIENT_ANALYSES_PER_MINUTE`, `CLIENT_ANALYSES_PER_DAY`, `PROJECT_OPS_PER_MINUTE`, `PUBLIC_REVIEW_READS_PER_MINUTE`, `PUBLIC_REVIEW_WRITES_PER_MINUTE`, `MAX_REQUEST_CHARS`, `MAX_REQUEST_BODY_BYTES`, `RATE_LIMIT_HMAC_SECRET` | Per-IP quotas (keyed HMAC-SHA256 IP hashing), payload size guards (`65536` bytes / `12000` chars) |
| **Redis & Operations** | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `ADMIN_USAGE_TOKEN`, `BRIEFREADY_MAINTENANCE_MODE`, `SCHEMA_CAPABILITY_CACHE_TTL_SECONDS` | Distributed atomic quota/replay store (fail-closed in production), admin metrics header auth (`X-Admin-Token`), maintenance cutover mode, capability probe cache TTL |
| **Turnstile Bot Check** | `TURNSTILE_ENABLED`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_ALLOWED_HOSTNAMES`, `TURNSTILE_EXPECTED_ACTION`, `TURNSTILE_REVIEW_ACTION`, `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION` | Endpoint-isolated Cloudflare Turnstile verification (`briefready_analyze` vs `briefready_review`) |
| **Supabase Auth & DB** | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWT_SECRET`, `SUPABASE_JWKS_TTL_SECONDS`, `SUPABASE_TIMEOUT_SECONDS` | Asymmetric JWKS JWT verification, caller-JWT PostgREST persistence, and server-only `SUPABASE_SECRET_KEY` for the two public client-review RPCs (never exposed to frontend) |

### Frontend (`frontend/.env.local`)

| Variable | Purpose |
| :--- | :--- |
| `NEXT_PUBLIC_API_BASE_URL` | FastAPI backend origin (`http://127.0.0.1:8000` locally) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Public Cloudflare Turnstile widget site key |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public Supabase Auth project URL & publishable key (omit for local-only mode) |
| `NEXT_PUBLIC_PASSWORD_RECOVERY_ENABLED`, `NEXT_PUBLIC_MAINTENANCE_MODE` | Optional UI password recovery link toggle and maintenance screen flag |
| `NEXT_PUBLIC_DEMO_EMAIL`, `NEXT_PUBLIC_DEMO_PASSWORD` | Optional public demo login card on `/login` (shown only when both are configured) |

---

## Supabase Setup & Database Migrations (`001`–`013`)

Apply SQL migrations from [`supabase/migrations/`](supabase/migrations) **strictly in numerical order** in Supabase SQL Editor or via your release procedure. Full setup and staged cutover instructions are documented in [`docs/supabase-setup.md`](docs/supabase-setup.md) and [`docs/deployment.md`](docs/deployment.md).

> [!NOTE]
> All `001`–`013` migrations have been applied to the active Production Supabase instance and verified via `/ready` (`all_capabilities_ready: true`). For fresh Supabase environments, apply `001`–`013` strictly in order and run `deployment_preflight.py --mode offline-repo` before deploying.

| Migration | Phase / Purpose | Key Objects & Security Changes |
| :--- | :--- | :--- |
| `001` | Core Auth & Projects | `public.profiles`, `public.projects`, `handle_new_user()`, `set_updated_at()`, `FORCE ROW LEVEL SECURITY` |
| `002` | Client Review Portal | `client_review_links`, `client_review_responses`, allowlisted `snapshot_payload`, `get_public_client_review`, `submit_public_client_review` |
| `003` | Review Permission Hardening | Hardened `crl_update_own` RLS check and column-level `UPDATE (applied_to_ledger, applied_at)` only on `client_review_responses` |
| `004` | Server Gateway RPC (Transitional) | Grants `EXECUTE` on public review RPCs to `service_role` during backend rollout |
| `005` | Final Review RPC Lockdown | Revokes `PUBLIC`/`anon`/`authenticated` `EXECUTE` on public review RPCs (server gateway only) |
| `006` | Trigger Execution Lockdown | Revokes direct `EXECUTE` on `handle_new_user()` and `set_updated_at()` |
| `007` | Immutable Project Revisions | Canonical SHA-256 `compute_project_state_hash()`, `project_revisions`, immutability triggers, atomic initial/checkpoint/draft/approve/discard/restore RPCs |
| `008` | Revision Invariant Enforcement | Catch-up backfill, strict revision pointer invariants, revokes direct `INSERT` on `public.projects` |
| `009` | Feedback Intelligence (Phase 2) | `feedback_analysis_batches`, `feedback_analysis_batch_responses`, `feedback_proposals`, quote verification & provenance triggers |
| `010` | Feedback-Revision Lineage (Phase 3) | `project_revision_feedback_links`, eligibility checks, duplicate-application index `idx_prfl_one_approved_proposal`, `create_feedback_revision_draft` |
| `011` | Draft Baselines & Metadata (Phase 4) | Pre-draft `base_snapshot_schema_version`, `base_snapshot_state`, `base_project_metadata`, and persistent `review_metadata` |
| `012` | Read-Only Schema Probe | `get_briefready_schema_capabilities()` inspecting `pg_catalog.*` only for `/ready` & fail-closed gates |
| `013` | Proposal Edit Preservation (RC Fix) | Updates `triage_feedback_proposal` so `accepted`/`rejected`/`pending` transitions preserve saved `owner_edited_title`, `owner_edited_description`, notes, and `linked_decision_id` |

---

## Gemini Integration & Privacy Disclosure

- Google Gemini (`gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, `max_retries=0`, `timeout=180s`, structured output) runs **exclusively** on user-initiated, privacy-acknowledged actions: `POST /api/analyze`, `POST /api/projects/{id}/feedback/analyze`, and `POST /api/projects/{id}/feedback/batches/{batch_id}/generate-draft`.
- BriefReady displays explicit privacy notices before every Gemini request, redacts secrets/raw text from logs, and validates all structured AI outputs deterministically in Python (`evidence.py`, `feedback_decomposer.py`, `feedback_updater.py`)—never falling back to unvalidated free-form JSON.
- See [`docs/AI_USAGE.md`](docs/AI_USAGE.md) and [`docs/quota-management.md`](docs/quota-management.md).

---

## Walkthrough Tutorial v3 Assets

Tutorial v3 covers the complete 19-topic BriefReady workflow across **12 chapters (`06:00`, `1280×720` H.264 + AAC)** recorded cleanly against the isolated local demo stack using deterministic demo responders and offline Windows SAPI5 TTS (zero live Gemini calls or staging/production database writes):

- **Video (MP4):** [`frontend/public/tutorial/briefready-walkthrough-v3.mp4`](frontend/public/tutorial/briefready-walkthrough-v3.mp4)
- **Thumbnail (1280×720 PNG):** [`frontend/public/tutorial/thumbnail.png`](frontend/public/tutorial/thumbnail.png)
- **Subtitles:** [`captions.vtt`](frontend/public/tutorial/captions.vtt) · [`captions.srt`](frontend/public/tutorial/captions.srt)
- **Chapters & Transcript:** [`chapters.vtt`](frontend/public/tutorial/chapters.vtt) · [`transcript.md`](frontend/public/tutorial/transcript.md) *(includes Tutorial v2 archival history at commit `7450e13`)*
- **Player Component & Chapter Metadata:** [`TutorialPlayer.tsx`](frontend/src/components/tutorial/TutorialPlayer.tsx) · [`tutorialChapters.ts`](frontend/src/lib/tutorialChapters.ts)
- **Reproducible Local Generator:** [`scripts/record_tutorial_v3.py`](scripts/record_tutorial_v3.py) · [`scripts/tutorial_v3_driver.mjs`](scripts/tutorial_v3_driver.mjs) · [`scripts/tutorial_v3_demo_server.py`](scripts/tutorial_v3_demo_server.py) · [`scripts/tutorial_v3_script.py`](scripts/tutorial_v3_script.py)

---

## Deployment Overview & Production URLs

- **Live Frontend (Vercel):** `https://brief-ready-indol.vercel.app` (`Root Directory: frontend`, public `NEXT_PUBLIC_*` variables only)
- **Active Live Backend (Render Free Web Service — Oregon):** `https://briefready-j8gb.onrender.com` (`Root Directory: backend`, `gemini-3.5-flash-lite`, `GEMINI_TIMEOUT_SECONDS=180.0`, Upstash Redis, Cloudflare Turnstile, Supabase Auth + `SUPABASE_SECRET_KEY` public-review RPC gateway)
- **Legacy Blueprint (`render.yaml`):** Retained for historical Singapore reference only; production Oregon deployment is managed directly via Render Dashboard per [`docs/deployment.md`](docs/deployment.md).

---

## Testing & Verification

All unit, API, UI, and embedded PostgreSQL (`PGlite`) test suites run completely **offline** with mocked AI clients, in-memory stores, and React Testing Library:

```powershell
# 1. Backend tests (111 tests), offline migration preflight & dependency check
cd backend
python -m pytest tests -q
python scripts/deployment_preflight.py --mode offline-repo
python -m pip check

# 2. Frontend typecheck, unit/UI/PGlite DB tests (102 tests / 20 files) & production build
cd ..\frontend
npm.cmd run typecheck
npm.cmd test -- --run
npm.cmd run build

# 3. Repository hygiene check
cd ..
git diff --check
```

### End-to-End Playwright Suite (`14 tests`)

[`frontend/playwright.config.ts`](frontend/playwright.config.ts) starts Next.js automatically on `http://localhost:3000` with Supabase disabled, while non-mocked specs in `tests/e2e/workflow.spec.ts` expect a local offline FastAPI server listening on `127.0.0.1:8000` (`APP_ENV=test`, `TURNSTILE_ENABLED=false`). Start the test backend in one terminal and run `npm.cmd run test:e2e` in `frontend/` to execute all `14` E2E specs (`7` route-mocked E2E specs pass without a local backend process). See [`docs/testing.md`](docs/testing.md) for details.

---

## Troubleshooting

| Symptom | Likely Cause & Resolution |
| :--- | :--- |
| **"Waking API..." banner stays visible locally** | Ensure FastAPI is running on `http://127.0.0.1:8000` and `frontend/.env.local` sets `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000`. |
| **PowerShell blocks `npm` (`running scripts is disabled`)** | Invoke `npm.cmd` instead of `npm`, or use Command Prompt (`cmd`). |
| **`POST /api/analyze` blocked in UI** | Check privacy disclosure checkbox and confirm `BackendConnectionStatus` shows `API Connected` + `Gemini Ready` (for live AI). Use **Run Illustrative Sample Demo** when `GEMINI_API_KEY` is unset locally. |
| **Playwright E2E tests fail with `ERR_CONNECTION_REFUSED`** | Start the local offline backend (`APP_ENV=test`, `TURNSTILE_ENABLED=false`, `uvicorn app.main:app --port 8000`) before running `npm.cmd run test:e2e`. |
| **Production schema capability `503 FEATURE_MIGRATION_PENDING`** | Apply pending SQL migrations in `001`–`013` order and run `NOTIFY pgrst, 'reload schema';` in Supabase SQL Editor. |

---

## Documentation Index

- [`docs/architecture.md`](docs/architecture.md) — System topology, cold-start wake-up lifecycle, parity modules, and revisions/feedback architecture
- [`docs/api-contract.md`](docs/api-contract.md) — Full FastAPI endpoint, revision, feedback intelligence, and client review portal schemas
- [`docs/AI_USAGE.md`](docs/AI_USAGE.md) — Gemini usage boundaries, deterministic subsystems, and data handling rules
- [`docs/security.md`](docs/security.md) — Request hardening, HMAC IP rate limiting, Turnstile action isolation, and RLS controls
- [`docs/supabase-setup.md`](docs/supabase-setup.md) — Supabase Free Plan configuration, migrations `001`–`013`, and environment splits
- [`docs/deployment.md`](docs/deployment.md) — Render Oregon + Vercel rollout, phased maintenance-window deployment (`007`–`013`), and rollback playbooks
- [`docs/operations.md`](docs/operations.md) — Health/readiness checks, `/api/admin/usage`, and failure responses
- [`docs/quota-management.md`](docs/quota-management.md) — Gemini free-tier quota guardrails and distributed Redis leases
- [`docs/testing.md`](docs/testing.md) — Complete offline test & `PGlite` PostgreSQL verification matrix
- [`docs/contributions.md`](docs/contributions.md) — Engineering parity and secret-hygiene rules
- [`SECURITY.md`](SECURITY.md) — Vulnerability disclosure policy
