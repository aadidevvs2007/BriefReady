# BriefReady Architecture

BriefReady combines a protected single-call AI extraction boundary with deterministic Python/TypeScript scoping intelligence, a persistent Decision Ledger, a weighted Scope Risk & Readiness engine, and resilient cold-start backend lifecycle handling.

---

## System Topology

```mermaid
flowchart TB
    subgraph Client["Next.js 15 Frontend (Vercel: brief-ready-indol.vercel.app)"]
        UI["App Router Pages\n/ · /login · /signup · /projects (Library)\n/workspace · /dashboard · /clarifications\n/decisions · /readiness · /brief · /review"]
        AUTH["AuthContext & Route Gate\nSupabase SSR Session · ProtectedRouteGate"]
        CTX["AnalysisContext\nCloud Sync · Archive · Revisions · Feedback Triage"]
        WAKE["useBackendWakeup Hook\n3s poll · 8s req timeout · 90s cap"]
        DET_FE["Deterministic TS Modules\ndecisionLedger.ts · readiness.ts · traceability.ts\nbriefMerge.ts · revisionDiff.ts · exportBrief.ts"]
        LS[("Browser localStorage\nOffline Sessions & Pending Cloud Recovery")]
    end

    subgraph Backend["FastAPI Backend (Render Oregon: briefready-j8gb.onrender.com)"]
        ROUTES["FastAPI Routes & Middleware\n/health · /ready · /api/analyze*\n/api/projects* · /revisions* · /feedback*"]
        JWT["auth.py\nSupabase JWKS / JWT Verification"]
        STORE["project_store.py\nPostgREST Caller-JWT Store & Canonical Hashing"]
        SEC["Security & Quota Layer\nTurnstile · Rate Limit · Global Quota · Maintenance"]
        EXT["Gemini Bounded Clients\nextraction.py · feedback_decomposer.py\nfeedback_updater.py (Gemini 3.5 Flash-Lite)"]
        DET_BE["Deterministic Python Intelligence\nevidence · ambiguity · contradictions\nreadiness.py · brief_builder.py · review_links.py"]
    end

    subgraph Infra["External Services"]
        GEMINI[("Google Gemini API")]
        REDIS[("Upstash Redis")]
        TS["Cloudflare Turnstile"]
        SUPA[("Supabase Auth & PostgreSQL\nprofiles · projects · project_revisions\nclient_review_links · feedback_* · FORCE RLS")]
    end

    UI <--> AUTH
    AUTH <--> SUPA
    UI <--> CTX
    CTX --> DET_FE
    CTX <--> LS
    CTX <--> WAKE
    WAKE -->|"GET /health -> GET /ready"| ROUTES
    CTX -->|"POST & Bearer Cloud CRUD (Gated until ready)"| ROUTES
    ROUTES --> JWT
    JWT --> SUPA
    ROUTES --> STORE
    STORE -->|"HTTPS PostgREST + Caller JWT (RLS)"| SUPA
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
- **`persistence.ts`**: Handles browser-local offline sessions (`MAX_STORED_PROJECTS = 12`), read-only discovery of legacy local projects for non-destructive cloud import (`loadAllLocalProjectsForMigration`), and per-user failed-save draft recovery (`briefready:v1:pending_cloud_draft:<userId>`).
- **`auth.py` & `project_store.py`**: Enforce dual-layer isolation when Supabase is configured—FastAPI verifies the caller's Supabase JWT locally against JWKS (`ES256`/`RS256`, `iss`, `aud="authenticated"`, `exp`), checks owner match in Python, and forwards the caller's verified JWT over HTTPS PostgREST to PostgreSQL where `FORCE ROW LEVEL SECURITY` (`(select auth.uid()) = owner_id`) isolates rows at the database layer as well. See [Supabase Setup Guide](supabase-setup.md).

### 4. Requirement Traceability & Scope Change Impact Analysis (`traceability.ts`, Stage 4 Assess)
- **`traceability.ts`**: Deterministically links requirements (`REQ-*`), source quotations, clarification questions, open gaps (`MIS-*`), Decision Ledger entries (`DEC-*`), explicit dependency edges (`DEP-*`), contradictions (`CON-*`), scope risks (`RSK-*`), and deliverable checklist items (`DEL-*`) with **zero Gemini calls**.
- Distinguishes **`explicit`** ID references, **`user_approved`** links (`traceabilityLinks`), and non-binding **`unapproved_suggestion`** candidates while exposing unlinked items and dangling references.
- **Scope Change Simulator**: Runs cycle-safe BFS traversal across approved explicit/user links to compute downstream ripple sequences, affected deliverables, deterministic affected-deliverable baseline workload aggregation (using optional user-entered `estimated_hours` on deliverables — never claiming incremental change rework hours or confusing unestimated items with `0` hours), projected Readiness impact via `readiness.ts`, and mandatory confirmation before persisting append-only application history `ScopeChangeRecord` entries (`scopeChangeHistory`, with no edit or delete actions exposed in the UI).
- **Confirmed Decision Preservation & Re-approval Separation**: If an applied scope change touches an already `Confirmed` decision, its original `status` and verbatim `clientResponse` remain intact and are flagged `needsReapproval: true` with an audit history event. An internal team review acknowledgement (`internalReviewAcknowledged: true`) does not satisfy `needsReapproval`; only an explicitly recorded non-empty client re-confirmation clears `needsReapproval` while archiving the original response in chronological decision history.

### 5. Client Review Portal & Persistent Cloud Collaboration (`review_links.py`, `/review`)
- **Capability Link Security**: Authenticated owners issue a 256-bit random token (`secrets.token_urlsafe(32)`) revealed **once** in a URL fragment (`/review#token=...`) so tokens stay out of server HTTP paths, query strings, `Referer` headers, and logs. `ClientReviewPortal` extracts the token on mount into tab-scoped `sessionStorage` (never `localStorage`), immediately removes `#token=...` from the address bar and browser history via `window.history.replaceState`, and clears the session token automatically on `404 REVIEW_UNAVAILABLE`. PostgreSQL stores only the 64-char SHA-256 hex `token_hash` (`client_review_links`).
- **Allowlisted Immutable Snapshots**: `build_allowlisted_review_snapshot` extracts strictly client-shareable project summary, selected requirements (`evidence_verified` quotes only), selected deliverables (optional hours default off), and non-private decision summary fields with a canonical SHA-256 `snapshot_hash` and `snapshot_version` (flushing pending cloud edits before issuing links). Internal notes, risk analysis, `needsReapproval` flags, `history`, conflicts, and owner PII are never persisted into the snapshot.
- **Privilege Boundary (`002_client_review_links.sql`)**: `anon` and `service_role` receive zero table privileges on `client_review_links` and `client_review_responses`. Owners manage links and mark responses applied via `FORCE ROW LEVEL SECURITY` (`auth.uid() = owner_id`). Public clients read and submit exclusively through two `SECURITY DEFINER` RPCs (`get_public_client_review`, `submit_public_client_review`) pinned to `search_path = ''` with no dynamic SQL, `FOR UPDATE` parent-row serialization, payload-verified idempotency (`submission_key` mismatches rejected with `IDEMPOTENCY_KEY_MISMATCH` / `409`), target item membership validation against `snapshot_payload`, and anti-enumeration `REVIEW_UNAVAILABLE` errors.
- **Snapshot Versioning & Decision Guardrail**: Subsequent project edits bump `projects.version` without mutating prior snapshots, flagging older links with `snapshot_is_latest = false`. Overall snapshot approvals (`approve_scope`) never auto-confirm individual Decision Ledger entries; decision-targeted client comments surface an explicit `"Record into Decision Ledger"` button invoking `applyClientReviewResponseToDecision` (and `recordDecisionClientReapproval` where `needsReapproval` is active).

