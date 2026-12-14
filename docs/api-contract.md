# BriefReady API Contract

All backend endpoints are served by FastAPI (`backend/app/api/routes.py`) and validated strictly via Pydantic v2 schemas (`backend/app/schemas/analysis.py`).

Production base URL (active Oregon service): `https://briefready-j8gb.onrender.com`

---

## Health & Cold-Start Readiness Endpoints

### `GET /health`
Fast liveness check used as step 1 of frontend cold-start wake-up probing (`useBackendWakeup`).

Returns JSON including:
- `status` (`"ok"`)
- `service`, `version`, `app_env`
- `gemini_configured` (boolean), `gemini_model` (string or `null`)
- `turnstile_enabled` (boolean), `turnstile_ready` (boolean)
- `config_message` (non-secret status string or `null`)

### `GET /ready`
Dependency readiness probe used as step 2 of frontend wake-up probing (every `3s`, `8s` per-request timeout, `90s` overall wake-up window).
- Verifies Redis connectivity (when configured), Gemini config, Turnstile config, review RPC gateway (`review_gateway_configured`: `SUPABASE_URL` + `SUPABASE_SECRET_KEY`), and read-only PostgreSQL schema capability flags via `public.get_briefready_schema_capabilities()` (`database_capabilities`, `migration_012_ready`).
- When `BRIEFREADY_MAINTENANCE_MODE=true` or production dependencies/migrations are not ready (`is_production = true`), returns HTTP `503 Service Unavailable`, keeping POST actions and schema-gated workflows fail-closed cleanly.

---

## Scoping & Brief Endpoints

### `GET /api/samples`
Returns `list[SampleRequestPreset]` built-in illustrative client project requests for workspace exploration.

### `POST /api/analyze`
Protected live AI extraction + deterministic scoping intelligence pipeline.
- **Request (`AnalysisRequest`):**
  - `original_request` (`str`, required, non-empty, bounded by `MAX_REQUEST_CHARS`)
  - `optional_project_type` (`Optional[str]`)
  - `turnstile_token` (`Optional[str]`, max length `2048`)
  - `privacy_acknowledged` (`bool`)
