# BriefReady

**Understand the request before building the project.**

BriefReady is an evidence-grounded AI project-scoping intelligence platform that converts informal client emails and chat requests into structured, editable, and verifiable project briefs.

---

## 1. Problem Statement

Freelancers, independent developers, and small software teams frequently receive initial project requests as brief chat messages or unstructured emails—for example:

> *"Build a modern e-commerce website with payment integration. Customers should be able to view products and buy online. Make it fast, user-friendly, and complete it ASAP."*

Requests like this omit critical engineering and delivery details: exact deliverables, page or screen counts, payment providers, shipping and inventory rules, content ownership, technical constraints, calendar deadlines, and acceptance criteria. Guessing those missing details creates scope creep, missed expectations, and costly rework.

---

## 2. Proposed Solution

BriefReady turns an informal client message into a structured scoping analysis where **AI-generated assumptions are never presented as client-confirmed requirements**.

Instead of asking a language model to freely write a full specification, BriefReady uses Google Gemini to extract structured requirement candidates with verbatim source quotations, then runs deterministic Python verification and rule-based NLP analysis to expose ambiguities, missing decisions, potential contradictions, and dependency chains before assembling an editable brief.

---

## 3. Intended Users

- Freelancers and independent software developers
- Web designers and frontend/full-stack engineers
- Small software teams and digital agencies
- Clients commissioning scoped digital projects

---

## 4. Core Features

- **Verbatim Evidence Verification:** Every `CONFIRMED` or `UNCLEAR` requirement links to an exact quotation verified in Python with start/end character offsets, including multiple occurrences. Unverified quotations are downgraded from `CONFIRMED` and flagged for review.
- **Contextual Ambiguity Analysis:** Detects subjective or unmeasured terms (e.g., *modern*, *fast*, *ASAP*, *user-friendly*, *scalable*, *secure*) while checking whether nearby metrics already clarify them.
- **Domain-Specific Missing-Decision Detection:** Evaluates requests against tailored checklists for `website`, `ecommerce`, `mobile_app`, `software_platform`, and `general` projects without fabricating source quotes.
- **Potential Contradiction Detection:** Flags numerical, date, and operational tensions (such as conflicting page counts or strictly offline operation paired with real-time cloud sync) as *"Potential contradiction — needs review"*.
- **Decision Dependencies & Transparent Prioritisation:** Maps downstream impacts (e.g., payment functionality -> payment gateway -> payment methods) and assigns explainable `HIGH`, `MEDIUM`, and `LOW` priorities.
- **Prioritised Clarification Workspace:** Generates targeted client questions tied to unresolved decisions, keeping internal developer notes strictly separate from explicitly confirmed client answers.
- **Deterministic Editable Project Brief & Checklist:** Builds a 10-section editable project brief and interactive deliverables checklist where unconfirmed items stay marked **To be confirmed**, with copy, `.md`/`.txt` download, and browser print/PDF export.

---

## 5. Requirement Classification System

| Classification | Meaning | Evidence Rule |
| :--- | :--- | :--- |
| **CONFIRMED** | Explicitly stated in the request with clear, actionable scope | Must have an exact, Python-verified verbatim quotation (`evidence_verified: true`) |
| **UNCLEAR** | Mentioned in the request, but lacks measurable bounds or concrete details | Backed by a verbatim quotation (or downgraded here if a model quote fails verification) |
| **MISSING** | Important scoping or delivery decision absent from the request | Tracked in `missing_decisions`; never assigned a fabricated source quotation |

---

## 6. Evidence Verification Concept

In `backend/app/intelligence/evidence.py`, BriefReady treats model-proposed quotations and offsets as untrusted:

1. Exact substring matching runs in Python (`str.find`) against the unaltered `original_request` string.
2. All non-overlapping occurrences are recorded with verified `start`, `end`, and `matched_text` values.
3. Fuzzy matching is never accepted as proof of confirmed scope.
4. Any `CONFIRMED` candidate whose quotation cannot be matched verbatim is automatically downgraded to `UNCLEAR` with a `verification_note` and surfaced in `analysis_warnings`.

---

## 7. Decision Debt & Contradiction Analysis

