# BriefReady

**Evidence-backed AI project scoping, Decision Ledger, Scope Risk & Readiness analysis, and deterministic brief builder for digital agencies, freelancers, and product engineering teams.**

BriefReady converts messy, ambiguous client project requests into verified requirements, traceable evidence highlights, tracked client decisions, deterministic scope readiness scores, targeted clarification workflows, and editable project briefs ready for estimation or agreement.

---

## Live Production Architecture

| Component | Host | URL / Configuration | Role |
| :--- | :--- | :--- | :--- |
| **Frontend Web App** | Vercel | [`https://brief-ready-indol.vercel.app`](https://brief-ready-indol.vercel.app) | Next.js App Router UI, Supabase Auth SSR sessions, Decision Ledger, Readiness Meter, cloud sync & local migration |
| **Active Production API** | Render (Oregon, US West — Free Web Service `briefready-api-oregon`) | [`https://briefready-j8gb.onrender.com`](https://briefready-j8gb.onrender.com) | Primary live FastAPI backend (`gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0`, `GEMINI_MAX_RETRIES=0`, `max_output_tokens=4096`) |
| **Auth & Cloud Storage** | Supabase Free Plan (PostgreSQL RLS + Auth) | Configured via `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL` | User accounts, `profiles` & `projects` JSONB storage with PostgreSQL `FORCE ROW LEVEL SECURITY` (`500 MB` DB, `50k` MAU, `7`-day inactivity pause) |
| **Legacy Blueprint API** | Render (Singapore — `render.yaml`, `briefready-api`) | [`https://briefready-api-n3c9.onrender.com`](https://briefready-api-n3c9.onrender.com) | Original Blueprint service retained separately; [`render.yaml`](render.yaml) describes this Blueprint rather than the active Oregon service |
| **Quota & Rate-Limit Store** | Upstash Redis | Configured via `REDIS_URL` | Shared daily Gemini quota, concurrency caps, and fixed-window client rate limits |
| **Bot Protection** | Cloudflare Turnstile | Configured via `TURNSTILE_SECRET_KEY` / `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Request verification prior to protected analysis routes when enabled |

> [!NOTE]
> The active Render Free Web Service sleeps when idle. BriefReady automatically wakes the API (`GET /health` -> `GET /ready`) and disables server POST actions until backend readiness is verified.

---

## Core Capabilities

1. **AI Requirement Extraction & Source Traceability (`POST /api/analyze`)**
   - Uses Google Gemini (`gemini-3.5-flash-lite` with `ThinkingLevel.LOW`, structured JSON output, single SDK attempt) to extract normalized requirements, implicit assumptions, project classification, and suggested acceptance criteria.
   - Verifies quoted evidence substrings against the client's raw text and computes character offsets cleanly without trusting raw AI counts.

2. **Deterministic Scoping Intelligence & Evidence Highlighting (`/dashboard`)**
   - Detects vague language phrases, conflicting requirement pairs, missing domain decisions (e.g., payments, hosting, deliverables, deadlines), and requirement dependency links deterministically in Python.
   - Interactive evidence highlighting maps requirements, vague terms, and contradictions directly back to the original client message, with direct risk/decision navigation links.

3. **Decision Ledger (`/decisions`)**
   - Converts unclear requirements, missing domain decisions, and contradictions into an accountable, persistent register tracked across six explicit lifecycle states:
     - `Unresolved` -> `Question Prepared` -> `Awaiting Client` -> `Confirmed` / `Rejected` / `Deferred`
   - **Confirmation Guardrail:** Marking a decision `Confirmed` strictly requires non-empty explicit client confirmation response text (enforced in both frontend validation and backend Pydantic schemas).
   - **Audit History:** Logs status transitions, confirmation answers, and scope rejections chronologically per decision.
   - **Rejected Scope Isolation:** Decisions marked `Rejected` separate linked requirements from confirmed active scope and exclude them from rebuilt briefs and active deliverables while retaining ledger traceability.

4. **Scope Risk & Readiness Meter (`/readiness`)**
   - Computes deterministic weighted readiness (`0–100`) and classification labels across four dimensions (with `ROUND_HALF_UP` `.5` parity between Python and TypeScript):
     - **Scope Clarity** (`35%`)
     - **Decision Completeness** (`30%`)
     - **Dependency Resolution** (`20%`)
     - **Delivery Definition** (`15%`)
   - **Classifications:** `0–39` **Not Ready**, `40–69` **Needs Clarification**, `70–84` **Ready for Estimation**, `85–100` **Ready for Agreement**.
   - **Guardrails & Blocker Caps:** Dimensions without signal are flagged `Insufficiently Assessed` rather than inflated (`>= 2` insufficient dimensions cap readiness at `69`; `1` caps readiness at `84`; `0` assessed returns `0` / `Not Ready`). Any open `HIGH` risk caps readiness at `64`; open `MEDIUM` risks or unclosed decisions cap readiness at `84`.
   - **Scope Boundary Disclaimer:** The Readiness Meter measures **scope completeness and decision closure**, *not* probability of project or engineering delivery success.

5. **Clarification Workspace (`/clarifications`) & Deterministic Brief Rebuild (`POST /api/brief/rebuild`)**
   - Organizes priority-ranked client clarification questions synced live with Decision Ledger states and allows reviewing requirement statuses before deterministically rebuilding the project brief with **zero additional Gemini calls**.

6. **Manual Brief Editing, Conflict Resolution & Stable Deliverables (`/brief`)**
   - Manually edited brief sections (`editedBriefFields`) survive deterministic rebuilds without being silently overwritten.
   - When new confirmed scope or rejected scope conflicts with a manually edited section, BriefReady surfaces explicit **Brief Merge Conflicts** (`Keep My Edits` vs. `Use Rebuilt Section`) for user resolution.
   - Deliverable checklist completion states (`confirmed`), user-added custom deliverables (`DEL-CUSTOM-*`), and removed items persist using content/requirement-derived deletion keys (`req:`, `custom:`, `stem:`, `title:`) rather than fragile positional IDs (`DEL-001`, `DEL-002`, etc.), with safe legacy migration.

7. **API Cold-Start Wake-Up UX & Strict POST Gating (`/workspace`)**
   - On mount, `useBackendWakeup` probes `GET /health` followed by `GET /ready` every `3s` (`8s` per-request timeout, `90s` max wake-up window) and surfaces `"connecting"`, `"ready"`, `"degraded"`, or `"error"` status with manual retry support.
   - All server-dependent POST submissions (live analysis, server sample demo, and brief rebuild) remain disabled whenever `connectionState !== "ready"` while keeping text entry, workspace navigation, and local editing completely responsive without data loss.

8. **User Accounts, Durable Cloud Persistence & Local Project Migration (`/login`, `/signup`, `/projects`)**
   - Uses **Supabase Auth** (`@supabase/ssr` Next.js 15 App Router SSR sessions + FastAPI JWKS verification) and **Supabase PostgreSQL** (`public.profiles` + `public.projects` with `FORCE ROW LEVEL SECURITY`) so each user owns and isolates their project workspaces across reloads and devices.
   - Supports **optimistic concurrency (`version`) conflict recovery**, per-user failed-save draft recovery, deterministic **Example Project creation (`POST /api/projects/example`, zero Gemini calls)**, and non-destructive idempotent **Local-to-Cloud migration (`POST /api/projects/migrate`)** for prior browser-local sessions.
   - *Offline Local Mode:* When Supabase environment variables are unset locally, BriefReady gracefully preserves browser-local sessions (`MAX_STORED_PROJECTS = 12`) without fake authentication. See [`docs/supabase-setup.md`](docs/supabase-setup.md) for live Supabase setup.

9. **Client Review Portal & Persistent Cloud Collaboration (`/brief` Share Action + `/review`)**
   - Inside Stage 5 (**Deliver**), authenticated cloud project owners can preview shared items, issue scoped 256-bit review links (`14`-day default expiry, revocable and replaceable at any time), and track persisted review statuses (`Pending Review`, `Approved`, `Changes Requested`, `Commented`, `Expired`, `Revoked`, plus `Outdated Snapshot` when edits occur later).
   - Tokens are transmitted via URL fragments (`/review#token=...`) and verified via `POST /api/public/reviews/*` with `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex, nofollow`. Only SHA-256 `token_hash` values are persisted in PostgreSQL (`supabase/migrations/002_client_review_links.sql` + `003_harden_client_review_permissions.sql`), with zero `anon` direct table privileges and column-scoped response `UPDATE (applied_to_ledger, applied_at)`.
   - Unauthenticated clients inspect a frozen, client-readable project scope document without a Turnstile challenge and submit Turnstile-protected feedback (`TURNSTILE_REVIEW_ACTION=briefready_review`) to **Approve Scope**, **Request Changes** (written reason required), or **Leave a Comment** without seeing internal notes, private risks, re-approval flags, or owner PII.
   - Overall scope approval never auto-confirms Decision Ledger items; decision-targeted client feedback must be explicitly reviewed and recorded by the owner into the Decision Ledger.

10. **Integrated Interactive Walkthrough Tutorial (`TutorialPlayer` in `AppShell`)**
   - A compact floating **Tutorial** launcher (`bottom-left`, zero-autoplay) appears strictly on authenticated workspace & Project Library routes (`/projects`, `/workspace`, `/dashboard`, `/clarifications`, `/decisions`, `/readiness`, `/brief`) and stays hidden on landing, auth, and public client `/review*` routes.
   - Expands smoothly between a **Corner Mini-Player** (play/pause, timeline scrubbing, WebVTT closed captions `CC`, chapter jump selector) and a **Maximized Walkthrough Modal** featuring all 9 chaptered walkthrough sections (`09:27`, `1280×720` H.264 + AAC MP4), synchronized clickable transcript cues (`frontend/public/tutorial/`), `Escape` minimization, and continuous single-`<video>` playback preservation.

11. **Multi-Layer Quota, Rate-Limit & Privacy Guardrails**
   - Supports Turnstile verification, fixed-window client IP rate limiting, daily global Gemini quota limits, concurrent extraction caps, strict payload/Pydantic bounds, zero raw-prompt logging, and explicit Gemini Free Tier privacy disclosure before submission.

---

## Workflow Overview

```mermaid
flowchart LR
    A["/workspace\nAPI Wake-up + Request Intake"] -->|GET /health -> GET /ready| B["POST /api/analyze\n(Gemini + Deterministic Pipeline)"]
    A -->|Backend ready + Sample| B2["POST /api/analyze/demo\n(Deterministic Fixture)"]
    B --> C["/dashboard\nEvidence, Risks & Conflicts"]
    B2 --> C
    C --> D["/decisions & /clarifications\n6-State Ledger + Client Responses"]
    D --> E["/readiness\nWeighted 4-Dimension Meter"]
    D -->|Deterministic Rebuild| F["POST /api/brief/rebuild\n(Zero Gemini Calls)"]
    F --> G["/brief\nConflict Merge, Checklists & Export"]
    G -->|Cloud Owner Share Link| H["/review#token=...\nAllowlisted Client Portal"]
    H -->|Persisted Client Feedback| D
```

---

## AI vs. Deterministic Boundaries

| Step / Feature | Powered by Google Gemini? | Notes |
| :--- | :--- | :--- |
| Live Request Extraction (`POST /api/analyze`) | **Yes** (`gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, structured JSON) | Single extraction call per live analysis; suggestions/questions derive from this payload |
| Sample Demo Analysis (`POST /api/analyze/demo`) | **No** (100% Deterministic Fixture) | Replays realistic structured extraction offline/without Gemini quota |
| Ambiguity, Contradictions & Dependency Detection | **No** (100% Deterministic Python) | Verified evidence quotes and substring indices computed locally |
| Decision Ledger (`/decisions`) & Clarifications (`/clarifications`) | **No** (100% Deterministic Client State) | Validates `Confirmed` guardrail locally and synchronizes with backend schemas |
| Scope Risk & Readiness Engine (`/readiness`) | **No** (100% Deterministic Python & TypeScript) | Exact weight/cap parity (`ROUND_HALF_UP`) across backend and frontend |
| Brief Rebuild (`POST /api/brief/rebuild`) & Merge Engine | **No** (100% Deterministic Python & TypeScript) | Reconstructs briefs, preserves manual edits, surfaces conflicts, merges checklists |
| User Accounts, Cloud Project CRUD, Example Project & Migration | **No** (Supabase Auth / PostgreSQL RLS / Deterministic Fixture) | Zero Gemini calls; protected by caller JWT verification and RLS owner policies |
| Client Review Links & Public Review Portal (`/review`) | **No** (SHA-256 Capability Hash / `SECURITY DEFINER` RPCs) | Zero Gemini calls; allowlisted immutable snapshot; rate-limited + Turnstile-protected |

For complete disclosure rules, see [`docs/AI_USAGE.md`](docs/AI_USAGE.md).

---

## Tech Stack

- **Frontend:** Next.js 15 (`App Router`), React 19, TypeScript, Tailwind CSS, `@supabase/ssr`, `docx`, `unpdf`
- **Backend:** FastAPI, Pydantic v2, Google Gen AI SDK (`google-genai`), Redis (`redis`), `PyJWT` (`cryptography`)
- **Database & Auth:** Supabase Auth + PostgreSQL (Row Level Security, column-level update hardening & scoped review RPCs via `supabase/migrations/001_init_profiles_and_projects.sql`, `002_client_review_links.sql`, and `003_harden_client_review_permissions.sql`)
- **Testing & CI:** Pytest, Vitest + React Testing Library, Playwright E2E, `tsc --noEmit`, `pip check`, GitHub Actions security & secret scanning

---

## Local Development Setup

### Prerequisites
- Python 3.12+ (virtual environment or conda environment)
- Node.js 20+ (`npm`)
- Optional for live AI calls: Google Gemini API key (`GEMINI_API_KEY`)

### 1. Backend Setup

```bash
# Create and activate a Python virtual environment (example)
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux:        source .venv/bin/activate

pip install -r backend/requirements.txt

# Configure local environment (never commit .env!)
cp backend/.env.example backend/.env

# Start FastAPI locally on http://localhost:8000
uvicorn app.main:app --app-dir backend --reload --port 8000
```

> [!TIP]
> Without `GEMINI_API_KEY`, local backend endpoints `/health`, `/ready` (in non-production mode), `/api/samples`, `/api/analyze/demo`, and `/api/brief/rebuild` still run deterministically so you can explore and test the full workflow locally.

### 2. Frontend Setup

```bash
npm --prefix frontend install

# Configure frontend environment
cp frontend/.env.example frontend/.env.local

# Start Next.js locally on http://localhost:3000
npm --prefix frontend run dev
```

Set `NEXT_PUBLIC_API_BASE_URL=http://localhost:8000` in `frontend/.env.local` for local development (production Vercel deployments point `NEXT_PUBLIC_API_BASE_URL` to `https://briefready-j8gb.onrender.com`).

---

## Verification & Test Suites

BriefReady validates backend intelligence parity, schema constraints, wake-up/POST gating UX, brief merge preservation, security protections, and end-to-end user journeys offline without calling live Gemini:

```bash
# Backend tests (68/68) & dependency integrity
python -m pytest backend/tests
python -m pip check

# Frontend typecheck, unit/integration & DB security tests (52/52), and production build
npm --prefix frontend run typecheck
npm --prefix frontend test
npm --prefix frontend run build

# End-to-end workflow tests (9/9 via Playwright)
npm --prefix frontend run test:e2e
```

See [`docs/testing.md`](docs/testing.md) for the test matrix and module breakdown.

---

## Repository Structure

```text
BriefReady/
├── backend/
│   ├── app/
│   │   ├── api/routes.py                  # FastAPI routes (/health, /ready, /api/analyze*, /api/brief/rebuild)
│   │   ├── core/config.py                 # Environment settings & Gemini/Redis/Turnstile config checks
│   │   ├── intelligence/
│   │   │   ├── extraction.py              # Structured Google Gemini extraction client (ThinkingLevel.LOW)
│   │   │   ├── evidence.py                # Substring offset & evidence verification
│   │   │   ├── ambiguity.py               # Vague term detection
│   │   │   ├── contradictions.py          # Conflicting requirement detection
│   │   │   ├── dependencies.py            # Requirement dependency graph builder
│   │   │   ├── missing_info.py            # Domain missing-decision detection
│   │   │   ├── prioritisation.py          # Scope prioritization rules
│   │   │   ├── questions.py               # Targeted clarification question generation
│   │   │   ├── readiness.py               # Deterministic weighted Scope Readiness engine
│   │   │   └── brief_builder.py           # Deterministic brief & deliverables builder
│   │   ├── schemas/analysis.py            # Pydantic request/response, Decision Ledger & Readiness contracts
│   │   └── services/                      # Analyzer orchestration, Redis quota, rate limiting, Turnstile, samples
│   └── tests/                             # 68 deterministic pytest cases across 7 suites
├── frontend/
│   ├── public/tutorial/                   # 9-chapter 1280x720 MP4 walkthrough, WebVTT chapters/captions & transcript
│   ├── src/
│   │   ├── app/                           # App Router pages (/, /projects, /workspace, /dashboard, /clarifications, /decisions, /readiness, /brief, /review)
│   │   ├── components/
│   │   │   ├── intake/                    # RequestWorkspace & TurnstileWidget (strict POST gating)
│   │   │   ├── status/                    # BackendConnectionStatus & StartupGate cold-start indicator
│   │   │   ├── analysis/                  # IntelligenceDashboard
│   │   │   ├── decisions/ & ledger/       # DecisionsView & DecisionLedgerView
│   │   │   ├── readiness/                 # RiskReadinessView, ReadinessGauge & TraceabilityImpactPanel
│   │   │   ├── clarification/             # ClarificationWorkspace
│   │   │   ├── brief/                     # EditableBriefView & ClientReviewSharePanel
│   │   │   ├── review/                    # ClientReviewPortal
│   │   │   ├── tutorial/                  # TutorialPlayer floating mini/maximized walkthrough player
│   │   │   └── evidence/                  # EvidenceHighlighter
│   │   ├── contexts/                      # AnalysisContext.tsx & AuthContext.tsx
│   │   ├── hooks/useBackendWakeup.ts      # /health -> /ready cold-start poller
│   │   └── lib/                           # api.ts, briefMerge.ts, decisionLedger.ts, readiness.ts, traceability.ts, tutorialChapters.ts, persistence.ts, exportBrief.ts
│   └── tests/                             # 52 Vitest unit/UI/DB tests + 9 Playwright E2E specs
├── docs/                                  # Architecture, AI Usage, API Contract, Testing, Security & Ops docs
├── render.yaml                            # Legacy Singapore Render Blueprint (https://briefready-api-n3c9.onrender.com)
└── SECURITY.md                            # Private vulnerability reporting policy
```

---

## Documentation Index

- [`docs/architecture.md`](docs/architecture.md) — System topology, cold-start wake-up sequence, and module breakdown
- [`docs/api-contract.md`](docs/api-contract.md) — Endpoint request/response contracts, error shapes, and readiness probes
- [`docs/AI_USAGE.md`](docs/AI_USAGE.md) — Exact AI boundaries, Gemini model settings, and privacy guarantees
- [`docs/testing.md`](docs/testing.md) — Offline backend, frontend, build, Playwright E2E, and secret-scan verification
- [`docs/deployment.md`](docs/deployment.md) — Production Vercel + Oregon Render (`briefready-api-oregon`) vs legacy Singapore (`render.yaml`) guide
- [`docs/operations.md`](docs/operations.md) — Health probes, monitoring, incident & quota handling
- [`docs/security.md`](docs/security.md) — Production security controls, Turnstile, Redis fail-closed semantics, and privacy
- [`docs/quota-management.md`](docs/quota-management.md) — Quota exhaustion mitigation and Redis enforcement
- [`docs/contributions.md`](docs/contributions.md) — Contribution workflow and engineering guardrails
- [`SECURITY.md`](SECURITY.md) — Responsible vulnerability disclosure policy

---

## Known Limitations

- **Cloud Storage Requires Supabase Configuration; Local Fallback Remains Device-Local:** When `SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_URL` are configured, project workspaces and Client Review Links persist cross-device in PostgreSQL under RLS; when left unconfigured in local development, projects remain browser-local (`localStorage` up to `12` projects) and cannot issue cloud review links.
- **In-App Review Notification (No Built-In Email Delivery):** BriefReady persists client review statuses and feedback responses directly in PostgreSQL (`supabase/migrations/002_client_review_links.sql`) without sending transactional emails automatically; project owners copy and share generated review links manually and view updates in **Deliver (`Share for review`)**.
- **Recorded Review Confirmation vs. E-Signature:** Client review approvals confirm the displayed snapshot hash for scoping collaboration and are not a legally binding electronic signature platform.
- **Render Free-Tier Cold Starts:** After idle periods on the active Render Free Web Service (`https://briefready-j8gb.onrender.com`), initial wake-up probes (`GET /health` -> `GET /ready`) can take tens of seconds before POST requests re-enable.
- **Scope Completeness vs. Delivery Probability:** The `0–100` Readiness score evaluates specification completeness, closed decisions, and dependency/risk clearance—not engineering feasibility, schedule accuracy, or team execution risk.
- **Live Gemini Quota Constraints:** Live AI extractions are subject to configured daily and concurrency caps as well as upstream Gemini Free Tier rate limits; deterministic Demo mode and manual workflows remain available locally when quota limits are reached.
