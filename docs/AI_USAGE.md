# AI Usage & Transparency Policy

BriefReady treats generative AI strictly as a **bounded extraction and drafting tool** layered beneath deterministic verification and explicit human confirmation guardrails.

---

## 1. Where Google Gemini Is Used

- **Model Configuration (Active Production — Oregon `briefready-api-oregon`):**
  - Model: `gemini-3.5-flash-lite`
  - SDK Client (`backend/app/intelligence/extraction.py`): `google-genai` structured JSON output, `ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0`, `GEMINI_MAX_RETRIES=0` (single attempt), `max_output_tokens=4096`, `temperature=0.1`
- **Invocation Boundary:**
  - Google Gemini is called **only** during `POST /api/analyze` (initial live project request extraction).
  - Extracted items from Gemini feed initial requirement candidates, project summary/type, optional AI suggestions, and draft acceptance criteria suggestions.

---

## 2. Where AI Is *Not* Used (100% Deterministic Subsystems)

- **Sample Demo Analysis (`POST /api/analyze/demo`):** Replays deterministic sample fixtures without invoking Gemini or consuming Gemini quota.
- **Evidence Verification & Intelligence:** Substring offsets, vague language detection, contradiction pairing, dependency mapping, and missing domain decisions run deterministically in Python (`backend/app/intelligence/`).
- **Decision Ledger (`/decisions`) & Clarifications (`/clarifications`):** Client status transitions across `Unresolved`, `Question Prepared`, `Awaiting Client`, `Confirmed`, `Rejected`, and `Deferred` are driven strictly by deterministic client/schema rules and human input—no AI guesses client confirmations. Initial prompt suggestions inside the ledger originate solely from the single initial `/api/analyze` pass (or sample fixture).
- **Scope Risk & Readiness Meter (`/readiness`):** Weighted scoring (`35%` Scope Clarity, `30%` Decision Completeness, `20%` Dependency Resolution, `15%` Delivery Definition), blocker caps, `Insufficiently Assessed` guards, and `ROUND_HALF_UP` `.5` rounding run deterministically in Python (`readiness.py`) and TypeScript (`readiness.ts`) with **zero AI calls**. Readiness scores reflect **scope completeness and decision closure**, not project success probability.
- **Brief Rebuild & Merge (`POST /api/brief/rebuild`, `briefMerge.ts`):** Deterministically reconstructs brief sections and checklists from confirmed requirements, client confirmation answers, and ledger states with **zero Gemini calls**, while preserving manual user edits and checklist state locally.

---

## 3. Data Handling & Storage Boundaries

- Submitted project requests processed by Gemini Free Tier may be subject to Google's standard Free Tier terms; users must acknowledge the pre-submission privacy disclosure before running `/api/analyze`.
- BriefReady does **not** log raw project prompts on the backend and does **not** persist submitted prompts or briefs in a server-side project database.
- Active workspace sessions, Decision Ledger states, manual brief edits, and deliverable checklists are saved **locally in the user's browser (`localStorage`, up to `12` recent projects)**—never synced across devices or shared with other users.