- **Decision Debt:** In BriefReady, *Decision Debt* refers strictly to the count and accumulation of unresolved scoping items (`missing_decisions` + `unclear_requirements`)—never a fabricated financial estimate or project-failure percentage.
- **Potential Contradictions:** `backend/app/intelligence/contradictions.py` combines deterministic checks (page-count vs. named-page lists, offline vs. real-time cloud sync, conflicting dates) with LLM-assisted semantic candidates, validates that referenced requirement IDs exist, verifies supporting quotes for both sides, and marks every candidate `needs_human_review: true`.

---

## 8. End-to-End Workflow

1. **Landing Page (`/`):** Presents product purpose, classification rules, and AI processing disclosure.
2. **Project Request Workspace (`/workspace`):** User enters an original request (up to 12,000 characters) or selects one of three illustrative sample presets.
3. **Intelligence Dashboard (`/dashboard`):** Split-view showing the original request with clickable multi-occurrence evidence highlights on the left, and five structured tabs (`Overview`, `Requirements`, `Evidence`, `Decisions`, `Contradictions`) with real counts and explicit manual classification overrides on the right.
4. **Client Clarification Workspace (`/clarifications`):** User reviews prioritised questions, adds private developer notes, drafts answers from optional suggestions, and explicitly marks client-confirmed responses to rebuild the working brief.
5. **Editable Project Brief (`/brief`):** User edits the 10-section brief, updates the deliverables checklist, copies the full brief or client questions, downloads `.md`/`.txt`, or prints/saves as PDF.

---

## 9. System Architecture & Live Production Topology

