# BRIEFREADY — Final Product Documentation

**CodeAstra India 2026 — Round 3 Submission**

| Metadata | Value |
| :--- | :--- |
| **Product** | BriefReady — Evidence-Grounded Client Scoping & Feedback Intelligence Platform |
| **Version / Commit** | `v0.2.0` (`main` @ `76c57a3`) |
| **Team Leader** | Aadidev VS (`aadidevvs2007@gmail.com`) |
| **Team Member** | Varshini RV |
| **Live Frontend** | [https://brief-ready-indol.vercel.app](https://brief-ready-indol.vercel.app) |
| **Live Backend API** | [https://briefready-j8gb.onrender.com](https://briefready-j8gb.onrender.com) |
| **Source Repository** | [https://github.com/aadidevvs2007/BriefReady](https://github.com/aadidevvs2007/BriefReady) |

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Problem Statement & Target Users](#2-problem-statement--target-users)
3. [Product Overview & Five-Stage Workflow](#3-product-overview--five-stage-workflow)
4. [Complete Feature Documentation](#4-complete-feature-documentation)
5. [Round 2 Improvement 1 — UX Redesign & Integrated Video Tutorial](#5-round-2-improvement-1--ux-redesign--integrated-video-tutorial)
6. [Round 2 Improvement 2 — Advanced Traceability & Scope Change Impact Analysis](#6-round-2-improvement-2--advanced-traceability--scope-change-impact-analysis)
7. [Round 2 Improvement 3 — Client Review Portal & Persistent Cloud Collaboration](#7-round-2-improvement-3--client-review-portal--persistent-cloud-collaboration)
8. [Technical Architecture & Data Flow](#8-technical-architecture--data-flow)
9. [Database Design & Data Integrity (Migrations 001–013)](#9-database-design--data-integrity-migrations-001013)
10. [Security Architecture](#10-security-architecture)
11. [Testing Methodology & Actual Verification Results](#11-testing-methodology--actual-verification-results)
12. [Local Installation & Developer Setup](#12-local-installation--developer-setup)
13. [Production Deployment Architecture](#13-production-deployment-architecture)
14. [Known Limitations & Future Roadmap](#14-known-limitations--future-roadmap)
15. [Conclusion](#15-conclusion)

---

## 1. Executive Summary

BriefReady transforms unstructured client emails, discovery notes, and uploaded scoping documents into **verbatim-evidence-backed requirements, governed scope decisions, deterministic readiness scores, client-reviewable snapshots, and audit-safe brief revisions**. Rather than allowing generative AI to invent project commitments or silently overwrite approved deliverables, BriefReady confines Google Gemini (`gemini-3.5-flash-lite`) behind bounded structured-output schemas and enforces deterministic Python and TypeScript verification, `FORCE ROW LEVEL SECURITY` PostgreSQL storage, and explicit human confirmation gates at every boundary.

### Feature Verification Classification

| Capability Area | Verification Status | Evidence & Audit Scope |
| :--- | :--- | :--- |
| **Initial Extraction & Evidence Matching** (`POST /api/analyze`, `evidence.py`) | **Implemented & Verified** | Verified via `test_intelligence.py`, `test_security.py`, `workflow.spec.ts`, and `tutorial_v3_demo_server.py`. Live Gemini key calls were not executed during this final audit to protect quota; live `/health` and `/ready` confirm `"gemini_configured": true` in production. |
| **Five-Stage Workspace, Onboarding & Tutorial v3** (`AppShell`, `TutorialPlayer`) | **Implemented & Verified** | Verified across unit/UI tests (`tutorial_player.test.tsx`), Playwright E2E, PyAV media inspection (`11.27 MB`, `358.5s`, `1280×720` H.264/AAC), and live Vercel HTTP `200` checks on all tutorial assets. |
| **Decision Ledger & Deterministic Readiness Scoring** (`readiness.py` / `readiness.ts`) | **Implemented & Verified** | Cross-language `ROUND_HALF_UP` `.5` rounding and blocker caps (`64`, `69`, `84`) verified in Python (`test_decision_ledger_readiness.py`) and TypeScript (`ledger_readiness.test.tsx`). |
| **Traceability Matrix & Scope Impact Simulator** (`traceability.ts`) | **Implemented & Verified** | Cycle-safe BFS ripple traversal, non-binding suggestion isolation, effort aggregation (`0–10000`), and `needsReapproval` preservation verified in `traceability_impact.test.tsx` and local demo runs. |
| **Client Review Portal & Token Security** (`/review#token=...`, `002`–`006`) | **Implemented & Verified** | Fragment-only token extraction, `history.replaceState` scrubbing, SHA-256 token/snapshot hashing, Turnstile action separation, and PostgreSQL `FORCE RLS` / `service_role` RPC gateway verified across pytest, Vitest, and `PGlite`. |
| **Feedback Intelligence, Revisions & Canonical Baselines** (`007`–`013`) | **Implemented & Verified** | Quote-verified decomposition, triage edit preservation (`013`), compact delta wire schema + semantic workflow guards, canonical SHA-256 `base_state_hash` verification (`011`), and bidirectional restore verified in pytest (`35` tests across revisions/feedback/compare), React Testing Library, `PGlite`, and live `/ready` capability probe (`all_capabilities_ready: true`). |
| **External Live Cloud Integration (Production Supabase / Redis / Turnstile)** | **Verified via Live Health/Readiness + PGlite/Mock Suites** | Live `GET /ready` returned HTTP `200` (`redis_reachable: true`, `turnstile_ready: true`, `database_schema_ready: true`, `migration_012_ready: true`, `all_capabilities_ready: true`). End-to-end authenticated cloud writes against production were intentionally avoided to leave production data untouched. |
| **Multi-User Workspace RBAC, Time Tracking & Billing** | **Planned / Not Implemented** | Intentional scope boundary: BriefReady models single-owner authenticated scoping projects (`auth.uid() = owner_id`) plus link-based external client review without multi-seat organization billing or sprint execution tracking. |

---

## 2. Problem Statement & Target Users

Software consultancies, independent freelancers, and technical product leads lose estimation accuracy during discovery because client messages arrive as unstructured prose mixing solid needs, unspoken constraints (`"urgent launch ASAP"`), vague quality adjectives (`"modern, clean"`), contradictory counts, and casual vendor preferences (`"we prefer Razorpay"`). Standard LLM summarizers compound this failure by paraphrasing requirements without source citations or overwriting manually negotiated brief language when new feedback arrives.

**Target Users:**
- **Software Agencies & Consultancies:** Solution architects and delivery managers converting discovery notes into estimation-ready briefs with traceable change impact.
- **Freelance Engineers & Product Studios:** Solo builders needing structured clarification checklists, explicit client sign-off links, and scope-creep protection.
- **Non-Technical Clients:** Stakeholders reviewing an understandable, read-only capability snapshot (`/review#token=...`) without registering an account or seeing internal estimation notes.

---

## 3. Product Overview & Five-Stage Workflow

BriefReady structures scoping into a linear yet inspectable five-stage workflow gated behind `AuthContext`, `AnalysisContext`, and `StartupGate`:

1. **Stage 1 — Analyse (`/workspace`, `/dashboard`):** Paste raw client text (`<= 12,000` chars) or import `.txt`, `.md`, `.docx`, or text-based `.pdf` files (`documentImport.ts`), acknowledge Gemini data processing, review extracted requirements categorized as `CONFIRMED`, `UNCLEAR`, or `MISSING`, and click any phrase to inspect Python-verified character offsets (`[start:end]`) inside the original message.
2. **Stage 2 — Clarify (`/clarifications`):** Convert open gaps (`MIS-*`) and ambiguities into client-ready clarification questions while keeping internal estimation notes isolated.
3. **Stage 3 — Decide (`/decisions`):** Govern open scope questions across a six-state **Decision Ledger** (`Unresolved`, `Question Prepared`, `Awaiting Client`, `Confirmed`, `Rejected`, `Deferred`) with strict non-empty client confirmation enforcement.
4. **Stage 4 — Assess (`/readiness`):** Evaluate deterministic scope completeness (`0–100`), inspect dependency traceability across `REQ-*` / `DEC-*` / `DEL-*` / `RSK-*` entities, and simulate downstream scope changes cleanly before committing edits.
5. **Stage 5 — Deliver (`/brief`, `/review`):** Edit the project brief and deliverables checklist with conflict-aware merge protection (`briefMerge.ts`), export deliverables (`.pdf` print, `.docx`, `.md`, `.txt`, `.briefready.json`), issue scoped Client Review Links (`/review#token=...`), decompose client comments into quote-verified proposals, generate baseline-verified Draft Revisions, compare diffs side-by-side, approve immutable milestones, and restore any prior revision non-destructively.

![BriefReady Landing & Five-Stage Overview](screenshots/01_landing.png)

![Project Request Intake Workspace](screenshots/02_workspace_intake.png)

---

## 4. Complete Feature Documentation

### 4.1 Intake, Document Import & Offline Demo Mode
- **Supported Uploads (`frontend/src/lib/documentImport.ts`):** Parses `.txt`, `.md`, `.docx` (OOXML ZIP guard), and text-extractable `.pdf` files (`unpdf`), rejecting scanned image-only PDFs, binary executables, and oversized inputs cleanly before submission.
- **Deterministic Offline Exploration:** `GET /api/samples`, `POST /api/analyze/demo`, and `POST /api/projects/example` operate without calling Google Gemini or consuming free-tier quota.

### 4.2 Deterministic Evidence Verification & Scoping Intelligence
Every requirement returned by Gemini is verified in Python (`backend/app/intelligence/evidence.py`) via exact character-for-character substring matching (`find_exact_evidence_matches`). LLM-invented offsets or paraphrased quotes are rejected (`evidence_verified = false`), automatically capping confirmation status at `UNCLEAR`. Companion Python modules deterministically flag vague terms (`ambiguity.py`), numeric/logical pairs (`contradictions.py`), cross-requirement dependencies (`dependencies.py`), missing domain decisions (`missing_info.py`), priorities (`prioritisation.py`), and client clarification prompts (`questions.py`).

![Intelligence Dashboard & Evidence Verification Audit Table](screenshots/03_dashboard_evidence.png)

### 4.3 Decision Ledger Governance
Managed by `frontend/src/lib/decisionLedger.ts` and validated server-side via Pydantic (`DecisionResolutionSummary`), each ledger record maintains one of six statuses plus chronological audit history:
- Transitioning to **`Confirmed`** requires non-empty `clientResponse` text (enforced in UI and HTTP `422` schema validators).
- **`Rejected`** decisions filter linked requirements out of confirmed brief deliverables during deterministic rebuilds (`POST /api/brief/rebuild`).
- Reopening a confirmed requirement via a scope change sets `needsReapproval: true` without erasing historical client approval text.

![Decision Ledger & Confirmation Guardrail](screenshots/04_decision_ledger.png)

### 4.4 Deterministic Scope Risk & Readiness Engine
Implemented symmetrically in `backend/app/intelligence/readiness.py` (`Decimal(..., ROUND_HALF_UP)`) and `frontend/src/lib/readiness.ts`:

- **Weighted Dimensions:** Scope Clarity (`35%`), Decision Completeness (`30%`), Dependency Resolution (`20%`), Delivery Definition (`15%`).
- **Conservative Blocker Caps:** Unresolved `HIGH` risks cap overall readiness at `64`; unresolved `MEDIUM` risks or unclosed decisions cap overall readiness at `84`; `2+` or `1` `Insufficiently Assessed` dimensions cap scores at `69` and `84` respectively.
- **Classifications:** `Not Ready` (`0–39`), `Needs Clarification` (`40–69`), `Ready for Estimation` (`70–84`), `Ready for Agreement` (`85–100`).
- Readiness explicitly quantifies **scope completeness and closure**, never probability of delivery success.

### 4.5 Manual Brief Edit Preservation, Backups & Exports
`frontend/src/lib/briefMerge.ts` and `backend/app/intelligence/brief_merge.py` (parity-verified via shared fixture `shared/test_fixtures/brief_merge_parity.json`) protect user-edited brief sections (`editedBriefFields`) and custom deliverables (`DEL-CUSTOM-*`) across deterministic rebuilds and AI feedback drafts. Checklists use stable deletion keys (`req:<id>`, `custom:<id>`, `stem:<stem>`, `title:<norm>`) instead of volatile positional indices. Owners can export briefs in `.pdf` (print stylesheet), `.docx`, `.md`, `.txt`, or `.briefready.json` portable backups (`projectBackup.ts`) stripped of credentials.

---

## 5. Round 2 Improvement 1 — UX Redesign & Integrated Video Tutorial

### Commitment, Problem & Implementation
- **Round 2 Commitment:** Replace the single long scrolling view with a cohesive multi-stage navigation architecture, contextual onboarding, and an accessible integrated video tutorial.
- **Problem Addressed:** Reviewers and new users struggled to understand ordering dependencies between raw analysis, Decision Ledger confirmation, and brief delivery, or lost playback context while navigating pages.
- **Implementation:**
  - **5-Stage Shell (`AppShell.tsx`, `WorkspaceSidebar.tsx`, `Navbar.tsx`, `StageFooterNav.tsx`):** Persistent top global navigation (`/projects`, `/workspace`, cloud sync status badge, `? Guide`, Sign Out) paired with a grouped left rail (`1. Analyse` -> `2. Clarify` -> `3. Decide` -> `4. Assess` -> `5. Deliver`) showing live per-stage counters (`6 reqs`, `4 open`, `1/4`, `59/100`, `0/6`) and `requiresAnalysis` gating.
  - **Contextual Onboarding (`OnboardingGuideModal.tsx`):** Eight-step interactive guide explaining each stage, readiness disclaimer, and evidence verification rules.
  - **Integrated Single-Node Video Player (`TutorialPlayer.tsx`, `tutorialChapters.ts`):** Mounted once in `AppShell.tsx`, keeping a single `<video>` element across `collapsed` launcher (`bottom-left` floating pill `Tutorial 05:58`), `mini` corner player, and `maximized` accessible dialog (`role="dialog"`, `aria-modal="true"`, `Escape` minimization with focus restoration).
  - **Route & Auth Scoping:** Visible exclusively on authenticated `/projects`, `/workspace`, `/dashboard`, `/clarifications`, `/decisions`, `/readiness`, and `/brief`; hides and pauses cleanly when navigating to `/`, `/login`, `/signup`, or `/review`.

![Tutorial V3 Maximized Player Modal with Chapters & Transcript](screenshots/07_tutorial_player_modal.png)

### Technical Verification & Live Accessibility
- **Local Scripted Asset Generation (`scripts/record_tutorial_v3.py`, `tutorial_v3_demo_server.py`, `tutorial_v3_driver.mjs`):** Built cleanly offline via Windows SAPI5 TTS + Playwright Chromium UI capture + PyAV (`1280×720` H.264 + AAC faststart MP4, `11.27 MB`, `358.5s`, `12` synchronized chapters).
- **Live Vercel Production Checks (Verified 2026-12-14):** All six public assets returned HTTP `200` on `https://brief-ready-indol.vercel.app`: `briefready-walkthrough-v3.mp4` (`11,817,901` bytes, `video/mp4`), `captions.vtt` (`6,198` bytes), `captions.srt` (`6,190` bytes), `chapters.vtt` (`905` bytes), `thumbnail.png` (`201,786` bytes), and `transcript.md` (`8,972` bytes).
- **Remaining Limitations:** Minimal headless Chromium environments compiled without proprietary H.264/AAC codecs fall back gracefully to the inline transcript and reload prompt (tested in `tutorial_player.test.tsx`); tutorial uses deterministic demo fixtures rather than live Gemini narration.

---

## 6. Round 2 Improvement 2 — Advanced Traceability & Scope Change Impact Analysis

### Commitment, Problem & Implementation
- **Round 2 Commitment:** Provide requirement-to-deliverable traceability graphs and downstream impact previews before mutating confirmed scope.
- **Problem Addressed:** Editing a requirement title, status, or priority after estimation previously left teams blind to orphaned deliverables, triggered decision risks, and invalidated client approvals.
- **Implementation (`frontend/src/lib/traceability.ts`, `TraceabilityImpactPanel.tsx`):**
  - **Unified Deterministic Graph (`buildProjectTraceabilityGraph`):** Constructs typed directed edges across `requirement`, `clarification`, `missing_decision`, `decision`, `contradiction`, `deliverable`, and `risk` nodes, reporting unlinked items and broken/dangling references (`danglingReferences`).
  - **Three-Origin Trust Classification:** Explicitly labels **`explicit`** structural links (e.g., `item.source_requirement_id`), **`user_approved`** manual links persisted in `state.traceabilityLinks`, and non-binding **`unapproved_suggestion`** candidates (never promoted silently into confirmed scope).

![Scope Readiness Meter & Traceability Impact Panel](screenshots/05_readiness_traceability.png)

![Requirement Traceability Breakdown](screenshots/05b_traceability_matrix.png)

### Actual Graph Traversal Algorithm & Workload Semantics
`simulateScopeChange()` executes a **cycle-safe Breadth-First Search (BFS)** via `buildAdjacencyMap()` strictly over `explicit` and `user_approved` edges:

```typescript
const adj = buildAdjacencyMap(graph.allEdges, new Set(["explicit", "user_approved"]));
const visited = new Set<string>([`requirement:${requirementId}`]);
const queue = [{ type: "requirement", id: requirementId, depth: 0, chain: requirementId }];
// Traverses forward to requirements, decisions, clarifications, contradictions, risks, deliverables;
// expands back out through decision/contradiction/missing_decision hubs while tracking visited keys.
```

- **Distinguishing Direct vs. Transitive Ripples:** Depth `1` neighbors populate `directlyAffected`; depth `>= 2` and decision-linked risks populate `transitivelyAffected` alongside readable `ripplePaths` (`max 18` preview paths).
- **Strict Workload Aggregation (`calculateEffortImpact`):** Aggregates user-entered `estimated_hours` (`0–10000`) on affected deliverables only, returning `"unknown"` if any deliverables lack estimates (missing `null` values are **never** coerced to `0`), `"partial"` if mixed, or `"quantified"` when all affected deliverables are estimated — explicitly documenting this as **existing baseline workload**, not predicted rework hours.
- **Safe Confirmation & Append-Only Audit (`createScopeChangeRecord`):** Changing an impacted requirement requires checking a confirmation box (`Confirm & Apply Scope Change`), flags touched `Confirmed` decisions with `needsReapproval: true` without altering prior client response text, and appends an immutable `ScopeChangeRecord` to `state.scopeChangeHistory`.

![Scope Change Impact Simulator Preview](screenshots/06_scope_impact_simulator.png)

### Remaining Limitations
- Graph traversal operates strictly within a single project boundary (no cross-project dependency links).
- Candidate suggestions (`unapproved_suggestion`) rely strictly on deterministic title/ID alignment rather than embedding similarity, intentionally avoiding silent heuristic inference.
- `calculateEffortImpact` sums existing baseline deliverable hours and does not model developer velocity or change-order rework multipliers.

---

## 7. Round 2 Improvement 3 — Client Review Portal & Persistent Cloud Collaboration

### Commitment, Problem & Architecture Overview
- **Round 2 Commitment:** Enable authenticated project owners to share frozen scope snapshots with external clients without requiring client accounts, while safely ingesting client feedback into immutable revision drafts.
- **Problem Addressed:** Ad-hoc PDF/email feedback created stale scope reviews, raw capability token leaks in server logs, and dangerous full-brief AI overwrites.

![Isolated Public Client Review Portal (`/review`)](screenshots/08_client_review_portal.png)

### Complete End-to-End Closed-Loop Workflow

1. **Allowlisted Snapshot Preview & Capability Link Issuance (`review_links.py`, `002`–`005`):**
   - Pending cloud edits flush first (`version` synchronized). `POST /api/projects/{id}/review-links/preview` invokes `build_allowlisted_review_snapshot()` — stripping internal notes, risks, `needsReapproval`, ledger audit history, conflicts, and owner PII — and computes canonical SHA-256 `snapshot_hash`.
   - `POST /api/projects/{id}/review-links` generates a 256-bit token (`secrets.token_urlsafe(32)`), persists only its 64-char SHA-256 `token_hash` in `client_review_links` (default `14`-day expiry), optionally revokes active predecessors, and returns `/review#token=...` **once**.
2. **Hardened Public Portal Inspection & Submission (`ClientReviewPortal.tsx`, `/api/public/reviews/*`):**
   - `ClientReviewPortal` extracts `#token=...` from `window.location.hash` into tab-scoped `sessionStorage` and strips the fragment immediately via `window.history.replaceState` so tokens never touch HTTP URLs, query parameters, `Referer` headers, or CDN logs.
   - Public responses force `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex, nofollow`. Invalid, expired, or revoked tokens return uniform `404 REVIEW_UNAVAILABLE`.
   - Submissions enforce Cloudflare Turnstile (`TURNSTILE_REVIEW_ACTION=briefready_review`), rate limits, target membership verification against `snapshot_payload`, and `submission_key` replay idempotency (`409 IDEMPOTENCY_KEY_MISMATCH` on payload tampering) inside `FOR UPDATE`-locked `SECURITY DEFINER` RPCs called via server-only `SUPABASE_SECRET_KEY`.
3. **Gemini-Assisted Feedback Decomposition & Provenance (`009`, `feedback_decomposer.py`):**
   - Owners select client comments (`snapshot_is_latest` warns on outdated snapshots) and explicitly acknowledge Gemini privacy before `POST .../feedback/analyze`.
   - Client text is passed under explicit prompt-injection isolation (`untrusted_client_responses`); every candidate proposal must verify `verbatim_quote` character-for-character against the source comment (`quote_verified = true`) or remain blocked from acceptance by both API validation and PostgreSQL triggers.
4. **Owner Triage & Edit Preservation (`013`, `triage_feedback_proposal`):**
   - Owners **Accept**, **Edit** (`owner_edited_title`, `owner_edited_description`, `owner_confirmation_note`, optional `linked_decision_id`), or **Reject** atomic proposals.
   - Migration `013` guarantees subsequent status transitions (`edited` -> `accepted` or `rejected`) never clobber saved owner edits. Accepting a proposal **stages** brief updates only and never auto-confirms Decision Ledger items.

![Client Feedback Intelligence & Proposal Triage](screenshots/09_feedback_triage.png)

5. **Compact Wire Delta Draft Generation & Semantic Guards (`010`–`011`, `feedback_updater.py`):**
   - `POST .../generate-draft` validates `expected_project_version`, checks for open drafts (`409 OPEN_DRAFT_EXISTS` unless `replace_existing_draft: true`), and requests a compact structured delta (`req_ops`, `del_ops`, `brief_ops`, `decisions`, `flags`) instead of rewriting the full brief JSON.
   - Deterministic Python validators verify proposal-to-target bindings, preserve five workflow elements (`view slots`, `select appointment`, `contact details`, `booking confirmations`, `staff availability management`) when confirming `REQ-004`, enforce preference-vs-final-gateway distinction (`REQ-005` `UNCLEAR` + `DEC-007` pending onboarding), preserve five core pages and `source_requirement_id=null` on `DEL-006`, retain manual brief edits/custom deliverables, and lock an immutable pre-draft baseline (`base_snapshot_state` + canonical SHA-256 `base_state_hash`) on `project_revisions` (`status: 'draft'`).
6. **Side-by-Side Comparison, Explicit Approval & Bidirectional Restore (`007`–`011`, `RevisionComparisonDialog.tsx`, `RevisionHistoryPanel.tsx`):**
   - `GET /revisions/{id}/compare` recomputes SHA-256 canonical JSONB hashes on `base_snapshot_state` vs `base_state_hash`, displaying `Exact Baseline Captured` (or failing safely with `Baseline Unavailable` if tampered) alongside diffs and quote provenance.
   - Only explicit **`Approve Draft & Make Current`** promotes Revision #2/`#N` to `approved` (`current_revision_id`); **Restore** creates a brand-new `approved` `restore` milestone in either direction without erasing prior revision history.

![Side-by-Side Draft Revision Comparison & Canonical Baseline Check](screenshots/10_revision_comparison.png)

### Remaining Limitations
- Public client reviewers possess bearer capability access only (`Possession of link grants review access without independent identity verification` notice displayed explicitly; unsuitable for statutory e-signature without external identity verification).
- Live Gemini semantic quality still depends on prompt adherence within `feedback_updater.py`, though malformed or cross-target deltas fail closed safely with actionable validation messages and zero data loss.

---

## 8. Technical Architecture & Data Flow

### Technology Stack

| Layer | Technologies Used | Purpose |
| :--- | :--- | :--- |
| **Frontend** | Next.js `15.5.29` (App Router), React `19`, TypeScript `5.7`, Tailwind CSS `3.4`, `@supabase/ssr`, `docx`, `unpdf`, `lucide-react` | Five-stage SSR/SPA workspace, deterministic TS scoping parity engine, client review portal, exports, Tutorial v3 UI |
| **Backend** | Python `3.12.15`, FastAPI, Pydantic `v2`, `PyJWT` + `cryptography`, `google-genai`, `upstash-redis`, `httpx`, `uvicorn` | Stateless API gateway, JWKS auth verification, Gemini structured clients, canonical SHA-256 hashing, deterministic intelligence |
| **Database & Edge** | Supabase Auth & PostgreSQL (Migrations `001`–`013`), `FORCE ROW LEVEL SECURITY`, Upstash Redis (Lua atomic rate limits), Cloudflare Turnstile | Tenant-isolated relational + JSONB persistence, immutable revisions, distributed concurrency/replay protection |
| **Hosting** | Vercel (`https://brief-ready-indol.vercel.app`), Render Web Service Oregon (`https://briefready-j8gb.onrender.com`) | Public TLS termination, zero-secret frontend CDN, managed Python backend container |

### System Topology Diagram

```mermaid
flowchart TB
    subgraph FE["Next.js 15 Frontend (Vercel)"]
        ROUTER["App Router Pages\n/ · /login · /signup · /projects\n/workspace · /dashboard · /clarifications\n/decisions · /readiness · /brief · /review"]
        CTX["AuthContext & AnalysisContext\nuseBackendWakeup (3s poll / 90s cap)\nCloud Sync · Traceability · Triage UI"]
        TS_ENG["Deterministic TS Core\nreadiness.ts · decisionLedger.ts · traceability.ts\nbriefMerge.ts · revisionDiff.ts · exportBrief.ts"]
    end

    subgraph BE["FastAPI Backend (Render Oregon)"]
        MW["Middleware Pipeline\nBodySizeLimit (64KB) · SecurityHeaders · CORS\nTrustedHost · MaintenanceMode (503)"]
        AUTH_G["Security & Quota Guards\nJWKS JWT Verify · CF-Connecting-IP HMAC\nTurnstile Single-Use Replay Guard · Redis Quota"]
        AI_MOD["Bounded Gemini Clients (gemini-3.5-flash-lite)\nextraction.py · feedback_decomposer.py\nfeedback_updater.py (Compact Wire Delta)"]
        PY_CORE["Deterministic Python Core\nevidence.py · readiness.py · brief_builder.py\nreview_links.py · canonical SHA-256"]
    end

    subgraph INFRA["Cloud Services"]
        GEMINI[("Google Gemini API")]
        REDIS[("Upstash Redis")]
        CF["Cloudflare Turnstile"]
        SUPA[("Supabase Auth & PostgreSQL\nFORCE RLS · 001–013 · Security Definer RPCs")]
    end

    ROUTER <--> CTX --> TS_ENG
    CTX -->|"HTTPS Bearer JWT"| MW --> AUTH_G
    ROUTER -->|"/review#token= (no account auth)"| MW
    AUTH_G <--> REDIS
    AUTH_G <--> CF
    AUTH_G --> AI_MOD <--> GEMINI
    AUTH_G --> PY_CORE
    PY_CORE <-->|"Caller JWT PostgREST / Secret Review RPCs"| SUPA
```

### Closed-Loop Client Feedback & Immutable Revision Data Flow

```mermaid
sequenceDiagram
    autonumber
    actor Owner as Project Owner
    participant UI as Next.js Brief & Triage UI
    participant API as FastAPI + Python Guardrails
    participant Gemini as Gemini 3.5 Flash-Lite
    participant DB as Supabase PostgreSQL (001-013)
    actor Client as External Client (/review)

    Owner->>UI: Preview snapshot & generate review link
    UI->>API: POST /api/projects/{id}/review-links
    API->>DB: Store SHA-256(token) + frozen allowlisted snapshot
    API-->>Owner: One-time fragment URL (/review#token=...)
    Client->>UI: Open link (token moved to sessionStorage; URL hash scrubbed)
    Client->>API: POST /api/public/reviews/respond (Turnstile + submission_key)
    API->>DB: submit_public_client_review() RPC via server-only secret key
    Owner->>UI: Select feedback & acknowledge Gemini disclosure
    UI->>API: POST /feedback/analyze
    API->>Gemini: Extract atomic proposals (untrusted comment isolation)
    API->>API: Verify exact verbatim_quote substrings (Python)
    API->>DB: Persist batch & proposals (quote_verified enforced)
    Owner->>UI: Edit / Save Edit / Accept / Reject proposals (013 preserves edits)
    Owner->>UI: Generate Updated Brief Draft
    UI->>API: POST /feedback/batches/{batch_id}/generate-draft
    API->>Gemini: Plan compact wire delta (req_ops, del_ops, brief_ops, decisions)
    API->>API: Validate target IDs, REQ-004/005/DEL-006 rules & compute base_state_hash
    API->>DB: create_feedback_revision_draft() -> Revision #N (status='draft')
    Owner->>UI: Open Side-by-Side Comparison & click Approve Draft
    UI->>API: POST /revisions/{rev_id}/approve
    API->>DB: Lock Revision #N as 'approved' & update projects.current_revision_id
```

---

## 9. Database Design & Data Integrity (Migrations 001–013)

BriefReady manages schema evolution strictly through sequential idempotent SQL migrations in [`supabase/migrations/`](../../supabase/migrations):

| Migration | Scope & Core Objects | Integrity & Security Enforcements |
| :--- | :--- | :--- |
| **`001`** | `public.profiles`, `public.projects`, `handle_new_user()`, `set_updated_at()` | `FORCE ROW LEVEL SECURITY` (`(select auth.uid()) = owner_id`), explicit `GRANT`/`REVOKE`, `schema_version`, optimistic lock `version` |
| **`002`** | `client_review_links`, `client_review_responses`, `get_public_client_review`, `submit_public_client_review` | SHA-256 `token_hash` regex check, `snapshot_hash` integrity, idempotency unique index, allowlisted `snapshot_payload`, `SECURITY DEFINER` (`search_path = ''`) |
| **`003`** | Review RLS & column-update tightening | Tightens `crl_update_own` against project ownership; limits `client_review_responses` updates strictly to `(applied_to_ledger, applied_at)` |
| **`004`–`006`** | Gateway & trigger isolation | Transitions review RPC execution exclusively to `service_role` (`004` -> `005`) and revokes direct `EXECUTE` on internal triggers (`006`) |
| **`007`** | `project_revisions`, `compute_project_state_hash()`, atomic revision RPCs | Canonical JSONB UTF-8 SHA-256 `state_hash`, initial Revision `#1` backfill, append-only immutability trigger (`guard_project_revision_immutability`), checkpoint/draft/approve/discard/restore RPCs |
| **`008`** | Revision invariant enforcement | Catch-up backfill, `projects.current_revision_id NOT NULL`, revokes direct `INSERT` on `public.projects` |
| **`009`** | `feedback_analysis_batches`, `feedback_analysis_batch_responses`, `feedback_proposals` | Composite owner/project FKs, quote-verification trigger blocking unverified proposal acceptance, triage audit protection |
| **`010`** | `project_revision_feedback_links`, `create_feedback_revision_draft()` | Proposal eligibility checks, partial unique index `idx_prfl_one_approved_proposal` blocking duplicate approved application |
| **`011`** | Baseline & review metadata columns | Adds immutable `base_snapshot_schema_version`, `base_snapshot_state`, `base_project_metadata`, `base_state_hash`, and `review_metadata` |
| **`012`** | `get_briefready_schema_capabilities()` | Read-only `pg_catalog` probe powering `/ready` and fail-closed `503 FEATURE_MIGRATION_PENDING` gates |
| **`013`** | `triage_feedback_proposal()` update | Preserves previously saved `owner_edited_title`, `owner_edited_description`, `owner_confirmation_note`, and `linked_decision_id` on status transitions |

---

## 10. Security Architecture

BriefReady applies defense-in-depth across browser headers, API middleware, external bot/rate guards, cryptography, and PostgreSQL RLS:

- **HTTP Hardening & Origin Control:** `BodySizeLimitMiddleware` rejects bodies `> 65,536` bytes (`413`) on both `Content-Length` and streamed reads. `TrustedHostMiddleware`, explicit-origin `CORSMiddleware` (`allow_credentials=False`), and `SecurityHeadersMiddleware` enforce `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer` + `X-Robots-Tag: noindex, nofollow` on `/api/public/reviews/*` and `/review`, plus production HSTS (`max-age=31536000; includeSubDomains`). `/docs`, `/redoc`, and `/openapi.json` return `404` when `APP_ENV=production`.
- **Trusted Proxy IP & HMAC Privacy (`rate_limit.py`):** In production behind Render's Cloudflare edge (`TRUST_PROXY_HEADERS=true`), `resolve_client_ip` reads strictly `CF-Connecting-IP`, validates it with `ipaddress`, rejects missing/malformed headers with HTTP `400 UNTRUSTED_CLIENT_IP`, and hashes IPs with keyed `HMAC-SHA256(RATE_LIMIT_HMAC_SECRET)` before Redis key creation.
- **Endpoint-Isolated Turnstile & Atomic Redis Leases:** Live analysis requires action `briefready_analyze` (`POST /api/analyze` / `/feedback/analyze` / `/generate-draft`); public feedback requires `briefready_review` (`POST /api/public/reviews/respond`). Verified tokens are reserved atomically via Redis `SET ... NX EX 300` to block replay attacks. Global Gemini calls acquire a Redis heartbeat lease with guaranteed `finally` release.
- **Asymmetric Auth & Dual-Layer DB Isolation:** FastAPI validates Supabase JWTs locally against JWKS (`ES256`/`RS256`, issuer, audience `"authenticated"`, expiration) before forwarding the caller's JWT to PostgREST, where `FORCE ROW LEVEL SECURITY` (`(select auth.uid()) = owner_id`) independently isolates rows. `SUPABASE_SECRET_KEY` is strictly confined to the backend gateway for public client-review RPCs and read-only capability probing — never shipped to Vercel.
- **Open-Redirect Prevention (`safeRedirect.ts`):** Rejects `//`, `/\`, percent/double-encoded traversal (`/%5C`, `/%255C`), control characters, and cross-origin URLs via WHATWG `URL` checks across `/auth/confirm`, `/login`, and `/signup`.
- **Dependency Hygiene:** `npm audit --omit=dev` reports **0 vulnerabilities**, and `python -m pip check` reports **zero broken requirements**.

---

## 11. Testing Methodology & Actual Verification Results

Every metric below comes from direct offline verification runs executed on `D:\Project\BriefReady` (`main` @ `76c57a3`, 2026-12-14) with mocked Gemini responders, in-memory/test stores, embedded PostgreSQL (`PGlite`), and read-only HTTP live probes:

| Verification Suite | Command Executed | Actual Result | Scope & Conditions |
| :--- | :--- | :---: | :--- |
| **Backend Pytest Suite** | `python -m pytest tests -q` *(from `backend/`)* | **111 passed** | `test_security.py` (`22`), `test_feedback_revision_updates.py` (`14`), `test_intelligence.py` (`13`), `test_api.py` (`11`), `test_auth_and_cloud_projects.py` (`9`), `test_client_reviews.py` (`8`), `test_decision_ledger_readiness.py` (`8`), `test_feedback_intelligence.py` (`8`), `test_production_hardening.py` (`5`), `test_project_revisions.py` (`5`), `test_phase4_revision_compare.py` (`3`), `test_evaluation.py` (`2`), `test_maintenance_mode.py` (`2`), `test_brief_merge_parity.py` (`1`) — 1 OpenTelemetry deprecation warning |
| **Offline Migration Preflight** | `python scripts/deployment_preflight.py --mode offline-repo` | **Passed (exit 0)** | Verifies static sequence `001`–`013`, exact RPC signatures, overload drops, `FORCE RLS`, `GRANT`/`REVOKE`, and PostgREST reloads |
| **Python Packaging Check** | `python -m pip check` | **Clean (0 issues)** | Zero broken dependency constraints |
| **Frontend TypeScript Check** | `npm.cmd run typecheck` *(from `frontend/`)* | **Passed (0 errors)** | `tsc --noEmit` across all App Router pages, hooks, contexts, and tests |
| **Frontend Vitest + PGlite Suite** | `npm.cmd test -- --run` *(from `frontend/`)* | **102 passed (20 files)** | Includes UI/workflow/merge/diff/portal/tutorial/maintenance specs plus `13` real PostgreSQL (`PGlite`) tests executing migrations `001`–`013` in sequence |
| **Production Frontend Build** | `npm.cmd run build` *(from `frontend/`)* | **Passed** | `17/17` static routes + dynamic `/auth/confirm` + `96.6 kB` Middleware compiled cleanly |
| **Playwright E2E (With Local Test API)** | `uvicorn app.main:app --port 8000` (`APP_ENV=test`) + `npm.cmd run test:e2e` | **14 passed (57.5s)** | Full desktop + tablet + mobile `390x844` user journeys across all 5 stages, backup import, traceability, Turnstile/review portal, Tutorial MP4, Feedback Triage, and HTTP headers |
| **Playwright E2E (Standalone Next.js Only)** | `npm.cmd run test:e2e` *(without `:8000` backend)* | **7 passed / 7 failed** | Route-mocked E2E specs pass; unmocked `workflow.spec.ts` specs fail with `ERR_CONNECTION_REFUSED` because `playwright.config.ts` starts Next.js only |
| **Frontend Dependency Audit** | `npm.cmd audit --omit=dev` | **0 vulnerabilities** | Audited against `frontend/package-lock.json` |
| **Live Production Probes (Read-Only)** | `GET /health`, `GET /ready`, `HEAD /tutorial/*` | **HTTP 200 (All Healthy)** | Verified `v0.2.0`, `gemini-3.5-flash-lite`, `redis_reachable: true`, `database_schema_ready: true`, `migration_012_ready: true`, `all_capabilities_ready: true`, and all 6 Tutorial v3 files |

*Team Historical Smoke Note:* The engineering team previously verified interactive live staging triage, draft replacement, baseline comparison, approval, bidirectional restoration, link revocation, and brief export against the staging Physiotherapy Clinic dataset prior to PR `#18` merge into `main`.

---

## 12. Local Installation & Developer Setup

```powershell
# 1. Clone repository
git clone https://github.com/aadidevvs2007/BriefReady.git
cd BriefReady

# 2. Copy placeholder environment templates (zero secrets in repo)
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env.local

# 3. Start FastAPI backend (Terminal 1)
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# 4. Start Next.js frontend (Terminal 2)
cd ..\frontend
npm.cmd install
npm.cmd run dev
```

- Open `http://localhost:3000`. With default placeholder `.env` files (`APP_ENV=development`), BriefReady starts cleanly offline using illustrative sample demos and browser `localStorage`.
- Supply `GEMINI_API_KEY` (`gemini-3.5-flash-lite`) for live AI extraction, and supply `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` plus migrations `001`–`013` for cloud persistence and client review links.

---

## 13. Production Deployment Architecture

- **Frontend (Vercel):** Deployed from `frontend/` with **only** public environment variables (`NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, optional `NEXT_PUBLIC_MAINTENANCE_MODE`). Zero secrets are shipped to Vercel.
- **Active Backend (Render Oregon — `https://briefready-j8gb.onrender.com`):** Python `3.12.15`, `rootDir: backend`, `gemini-3.5-flash-lite` (`ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0`, `GEMINI_MAX_RETRIES=0`), Upstash Redis fail-closed quotas, Cloudflare Turnstile (`briefready_analyze` & `briefready_review`), and Supabase Auth + `SUPABASE_SECRET_KEY` public-review RPC gateway. Note that root `render.yaml` preserves the legacy Singapore service definition and must not be Blueprint-synced over Oregon.
- **Controlled Rollout & Maintenance Bridge (`BRIEFREADY_MAINTENANCE_MODE`):** Supports zero-corruption phased database/backend cutovers by gating normal `/api/*` endpoints (`503 MAINTENANCE_MODE`) and frontend workspace UI (`MaintenanceScreen`) while leaving `/health`, `/ready`, and schema capability probes inspectable.

---

## 14. Known Limitations & Future Roadmap

### Documented Engineering Limitations
1. **Free-Tier Cold Starts & Quota Ceilings:** Render Free Web Services sleep after idle periods (handled gracefully via `useBackendWakeup` `3s` polling up to `90s`), while Gemini Free Tier defaults (`10` daily calls / `2` RPM) cap unauthenticated public demonstrations.
2. **Stand-Alone E2E Execution Requirement:** Running `npm.cmd run test:e2e` without starting FastAPI on `:8000` leaves the `7` non-mocked E2E specs failing with `ERR_CONNECTION_REFUSED`.
3. **Single-Owner Tenancy Model:** Authenticated projects are strictly scoped to one owner (`auth.uid() = owner_id`) plus bearer review links; multi-seat team roles and SSO are not implemented.
4. **CSP Strictness Trade-Off:** Global `script-src` nonce CSP is omitted because statically prerendered App Router pages dynamically load Cloudflare Turnstile (`docs/security.md`).
5. **Reverse-Proxy IP Attribution:** Production rate limiting relies on Render's Cloudflare edge injecting valid `CF-Connecting-IP`; corporate/carrier NATs share per-IP buckets.
6. **Non-Contractual Client Review Links:** Capability tokens confirm receipt of feedback on a frozen snapshot without independent external identity verification (`KYC`/OTP).

### Future Engineering Roadmap
- Multi-seat organization workspaces with role-based permissions (`Owner`, `Estimator`, `Viewer`).
- Native webhook notifications and Jira/Linear export adapters seeded from verified `REQ-*` / `DEL-*` traceability graphs.
- Optional email-OTP or magic-link step-up verification for formal client scope sign-off.
- Unified Docker Compose / Playwright `webServer` script launching FastAPI automatically alongside Next.js for single-command CI E2E execution.

---

## 15. Conclusion

BriefReady demonstrates that generative AI can accelerate early-stage software scoping **without surrendering engineering rigor**. By anchoring every claim to verified client quotations, isolating AI drafting inside bounded compact-delta revisions, protecting confirmed decisions with non-empty client confirmation rules, tracing downstream ripple impact deterministically, and persisting immutable hash-verified snapshots under PostgreSQL `FORCE ROW LEVEL SECURITY`, BriefReady bridges the gap between messy client conversations and accountable project delivery.

- **Live Web Application:** [https://brief-ready-indol.vercel.app](https://brief-ready-indol.vercel.app)
- **Live FastAPI Service:** [https://briefready-j8gb.onrender.com](https://briefready-j8gb.onrender.com)
- **GitHub Repository:** [https://github.com/aadidevvs2007/BriefReady](https://github.com/aadidevvs2007/BriefReady)
