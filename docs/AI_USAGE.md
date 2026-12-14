# AI Usage & Transparency Policy

BriefReady treats generative AI strictly as a **bounded extraction and drafting tool** layered beneath deterministic verification and explicit human confirmation guardrails.

---

## 1. Where Google Gemini Is Used

- **Model Configuration (Active Oregon Configuration):**
  - Model: `gemini-3.5-flash-lite`
  - SDK Client (`backend/app/intelligence/extraction.py`, `feedback_decomposer.py`, `feedback_updater.py`): `google-genai` structured JSON output, `ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0`, `GEMINI_MAX_RETRIES=0` (single attempt by default), `max_output_tokens=4096`, `temperature=0.1`
- **Explicit User-Triggered Invocation Boundaries (only when explicitly requested & privacy-acknowledged):**
  1. **Initial Project Extraction (`POST /api/analyze`):** Extracts requirement candidates, project summary/type, optional AI suggestions, and draft acceptance criteria suggestions.
  2. **Feedback Decomposition (`POST /api/projects/{project_id}/feedback/analyze`):** Decomposes selected client review comments into atomic change proposals anchored to exact verbatim substrings (`verbatim_quote`) in the source feedback.
  3. **Updated Brief Draft Planning (`POST /api/projects/{project_id}/feedback/batches/{batch_id}/generate-draft`):** Generates a compact, bounded delta (`req_ops`, `del_ops`, `brief_ops`, `decisions`, `flags`) exclusively from owner-accepted/edited proposals; every delta operation is deterministically verified and applied onto a draft revision copy without silently overwriting approved briefs.

---

## 2. Where AI Is *Not* Used (100% Deterministic Subsystems)

- **Sample Demo Analysis (`POST /api/analyze/demo`) & Illustrative Example Project (`POST /api/projects/example`):** Replays deterministic sample fixtures without invoking Gemini or consuming Gemini quota.
- **Evidence, Provenance & Semantic Guardrails (`backend/app/intelligence/`):** Substring offsets (`evidence.py`), verbatim feedback quote verification (`feedback_decomposer.py`), REQ-004 five-element booking workflow checks, Razorpay preference-vs-final-gateway distinction, DEL-006 target grounding, vague language detection, contradiction pairing, dependency mapping, and missing domain decisions run deterministically in Python.
- **Decision Ledger (`/decisions`) & Clarifications (`/clarifications`):** Client status transitions across `Unresolved`, `Question Prepared`, `Awaiting Client`, `Confirmed`, `Rejected`, and `Deferred` are driven strictly by deterministic client/schema rules and human input—accepting a feedback proposal in Client Feedback Intelligence **never** auto-confirms a Decision Ledger entry without explicit client confirmation wording.
- **Scope Risk & Readiness Meter (`/readiness`):** Weighted scoring (`35%` Scope Clarity, `30%` Decision Completeness, `20%` Dependency Resolution, `15%` Delivery Definition), blocker caps, `Insufficiently Assessed` guards, and `ROUND_HALF_UP` `.5` rounding run deterministically in Python (`readiness.py`) and TypeScript (`readiness.ts`) with **zero AI calls**. Readiness scores reflect **scope completeness and decision closure**, not project success probability.
- **Brief Rebuild, Revisions & Merge (`POST /api/brief/rebuild`, `briefMerge.ts`, `project_revisions`):** Reconstructs brief sections and checklists deterministically, preserves manual edits (`editedBriefFields`) and custom deliverables, computes canonical SHA-256 baseline/revision hashes (`base_state_hash`, `state_hash`), and restores immutable history with **zero Gemini calls**.

---

## 3. Data Handling & Storage Boundaries

- Submitted requests, selected feedback comments, and eligible proposals sent to Gemini when the owner explicitly triggers AI actions may be subject to Google's API terms (including Free Tier terms when using a Free Tier key); users must acknowledge the pre-submission privacy disclosure before each AI action.
- BriefReady does **not** log raw project prompts or secrets on the backend (structured metadata and redacted error summaries only).
- When Supabase Cloud Persistence is configured, authenticated owner projects, immutable `project_revisions`, baseline snapshots, allowlisted `client_review_links`, and `feedback_*` records are stored in Supabase PostgreSQL under caller-JWT `FORCE ROW LEVEL SECURITY` (`auth.uid() = owner_id`); in offline local mode, browser sessions keep up to `12` recent projects in `localStorage`.