### Live Production Stack
- **Frontend (Vercel):** [`https://brief-ready-indol.vercel.app`](https://brief-ready-indol.vercel.app) (`frontend/`), configured with `NEXT_PUBLIC_API_BASE_URL` pointing to the active Oregon backend and `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.
- **Active Production Backend (Render Free Web Service — Oregon / US West):** Service `briefready-api-oregon` at [`https://briefready-j8gb.onrender.com`](https://briefready-j8gb.onrender.com), managed separately in the Render Dashboard (`GEMINI_MODEL=gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0`).
- **Original Legacy Backend (Retained — Render Free Web Service — Singapore):** Service `briefready-api` at [`https://briefready-api-n3c9.onrender.com`](https://briefready-api-n3c9.onrender.com), matching the checked-in `render.yaml` Blueprint (retained as the original service; not deleted or rewritten).
- **Distributed State & Bot Protection:** Upstash Redis (`upstash-redis`, `upstash-ratelimit`) for atomic rate limits, global daily/per-minute Gemini quotas, concurrency leases, and Turnstile token replay protection; Cloudflare Turnstile (`TURNSTILE_ENABLED=true`) on live `/api/analyze` requests.

### Processing Pipeline

```mermaid
flowchart LR
    User["User Browser (Next.js on Vercel)"] -->|"POST /api/analyze (Turnstile + Ack) or /api/analyze/demo"| Guard["Middleware & Guards (Body Size, CF-Connecting-IP, Rate Limit, Turnstile, Redis Quota)"]
    Guard -->|"Protected Request"| Orch["Analysis Pipeline (app/services/analyzer.py)"]
    Orch -->|"JSON Structured Output (ThinkingLevel.LOW, 180s timeout)"| Gemini["Google Gemini API (google-genai)"]
    Gemini -->|"Pydantic-Validated JSON"| Ev["Evidence Verification (evidence.py)"]
    Ev --> Amb["Ambiguity NLP (ambiguity.py)"]
    Ev --> Miss["Domain Checklists (missing_info.py)"]
    Ev --> Con["Contradiction Checks (contradictions.py)"]
    Miss --> Dep["Dependencies & Priority (dependencies.py, prioritisation.py)"]
    Con --> Que["Clarification Questions (questions.py)"]
    Dep --> Que
    Que --> Brief["Deterministic Brief Builder (brief_builder.py)"]
    Brief -->|"AnalysisResponse JSON"| User
    User -->|"POST /api/brief/rebuild"| Brief
```

---

## 10. Technology Stack

- **Frontend:** Next.js 15 (App Router), React 19, TypeScript (strict mode), Tailwind CSS, Lucide icons, Vitest, React Testing Library, Playwright.
- **Backend:** Python 3.12, FastAPI, Uvicorn, Pydantic v2, `pydantic-settings`, `python-dotenv`, HTTPX, Pytest.
- **AI & NLP:** Google Gemini API via the official `google-genai` Python SDK (`GEMINI_MODEL=gemini-3.5-flash-lite` recommended in production, `ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0`, `max_output_tokens=4096`, structured JSON schema `LLMExtractionOutput`, `temperature=0.1`, `GEMINI_MAX_RETRIES=0`, SDK `attempts=1`, `tools=None`) + deterministic Python Pydantic validation & NLP/regex verification.
- **Deployment Targets:** Vercel (`frontend/vercel.json`) for the frontend and Render (Oregon dashboard service `briefready-api-oregon` active; Singapore `render.yaml` Blueprint `briefready-api` retained as original service).

---

## 11. Project Directory Structure

```text
D:\Project\BriefReady\
├── .github\
│   ├── ISSUE_TEMPLATE\
│   ├── workflows\ci.yml
│   └── pull_request_template.md
├── backend\
│   ├── app\
│   │   ├── api\routes.py
│   │   ├── core\{config.py, logging.py}
│   │   ├── intelligence\
│   │   │   ├── extraction.py
│   │   │   ├── evidence.py
│   │   │   ├── ambiguity.py
│   │   │   ├── missing_info.py
│   │   │   ├── contradictions.py
│   │   │   ├── dependencies.py
│   │   │   ├── prioritisation.py
│   │   │   ├── questions.py
│   │   │   └── brief_builder.py
│   │   ├── schemas\analysis.py
│   │   ├── services\{analyzer.py, sample_data.py}
│   │   └── main.py
│   ├── tests\{test_api.py, test_intelligence.py}
│   ├── .env.example
│   └── requirements.txt
├── docs\
│   ├── AI_USAGE.md
│   ├── api-contract.md
│   ├── architecture.md
│   ├── contributions.md
│   ├── deployment.md
│   ├── operations.md
│   ├── quota-management.md
│   ├── security.md
│   └── testing.md
├── frontend\
│   ├── public\briefready-mark.svg
│   ├── src\
│   │   ├── app\
│   │   ├── components\{landing, intake, analysis, evidence, decisions, clarification, brief, ui}
│   │   ├── contexts\AnalysisContext.tsx
│   │   ├── hooks\useClipboard.ts
│   │   ├── lib\{api.ts, exportBrief.ts, samples.ts, utils.ts}
│   │   └── types\analysis.ts
│   ├── tests\{briefready.test.tsx, setup.ts, e2e\workflow.spec.ts}
│   ├── .env.example
│   ├── package.json
│   └── vercel.json
├── test-data\sample_requests.json
├── .gitignore
├── README.md
└── render.yaml
```

---

## 12. Windows Setup & Local Execution

### Prerequisites

- **Python 3.12 Conda Environment:** Existing environment at `D:\project_env` (Python `3.12.15`). Do not create a duplicate Conda environment or `.venv` folder inside the repository.
- **Node.js & npm:** **Node.js 24 LTS** (`v24.10.0` / `npm 11.6.1` verified locally). Note: if Windows PowerShell `ExecutionPolicy` blocks `npm.ps1`, run `npm.cmd` and `npx.cmd` instead.
- **Google Gemini API Key:** Required for live analysis via `POST /api/analyze`.

### Backend Installation (`D:\project_env`)

```powershell
conda run -p D:\project_env python -m pip install -r D:\Project\BriefReady\backend\requirements.txt
```

### Environment Configuration (`backend/.env` & `frontend/.env.local`)

Create `backend/.env` from the example template:

```powershell
Copy-Item D:\Project\BriefReady\backend\.env.example D:\Project\BriefReady\backend\.env
```

Edit `D:\Project\BriefReady\backend\.env` and supply your Gemini API key and model name (local development defaults to `APP_ENV=development` with in-memory rate-limit storage and `TURNSTILE_ENABLED=false`; for production on Render, Upstash Redis, Cloudflare Turnstile, `RATE_LIMIT_HMAC_SECRET`, and `ADMIN_USAGE_TOKEN` are mandatory):

```env
APP_ENV=development
GEMINI_API_KEY=<your_google_gemini_api_key>
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_DAILY_CALL_LIMIT=10
GEMINI_CALLS_PER_MINUTE=2
GEMINI_MAX_CONCURRENT_CALLS=1
GEMINI_MAX_OUTPUT_TOKENS=4096
GEMINI_MAX_RETRIES=0
GEMINI_TIMEOUT_SECONDS=180.0
CLIENT_ANALYSES_PER_MINUTE=3
CLIENT_ANALYSES_PER_DAY=10
FRONTEND_ORIGIN=http://localhost:3000
ALLOWED_HOSTS=localhost,127.0.0.1
```

> Do not commit `backend/.env` or `frontend/.env.local`. Both are excluded by `.gitignore`. See [docs/security.md](docs/security.md), [docs/quota-management.md](docs/quota-management.md), and [docs/deployment.md](docs/deployment.md) for all production Upstash Redis and Cloudflare Turnstile variables.

### Frontend Installation & Configuration

```powershell
Copy-Item D:\Project\BriefReady\frontend\.env.example D:\Project\BriefReady\frontend\.env.local
cd D:\Project\BriefReady\frontend
npm ci
```

*(If PowerShell ExecutionPolicy blocks `npm.ps1`, substitute `npm.cmd ci` / `npm.cmd run dev`.)*

### Starting the Application (Two PowerShell Terminals)

**Terminal 1 — Backend (`http://localhost:8000`):**

```powershell
cd D:\Project\BriefReady\backend
conda run -p D:\project_env --no-capture-output python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

FastAPI interactive documentation: `http://localhost:8000/docs`

**Terminal 2 — Frontend (`http://localhost:3000`):**

```powershell
cd D:\Project\BriefReady\frontend
npm run dev
```

---

## 13. Available API Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Liveness status and non-secret Gemini/Turnstile flags |
| `GET` | `/ready` | Production dependency readiness (Redis, Turnstile, HMAC, CORS, Hosts) |
| `GET` | `/api/samples` | Returns the three illustrative sample request presets |
| `POST` | `/api/analyze` | Protected live Gemini extraction + deterministic brief generation |
| `POST` | `/api/analyze/demo` | Clearly labelled sample demo mode restricted to built-in sample presets |
| `POST` | `/api/brief/rebuild` | Rebuilds brief and checklist after manual reviews or confirmed client answers |
| `GET` | `/api/admin/usage` | Owner-only aggregated UTC daily metrics (`X-Admin-Token` header required) |

See [docs/api-contract.md](docs/api-contract.md) for full schemas and error codes.

---

## 14. Testing & Current Verification Status

### Test Commands

```powershell
# Backend (Pytest via D:\project_env)
cd D:\Project\BriefReady\backend
conda run -p D:\project_env python -m pytest -v

# Frontend (Node.js 24 LTS)
cd D:\Project\BriefReady\frontend
npm test
npm run typecheck
npm run build
npm run test:e2e
```

### Actual Verification Status

| Check | Status | Notes |
| :--- | :--- | :--- |
| Backend unit, API, security & 32-scenario evaluation suite (`pytest -v`) | **Passed (47/47)** | Executed in `D:\project_env` (`Python 3.12.15`); uses mocked Gemini/Upstash/Siteverify without requiring live credentials |
| Python dependency & security checks (`pip check`, `pip-audit`) | **Passed** | Zero broken requirements and zero known vulnerabilities across BriefReady's dependency closure |
| FastAPI server smoke test (`uvicorn`) | **Passed** | Verified `GET /health` (200), `GET /api/samples` (200), `POST /api/analyze/demo` (200), and `POST /api/brief/rebuild` (200) |
| Frontend install & security audit (`npm ci`, `npm audit`, `npm audit --omit=dev`) | **Passed (0 vulns)** | Verified with Node.js `v24.10.0` / `npm 11.6.1`; includes `postcss@^8.5.34` override & `vitest@4.1.12` |
| TypeScript strict check (`npm run typecheck`) | **Passed** | Zero errors under `strict: true` |
| Frontend unit & component suite (`npm test` / Vitest 4.1.12) | **Passed (5/5)** | Includes privacy acknowledgement, Turnstile, `429` Retry-After, and brief editing tests |
| Next.js production build (`npm run build`) | **Passed** | Built Next.js `15.5.29` static/App Router routes cleanly |
| Playwright E2E browser suite (`npm run test:e2e`) | **Passed (1/1)** | Executed in Chromium across all 8 screens (desktop & mobile) against live FastAPI + Next.js using Sample Demo Mode |
| Production Deployment (Vercel + Render Oregon + Live Gemini) | **Verified** | Live Gemini (`gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, `180s` timeout), Upstash Redis, and Cloudflare Turnstile verified via `https://brief-ready-indol.vercel.app` -> `https://briefready-j8gb.onrender.com` |

---

## 15. AI Disclosure, Privacy & Security

- **Gemini Free-Tier Disclosure:** Before live analysis, users must explicitly acknowledge that submitted text is processed via the **Google Gemini API** and that, on the Gemini Free Tier, Google may use submitted content to improve its products. Details are documented in [docs/AI_USAGE.md](docs/AI_USAGE.md).
- **Quota & Abuse Safeguards:** Per-IP minute/daily HMAC rate limiting, Cloudflare Turnstile bot verification, atomic Redis global minute/daily Gemini caps, distributed concurrency leases, body-size limits (`65536` bytes), output token caps (`4096`), and owner-only usage reporting (`GET /api/admin/usage`) are documented in [docs/security.md](docs/security.md) and [docs/quota-management.md](docs/quota-management.md).
- **Session-Scoped Handling:** BriefReady does not use a persistent database or user accounts for the MVP, and `backend/app/core/logging.py` logs metadata only (`analysis_id`, character count, requirement counts)—never raw client request text.
- **Security Policy & Reporting:** Responsible private disclosure instructions are documented in [SECURITY.md](SECURITY.md).
- **Automated Audits:** `.github/workflows/ci.yml` pins Actions to immutable commit SHAs, restricts `GITHUB_TOKEN` to `contents: read`, and enforces `pip-audit`, `npm audit`, secret scanning, Pytest, Vitest, Next.js build, and Playwright E2E checks. Weekly dependency alerts/updates are configured in `.github/dependabot.yml`.
- **Secret Handling:** Server secrets (`GEMINI_API_KEY`, `UPSTASH_REDIS_REST_TOKEN`, `TURNSTILE_SECRET_KEY`, `RATE_LIMIT_HMAC_SECRET`, `ADMIN_USAGE_TOKEN`) remain strictly server-side; `RATE_LIMIT_HMAC_SECRET` and `ADMIN_USAGE_TOKEN` enforce a `>= 32`-character minimum in production.

---

## 16. Team Members & Planned Responsibilities

- **Aadidev VS** — Technical Lead & Backend/AI Engineer
- **Varshini RV** — Frontend Developer & UI/UX Engineer

Full planned responsibility breakdown is maintained in [docs/contributions.md](docs/contributions.md).

---

## 17. Current Limitations & Roadmap

### Current Limitations
- No persistent database storage; refreshing the browser clears the active session.
- Live extraction depends on configuring a valid `GEMINI_API_KEY` and `GEMINI_MODEL`.
- Contradiction and dependency engines rely on rule-based heuristics paired with LLM extraction and always require human review.
- `eslint` / `eslint-config-next` are not listed in `frontend/package.json` `devDependencies`, so `npm run lint` is not yet enforced independently (`next build` still runs Next.js type/lint validation).

### Future Roadmap
- Automated ESLint enforcement in frontend development dependencies.
- Optional export templates (JSON scoping export, structured client sign-off diff view).
- Expanded domain checklists and configurable rule sets.

---

## 18. Contributing

See [docs/contributions.md](docs/contributions.md) and [.github/pull_request_template.md](.github/pull_request_template.md) before opening a pull request.

---

## 19. Licensing Status

No open-source `LICENSE` file is currently included in this repository pending approval from the project owners. **MIT License** is recommended if the team chooses to publish BriefReady as open-source software.