### 6. Client Feedback Intelligence & Immutable Revisions (`007`–`013`)
- **Immutable Project Revisions (`007`–`008`, `project_revisions`):** Every project initializes Revision `#1` (`approved`), locks milestones via `/revisions/checkpoint`, enforces canonical SHA-256 `state_hash` verification, and supports non-destructive bidirectional restoration (`/revisions/{id}/restore`).
- **Evidence-Verified Feedback Decomposition (`009`, `feedback_decomposer.py`):** Decomposes selected client review comments into atomic proposals whose `verbatim_quote` must match character-for-character against the source comment (`feedback_analysis_batches`, `feedback_proposals`).
- **Triage Edit Preservation (`013`):** Owner edits saved via `Save Edit` (`owner_edited_title`, `owner_edited_description`, `owner_confirmation_note`, `linked_decision_id`) remain intact when transitioning a proposal to `accepted`, `rejected`, or `pending` (`triage_feedback_proposal`). Accepting a proposal stages a brief delta only—it never auto-confirms a Decision Ledger item.
- **Compact Schema Draft Generation & Baseline Verification (`010`–`011`, `feedback_updater.py`):** Uses a compact wire delta schema mapped into strict application-side semantic validation (preserving REQ-004 five-element booking workflow checks, Razorpay preference vs. pending gateway/onboarding distinction under `DEC-007`, unlinked `DEL-006` 5-page targets, manual brief edits, and confirmed decisions) stored as an unapproved `draft` revision with canonical `base_state_hash` verification before explicit owner approval (`/approve`) or safe replacement (`replace_existing_draft: true`).

### 7. Integrated Walkthrough Tutorial Player (`AppShell.tsx`, `TutorialPlayer.tsx`)
- **Single-Node Shell Integration**: `<TutorialPlayer />` mounts once inside `AppShell.tsx` alongside the persistent workspace shell while keeping `Navbar`, `WorkspaceSidebar`, and the written `OnboardingGuideModal` untouched.
- **Route & Auth Scoped Visibility**: Displays a compact bottom-left `Tutorial` launcher strictly on authenticated Project Library and 5-stage workspace routes (`/projects`, `/workspace`, `/dashboard`, `/clarifications`, `/decisions`, `/readiness`, `/brief`), hiding automatically (and pausing active playback cleanly) when navigating onto public, auth, or unauthenticated client review (`/review*`) routes.
- **Synchronized Local Static Assets**: Serves a self-contained `1280×720` (`H.264` + `AAC`, ~`11.3 MB`, faststart MP4) Tutorial v3 walkthrough video (`/tutorial/briefready-walkthrough-v3.mp4`) captured over the isolated local demo UI alongside a `1280×720` poster thumbnail (`/tutorial/thumbnail.png`), WebVTT & SRT captions (`/tutorial/captions.vtt`, `/tutorial/captions.srt`), WebVTT chapter cues (`/tutorial/chapters.vtt`), Markdown transcript (`/tutorial/transcript.md`), and typed metadata (`tutorialChapters.ts`) covering all 12 chapters (`00:00` -> `06:00` total; v2 retained in Git history at `7450e13`).
- **Zero-Autoplay State & Accessibility**: Preserves a single persistent `<video>` DOM element across `collapsed` -> `mini` (`<= 380px`) -> `maximized` (`role="dialog" aria-modal="true"`) states so playback position never resets, supports keyboard `Escape` minimization with focus restoration, and falls back gracefully with reload controls if media fails to load.