- **AI & Security:** Calls Google Gemini once (`gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, structured JSON) after Turnstile (`TURNSTILE_EXPECTED_ACTION=briefready_analyze`), IP rate-limit, concurrency, and daily quota checks.
- **Response (`AnalysisResponse`):** Contains `analysis_id`, `mode` (`"live_gemini"`), `model_used`, normalized `requirements`, `missing_decisions`, `vague_terms`, `contradictions`, `dependencies`, `clarification_questions`, `deliverables_checklist`, `generated_brief`, verified `counts`, `analysis_warnings`, `usage_metadata`, and `disclosure`.

### `POST /api/analyze/demo`
Explicitly labelled deterministic sample demo endpoint returning `AnalysisResponse` (`mode: "sample_demo"`).
- Accepts `AnalysisRequest`.
- Does **not** invoke Gemini or consume Gemini quota; protected by a separate per-minute auxiliary rate limit (`demo_min`).

### `POST /api/brief/rebuild`
Deterministically rebuilds the project brief and deliverables checklist after requirement confirmation/rejection, clarification answers, or Decision Ledger updates. Makes **zero Gemini calls**.

- **Request (`BriefRebuildRequest`):**
  - `original_request`: `str`
  - `project_type`: `str`
  - `project_summary`: `str`
  - `requirements`: `List[Requirement]`
  - `missing_decisions`: `List[MissingDecision]`
  - `clarification_questions`: `List[ClarificationQuestion]`
  - `confirmed_client_answers`: `dict[str, str]` (default `{}`)
  - `confirmed_decisions`: `List[DecisionResolutionSummary]` (default `[]`, optional & backward-compatible)
  - `draft_acceptance_criteria_suggestions`: `List[str]` (default `[]`)
  - `optional_ai_suggestions`: `List[str]` (default `[]`)
  - `contradictions_count`: `int` (default `0`, `>= 0`)
- **`DecisionResolutionSummary` Guardrail:** Any decision submitted with `status: "Confirmed"` must include non-empty `client_response` text (Pydantic `model_validator` rejects empty confirmations with HTTP `422`). Decisions marked `"Rejected"` isolate linked requirements out of confirmed brief sections and active deliverables.
- **Response (`BriefRebuildResponse`):**
  - `counts` (`AnalysisCounts`)
  - `generated_brief` (`GeneratedBrief`)
  - `deliverables_checklist` (`List[DeliverableChecklistItem]`)

---

## Operational Metrics Endpoint

### `GET /api/admin/usage`
Owner-only operational usage counters protected strictly by the `X-Admin-Token` request header (query parameters are explicitly rejected with HTTP `400 QUERY_PARAMS_NOT_ALLOWED` to avoid URL log exposure).

---

## Authenticated User & Cloud Project Endpoints (Zero Gemini Calls)

All endpoints below validate the caller's Supabase Auth JWT (`Authorization: Bearer <jwt>`) via `SupabaseJWTVerifier` (signature, issuer `{SUPABASE_URL}/auth/v1`, audience `"authenticated"`, expiry, `sub`). Missing/invalid tokens return HTTP `401`; unconfigured Supabase returns fail-closed HTTP `503 AUTH_NOT_CONFIGURED`. Cross-user access returns HTTP `403` / `404`. None of these routes invoke Google Gemini.

### `GET /api/auth/me`
Returns the verified user's profile (`UserProfileResponse`: `id`, `email`, `display_name`, `created_at`).

### `GET /api/projects`
Returns `ProjectListResponse` (`projects: list[CloudProjectSummary]`) sorted by most recently updated, strictly scoped to `current_user.user_id`.

### `POST /api/projects`
Persists a new validated `PersistedProjectStatePayload` (`ProjectCreateOrUpdateRequest`) under the verified owner and returns HTTP `201 CloudProjectRecord` (`version: 1`).

### `POST /api/projects/example`
Creates a deterministic Clinic Booking Portal Example Project (`is_example: true`, sample requirements, Decision Ledger states, readiness score, checklist, and `0` Gemini calls) and returns HTTP `201 CloudProjectRecord`.

### `POST /api/projects/migrate`
Idempotently imports selected browser-local `PersistedProjectStatePayload` items (`ProjectMigrationRequest`) into the signed-in user's cloud projects:
- Never deletes local browser storage.
- Exact matching cloud project -> `skipped_duplicate`.
- Diverged existing cloud project -> `conflict` without overwriting server state.
- Foreign project ID owned by another account -> migrated cleanly under a newly derived unique ID without leaking cross-user existence.

### `GET /api/projects/{project_id}`
Returns full `CloudProjectRecord` (including `state` JSONB) when owned by `current_user`.

### `PUT /api/projects/{project_id}`
Saves updated state using optimistic concurrency (`expected_version`). If `expected_version` disagrees with the current database `version`, returns HTTP `409 VERSION_CONFLICT` with `server_project` so the UI offers Reload Server Version vs Overwrite without silent data loss.

### `DELETE /api/projects/{project_id}`
Deletes an owned cloud project (`{"deleted": true, "id": project_id}`).

### Extended Project State JSONB Fields (Backward-Compatible)
`PersistedProjectStatePayload` (`state` in cloud CRUD, `localStorage`, and `.briefready.json` backups) optionally carries:
- `checklist[].estimated_hours`: `float | null` (`0–10000`) explicit user-entered baseline effort estimate per deliverable (absent/`null` means unestimated, distinct from numeric `0`).
- `traceabilityLinks`: array of `UserTraceabilityLink` (`id`, `requirementId`, `targetType`, `targetId`, `relationship`, `rationale`, `approvedByUser: true`, `createdAt`).
- `scopeChangeHistory`: append-only application history array of `ScopeChangeRecord` storing previous/proposed requirement snapshots, affected entity IDs, affected deliverable baseline workload snapshot (`0–10000`), readiness delta (`0–100`), re-approval decision flags, and timestamps.
- `decisionLedger[].needsReapproval`, `reapprovalReason`, `internalReviewAcknowledged`, `internalReviewAcknowledgedAt`: flags on previously `Confirmed` decisions touched by an applied scope change without mutating `status` or `clientResponse`; internal acknowledgement leaves `needsReapproval: true` until explicit client re-confirmation is recorded.

Existing saved projects without these optional fields continue loading cleanly without requiring a SQL schema migration.

---

## Authenticated Client Review Management (`/api/projects/{project_id}/review-links`)

Protected by Supabase Auth JWT (`Authorization: Bearer <jwt>`), owner verification, PostgreSQL `FORCE ROW LEVEL SECURITY`, and project rate limits (`PROJECT_OPS_PER_MINUTE`). Zero Gemini calls are made.

- `GET /api/projects/{project_id}/review-links` -> `ProjectReviewLinksListResponse`: Returns review link metadata (`id`, `snapshot_version`, `snapshot_hash`, `snapshot_is_latest`, `effective_status`, `expires_at`, `revoked_at`, `snapshot_payload`, chronological `responses[]`). Never returns `token_hash` or raw tokens.
- `POST /api/projects/{project_id}/review-links/preview` -> `ReviewLinkPreviewResponse`: Runs the exact same `build_allowlisted_review_snapshot` server serializer used when issuing links so the owner can inspect the allowlisted client view before generating a token.
- `POST /api/projects/{project_id}/review-links` -> `CreateReviewLinkResponse` (`201 Created`): Accepts allowlist filters (`included_requirement_ids`, `included_deliverable_ids`, `included_decision_ids`, `include_effort_estimates`, `review_instructions`, `expires_in_days` default `14`, `revoke_existing_active`), computes canonical SHA-256 `snapshot_hash`, stores SHA-256 `token_hash` only, and returns `raw_token` + `/review#token=...` once.
- `POST /api/projects/{project_id}/review-links/{review_id}/revoke` -> `OwnerReviewLinkRecord`: Immediately sets `revoked_at` so public access returns uniform `404 REVIEW_UNAVAILABLE`.
- `POST /api/projects/{project_id}/review-links/{review_id}/responses/{response_id}/applied` -> `ClientReviewResponseItem`: Marks an explicit decision-targeted client response as `applied_to_ledger = true` after owner review.

## Public Capability Review Endpoints (`/api/public/reviews/*`)

Every response forces `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex, nofollow`. All endpoints use POST JSON bodies so raw capability tokens never enter URL paths or query strings, and return uniform `404 REVIEW_UNAVAILABLE` for invalid, expired, or revoked tokens. FastAPI authenticates to PostgREST for both RPC calls strictly via server-only `SUPABASE_SECRET_KEY` (`apikey` header only, `Authorization` omitted); after Migration `005`, direct `anon`/`authenticated` PostgREST RPC calls are rejected.

- `POST /api/public/reviews/inspect` -> `PublicReviewInspectResponse`: Rate-limited (`PUBLIC_REVIEW_READS_PER_MINUTE = 30`); hashes bearer `token` with SHA-256 and calls `public.get_public_client_review(p_token_hash)`. Does not require a Turnstile challenge on read/inspection. Returns allowlisted `snapshot_payload`, `snapshot_version`, `snapshot_is_latest`, expiry, and public responses.
- `POST /api/public/reviews/respond` -> `PublicReviewSubmitResponse`: Rate-limited (`PUBLIC_REVIEW_WRITES_PER_MINUTE = 10`), enforces Turnstile (`TURNSTILE_REVIEW_ACTION=briefready_review`; optional temporary `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=false` rollout flag) when `TURNSTILE_ENABLED=true`, validates written comments (`>= 3` chars for `request_changes`/`comment`), verifies optional `target_item_id` membership in `snapshot_payload`, deduplicates matching retries via `submission_key` while rejecting altered replays with `409 IDEMPOTENCY_KEY_MISMATCH`, and calls `public.submit_public_client_review(...)` (`FOR UPDATE` row lock). Overall approvals never auto-confirm individual Decision Ledger records.

---

## Immutable Project Revisions (`/api/projects/{project_id}/revisions*`)

All revision endpoints require caller Supabase JWT (`Authorization: Bearer <jwt>`), verify project ownership, make **zero Gemini calls**, and enforce SHA-256 canonical `state_hash` and pre-draft baseline verification (`base_state_hash`).

- `GET /api/projects/{project_id}/revisions` -> `ProjectRevisionListResponse`: Lists chronological immutable revisions (`initial`, `manual_checkpoint`, `feedback_rerun`, `restore`) with `status` (`approved` | `draft` | `superseded`), `state_hash`, and provenance links.
- `GET /api/projects/{project_id}/revisions/{revision_id}` -> `ProjectRevisionRecord`: Returns full revision snapshot and metadata.
- `GET /api/projects/{project_id}/revisions/{revision_id}/compare` -> `RevisionCompareResponse`: Verifies canonical `base_state_hash` against `base_snapshot_state` (reporting verified baseline diffs, or failing safely with `Baseline Unavailable` if mismatched/missing), returning requirement/deliverable/decision/brief deltas and linked feedback proposal provenance.
- `POST /api/projects/{project_id}/revisions/checkpoint` (`201 Created`) -> `ProjectRevisionMutationResponse`: Locks an immutable manual milestone revision.
- `POST /api/projects/{project_id}/revisions/{revision_id}/approve` -> `ProjectRevisionMutationResponse`: Explicitly approves a `draft` revision with `expected_project_version` concurrency guard, marking it active and superseding the previous approved revision without mutating historical snapshots.
- `POST /api/projects/{project_id}/revisions/{revision_id}/discard` -> `DiscardRevisionResponse`: Safely removes an unapproved `draft` revision while preserving the approved brief and accepted proposals.
- `POST /api/projects/{project_id}/revisions/{revision_id}/restore` (`201 Created`) -> `ProjectRevisionMutationResponse`: Non-destructively restores an older approved revision as a brand-new approved revision (`revision_kind: "restore"`), optionally replacing an open draft if confirmed.

---

## Client Feedback Intelligence (`/api/projects/{project_id}/feedback/*`)

AI-assisted endpoints enforce Turnstile (when enabled), per-IP & global Gemini rate/quota limits, schema capability checks (`503 FEATURE_MIGRATION_PENDING` if Migrations `009`–`013` are missing), and explicit `privacy_acknowledged: true`.

- `POST /api/projects/{project_id}/feedback/analyze` (`201 Created`) -> `FeedbackAnalyzeResponse`: Decomposes selected client review responses into atomic proposals, verifies every `verbatim_quote` as an exact character-for-character substring of the client comment, rejects ungrounded candidates, and persists `feedback_analysis_batches` + `feedback_proposals`.
- `GET /api/projects/{project_id}/feedback/batches` -> `FeedbackBatchListResponse`: Lists feedback batches (0 Gemini calls).
- `GET /api/projects/{project_id}/feedback/batches/{batch_id}` -> `FeedbackBatchDetailResponse`: Returns batch metadata, source comments, and triaged proposals (0 Gemini calls).
- `GET /api/projects/{project_id}/feedback/proposals` -> `FeedbackProposalListResponse`: Lists project feedback proposals (0 Gemini calls).
- `PATCH /api/projects/{project_id}/feedback/proposals/{proposal_id}` -> `FeedbackProposalTriageResponse`: Transitions `owner_status` (`pending` | `accepted` | `edited` | `rejected`) via `public.triage_feedback_proposal`. Rejects unverified-quote acceptance; preserves previously saved `owner_edited_title`, `owner_edited_description`, `owner_confirmation_note`, and `linked_decision_id` during status-only `accepted`/`rejected`/`pending` transitions (Migration `013`).
- `POST /api/projects/{project_id}/feedback/batches/{batch_id}/generate-draft` (`201 Created`) -> `FeedbackDraftGenerateResponse`: Validates `expected_project_version`, open draft conflicts (`OPEN_DRAFT_EXISTS` unless `replace_existing_draft: true`), and batch/target drift (`allow_stale_batch_rebase`), requests a compact wire delta from Gemini, applies deterministic semantic & provenance guards, and stores an unapproved draft revision with baseline snapshot and proposal lineage.

---

## Frontend Rate-Limit & Error Structure

Rate-limited or blocked requests return structured details (e.g., `code`, `message`, optional `retry_after`, and `preserve_input: true`) so the client retains typed workspace drafts without data loss. All server POST requests are also pre-gated in the UI whenever `connectionState !== "ready"`.
