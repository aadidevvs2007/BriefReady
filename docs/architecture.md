# BriefReady Architecture

BriefReady combines a protected single-call AI extraction boundary with deterministic Python/TypeScript scoping intelligence, a persistent Decision Ledger, a weighted Scope Risk & Readiness engine, and resilient cold-start backend lifecycle handling.

---

## System Topology

```mermaid
flowchart TB
    subgraph Client["Next.js 15 Frontend (Vercel: brief-ready-indol.vercel.app)"]
        UI["App Router Pages\n/ · /workspace · /dashboard · /clarifications\n/decisions · /readiness · /brief"]
        CTX["AnalysisContext\nShared Workspace & Merge Orchestration"]
        WAKE["useBackendWakeup Hook\n3s poll · 8s req timeout · 90s cap"]
        DET_FE["Deterministic TS Modules\ndecisionLedger.ts · readiness.ts · briefMerge.ts"]
        LS[("Browser localStorage\nUp to 12 Recent Projects")]
    end

    subgraph Backend["FastAPI Backend (Render Oregon: briefready-j8gb.onrender.com)"]
        ROUTES["FastAPI Routes & Middleware\n/health · /ready · /api/analyze*\n/api/brief/rebuild"]
        SEC["Security & Quota Layer\nTurnstile · Rate Limit · Global Quota"]
        EXT["extraction.py\nGemini 3.5 Flash-Lite (LOW Thinking)"]
        DET_BE["Deterministic Python Intelligence\nevidence · ambiguity · contradictions\ndependencies · missing_info · questions\nreadiness.py · brief_builder.py"]
    end

    subgraph Infra["External Services"]
        GEMINI[("Google Gemini API")]
        REDIS[("Upstash Redis")]
        TS["Cloudflare Turnstile"]
    end

    UI <--> CTX
    CTX --> DET_FE
    CTX <--> LS
    CTX <--> WAKE
    WAKE -->|"GET /health -> GET /ready"| ROUTES
    CTX -->|"POST (Strictly Gated until ready)"| ROUTES
    ROUTES --> SEC
    SEC <--> REDIS
    SEC <--> TS
    ROUTES --> EXT
    EXT <--> GEMINI
    ROUTES --> DET_BE
```

> [!NOTE]
> [`render.yaml`](../render.yaml) defines the **legacy Singapore Blueprint service** (`briefready-api` at `https://briefready-api-n3c9.onrender.com`). Current production routes Vercel (`NEXT_PUBLIC_API_BASE_URL`) to the **active Oregon Free Web Service** (`briefready-api-oregon` at `https://briefready-j8gb.onrender.com`).

---

## Request & Cold-Start Wake-Up Lifecycle

1. **Automatic Wake-Up Probing (`frontend/src/hooks/useBackendWakeup.ts`)**
   - On initialization, the frontend polls `GET /health` every `3000ms` (`WAKEUP_POLL_INTERVAL_MS`) with an `8000ms` per-request timeout (`WAKEUP_REQUEST_TIMEOUT_MS`) inside a `90000ms` wake-up window (`WAKEUP_MAX_WAIT_MS`).
   - Once `/health` responds, the hook verifies dependency readiness via `GET /ready`.
   - Resulting states: `"connecting"` (initial / polling), `"ready"` (`/ready` healthy), `"degraded"` (`/ready` reports HTTP `503` or unready dependencies), and `"error"` (timeout window exhausted or transport failure; retryable via `retry()`).

2. **Strict POST Gating (`frontend/src/components/intake/RequestWorkspace.tsx`, `AnalysisContext.tsx`)**
   - Live analysis (`POST /api/analyze`), sample demo analysis (`POST /api/analyze/demo`), and server-side brief rebuild (`POST /api/brief/rebuild`) are **disabled whenever `connectionState !== "ready"`** (including `"connecting"`, `"degraded"`, and `"error"`).
   - Client-side text entry, Decision Ledger updates, Readiness recalculation, route navigation, and manual brief edits remain uninterrupted, with input preserved and an informational startup banner (`BackendConnectionStatus`) notifying the user without auto-submitting requests on reconnect.

---

## Core Architectural Subsystems

### 1. Protected Extraction & Evidence Pipeline (`backend/app/`)
- **`intelligence/extraction.py`**: Invokes `google-genai` using `gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, `timeout=180.0`, `max_retries=0` (single attempt), `max_output_tokens=4096`, structured JSON schema enforcement. No other endpoint or subsystem invokes Gemini.
- **Deterministic Post-Processing**:
  - `evidence.py`: Verifies exact substrings and character positions against `original_request`.
  - `ambiguity.py`, `contradictions.py`, `dependencies.py`, `missing_info.py`: Identify vague phrasing, conflicting constraints, requirement dependencies, and domain decision gaps.
  - `prioritisation.py`, `questions.py`: Rank items and produce client clarification prompts.
  - `brief_builder.py`: Builds structured brief sections and deliverables checklists, incorporating confirmed answers and filtering `Rejected` decisions/requirements.
  - `readiness.py`: Python deterministic scoring engine using `Decimal(..., ROUND_HALF_UP)` to guarantee exact `.5` parity with `frontend/src/lib/readiness.ts`.

### 2. Decision Ledger & Readiness Parity (`frontend/src/lib/`)
- **`decisionLedger.ts`**: Maintains six lifecycle states (`Unresolved`, `Question Prepared`, `Awaiting Client`, `Confirmed`, `Rejected`, `Deferred`), category inference, audit `history` entries, and strict non-empty `clientResponse` validation before allowing `Confirmed`.
- **`readiness.ts`**: Evaluates weighted scores (`scope_clarity` `0.35`, `decision_completeness` `0.30`, `dependency_resolution` `0.20`, `delivery_definition` `0.15`), handles `Insufficiently Assessed` dimensions conservatively, applies open risk/decision caps (`64` for open `HIGH` risks; `84` for open `MEDIUM` risks or unclosed decisions; `69` / `84` for `2+` / `1` insufficient dimensions), and maps numeric scores (`ROUND_HALF_UP`) to `Not Ready` (`0–39`), `Needs Clarification` (`40–69`), `Ready for Estimation` (`70–84`), or `Ready for Agreement` (`85–100`).

### 3. Manual Edit Preservation & Stable Checklist Identity (`briefMerge.ts`, `persistence.ts`)
- **`briefMerge.ts`**:
  - Preserves manually customized brief fields (`editedBriefFields`) across deterministic rebuilds.
  - Compares incoming rebuilt content against prior auto-generated baselines when an edited field is impacted, creating reviewable `briefMergeConflicts` (`Keep My Edits` or `Use Rebuilt Section`).
  - Merges deliverables checklists using stable content/requirement-backed deletion keys (`req:<id>`, `custom:<id>`, `stem:<prefix>`, `title:<normalized>`) instead of positional `DEL-001` IDs, while safely migrating legacy deletions and isolating `DEL-CUSTOM-*` user items.
- **`persistence.ts`**: Stores active and recent sessions in browser `localStorage` (`ACTIVE_PROJECT_KEY`, `PROJECT_INDEX_KEY`, `PROJECT_KEY_PREFIX`, capped at `MAX_STORED_PROJECTS = 12`). There is no server-side database or multi-user persistence layer.
