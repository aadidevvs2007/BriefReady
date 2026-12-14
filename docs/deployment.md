# BriefReady Deployment Guide (Free-Tier Stack)

Current production architecture:
- **Frontend (Vercel):** `frontend/` deployed at `https://brief-ready-indol.vercel.app`
- **Active Production Backend (Render Free Web Service — Oregon / US West):** `briefready-api-oregon` at `https://briefready-j8gb.onrender.com` (managed separately via the Render Dashboard with `rootDir: backend`)
- **Original Legacy Backend (Retained — Render Free Web Service — Singapore):** `briefready-api` at `https://briefready-api-n3c9.onrender.com`, defined by the root `render.yaml` Blueprint (retained without deletion or region modification)
- **AI Provider:** Google Gemini API (`gemini-3.5-flash-lite`, `ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0`)
- **Distributed Counters:** Upstash Redis Free Tier
- **Bot Protection:** Cloudflare Turnstile (Managed widget)

---

## Step 1 — Create Upstash Redis Database (Free Tier)

1. Sign in to https://console.upstash.com/ and create a new **Redis** database on the Free plan in a region close to your Render service.
2. Open the database details page and copy:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

---

## Step 2 — Create Cloudflare Turnstile Widget (Free)

1. Sign in to the Cloudflare Dashboard and open **Turnstile**.
2. Click **Add Widget**, choose **Managed** mode, and add your exact frontend hostnames under **Hostname Management** (for example, `brief-ready-indol.vercel.app` and `localhost` for testing).
3. Copy the **Site Key** (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`) and **Secret Key** (`TURNSTILE_SECRET_KEY`).
4. Set `TURNSTILE_ALLOWED_HOSTNAMES` on Render to match your exact allowed hostnames (for example, `brief-ready-indol.vercel.app`).
5. Set separate expected actions for analysis vs. public client reviews:
   - `TURNSTILE_EXPECTED_ACTION=briefready_analyze`
   - `TURNSTILE_REVIEW_ACTION=briefready_review`
   - `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=false` *(set `true` **only** during Step B of the Turnstile action transition rollout below, then set back to `false` immediately after Step C)*

---

## Step 3 — Generate Secrets & Gemini Key

1. Obtain a `GEMINI_API_KEY` from https://aistudio.google.com/ and confirm your supported `GEMINI_MODEL` (`gemini-3.5-flash-lite` is the verified production configuration). Do not enable paid billing unless intentionally upgrading.
2. Generate strong random secrets locally (for `RATE_LIMIT_HMAC_SECRET` and `ADMIN_USAGE_TOKEN`, minimum `32` characters each in production), e.g.:
   ```powershell
   conda run -p D:\project_env python -c "import secrets; print('HMAC=', secrets.token_hex(32)); print('ADMIN=', secrets.token_urlsafe(32))"
   ```

---

## Step 4 — Configure Active Production Backend on Render (Oregon)

> **Blueprint Note:** Root [render.yaml](../render.yaml) describes the original Singapore service (`briefready-api` at `https://briefready-api-n3c9.onrender.com`), which is retained untouched. The active production service (`briefready-api-oregon` at `https://briefready-j8gb.onrender.com`) is configured in the Render Dashboard in Oregon (`US West`).

1. Configure the Render Web Service with:
   - Region: `Oregon (US West)` | Plan: `Free` | Root Directory: `backend`
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - Health Check Path: `/health`
2. Configure all Render environment variables:
   - `PYTHON_VERSION=3.12.15`
   - `APP_ENV=production`
   - `GEMINI_API_KEY=<your-key>`
   - `GEMINI_MODEL=gemini-3.5-flash-lite`
   - `GEMINI_DAILY_CALL_LIMIT=10`
   - `GEMINI_CALLS_PER_MINUTE=2`
   - `GEMINI_MAX_CONCURRENT_CALLS=1`
   - `GEMINI_MAX_OUTPUT_TOKENS=4096`
   - `GEMINI_MAX_RETRIES=0`
   - `GEMINI_TIMEOUT_SECONDS=180.0`
   - `CLIENT_ANALYSES_PER_MINUTE=3`
   - `CLIENT_ANALYSES_PER_DAY=10`
   - `MAX_REQUEST_CHARS=12000`
   - `MAX_REQUEST_BODY_BYTES=65536`
   - `UPSTASH_REDIS_REST_URL=<your-upstash-url>`
   - `UPSTASH_REDIS_REST_TOKEN=<your-upstash-token>`
   - `RATE_LIMIT_HMAC_SECRET=<generated-64-hex-secret>`
   - `TURNSTILE_ENABLED=true`
   - `TURNSTILE_SECRET_KEY=<your-turnstile-secret>`
   - `TURNSTILE_ALLOWED_HOSTNAMES=brief-ready-indol.vercel.app`
   - `TURNSTILE_EXPECTED_ACTION=briefready_analyze`
   - `TURNSTILE_REVIEW_ACTION=briefready_review`
   - `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=false` *(set `true` **only** during Step B of the Turnstile action transition rollout below, then set back to `false` immediately after Step C)*
   - `ADMIN_USAGE_TOKEN=<generated-admin-token>`
   - `FRONTEND_ORIGIN=https://brief-ready-indol.vercel.app`
   - `ALLOWED_HOSTS=briefready-j8gb.onrender.com`
   - `TRUST_PROXY_HEADERS=true`
   - `SUPABASE_URL=https://<project-ref>.supabase.co`
   - `SUPABASE_PUBLISHABLE_KEY=<supabase-publishable-key>`
   - `SUPABASE_SECRET_KEY=<sb_secret-key>` *(server-only secret key for public review RPC gateway; NEVER place on Vercel or use for ordinary owner CRUD)*
   - `PUBLIC_REVIEW_READS_PER_MINUTE=30`
   - `PUBLIC_REVIEW_WRITES_PER_MINUTE=10`
3. Verify `https://briefready-j8gb.onrender.com/health` returns `200` and `/ready` returns `200` with `"ready": true` (note: `/docs` returns `404` when `APP_ENV=production`). Also apply Supabase migrations in exact order (`001_init_profiles_and_projects.sql`, `002_client_review_links.sql`, `003_harden_client_review_permissions.sql`, `004_enable_server_gateway_review_rpc.sql`, `005_restrict_review_rpc_to_server_gateway.sql`, `006_restrict_trigger_function_execution.sql`) following the phased transition in **Step 6** and [`docs/supabase-setup.md`](./supabase-setup.md).

---

## Step 5 — Configure Frontend on Vercel

1. Import the GitHub repository in Vercel and set **Root Directory** to `frontend`.
2. Set ONLY public frontend environment variables in Vercel:
   - `NEXT_PUBLIC_API_BASE_URL=https://briefready-j8gb.onrender.com`
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<public-cloudflare-site-key>`
   - `NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<supabase-publishable-key>`
3. Never place `GEMINI_API_KEY`, `SUPABASE_SECRET_KEY`, `TURNSTILE_SECRET_KEY`, `UPSTASH_REDIS_REST_TOKEN`, `RATE_LIMIT_HMAC_SECRET`, `ADMIN_USAGE_TOKEN`, or `service_role` credentials in Vercel environment variables. Keep only `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` on Vercel.
4. Confirm `https://brief-ready-indol.vercel.app` loads `/workspace`, displays `Gemini Ready`, completes Turnstile verification, and runs end-to-end `/api/analyze` cleanly against Oregon.

---

## Step 6 — Phased Secret-Gateway RPC Lockdown & Turnstile Action Rollout

When upgrading production to close the direct Supabase RPC bypass and enforce `briefready_review` without breaking live traffic, execute Phases A–F in exact order:

> [!NOTE]
> `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION` defaults to `false`, applies **only** to `POST /api/public/reviews/respond` (never `/api/analyze`), and preserves all Cloudflare Siteverify, hostname, and Redis replay checks. Render restarts and Vercel deployments do not guarantee zero downtime during container restarts; this phased sequence prevents cross-layer permission/action mismatches during rollout.

### Phase A — Prepare Render Secrets
- In Render Oregon (`briefready-api-oregon`), save `SUPABASE_SECRET_KEY=<sb_secret-key>` (**Save** only, without redeploying yet) alongside existing `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`.
- Verify Vercel contains zero server secrets (`NEXT_PUBLIC_*` only) and confirm existing production still operates cleanly.

### Phase B — Apply Transitional Migration `004`
- Run [`supabase/migrations/004_enable_server_gateway_review_rpc.sql`](../supabase/migrations/004_enable_server_gateway_review_rpc.sql) in Supabase SQL Editor as `postgres`.
- Migration `004` revokes `PUBLIC` execute, grants `service_role` `EXECUTE` on `get_public_client_review` and `submit_public_client_review`, and temporarily keeps `anon`/`authenticated` grants active so the running backend continues serving live public review links.

### Phase C — Deploy Updated Render Backend
- Deploy the updated backend containing the `SUPABASE_SECRET_KEY` RPC transport (`apikey` header only, caller `Authorization` omitted).
- Keep `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=true` during this window.
- Verify `GET https://briefready-j8gb.onrender.com/health` (`200`) and `GET /ready` (`200`, `"review_gateway_configured": true`), then smoke-test via public FastAPI endpoints:
  - `POST /api/public/reviews/inspect` and a controlled `POST /api/public/reviews/respond` succeed through Turnstile + Redis rate limits using the server-only secret key RPC transport.
  - Legacy old-frontend review tokens (`briefready_analyze`) and new `briefready_review` tokens both work on `/api/public/reviews/respond`, while `POST /api/analyze` continues accepting only `briefready_analyze`.
  - Authenticated owner project routes (`/api/projects*`) still operate under caller JWTs + RLS.

### Phase D — Finalize RPC & Trigger Lockdown (`005` -> `006`)
- Only **after** Phase C passes live verification, apply [`supabase/migrations/005_restrict_review_rpc_to_server_gateway.sql`](../supabase/migrations/005_restrict_review_rpc_to_server_gateway.sql), followed by [`supabase/migrations/006_restrict_trigger_function_execution.sql`](../supabase/migrations/006_restrict_trigger_function_execution.sql).
- Verify:
  - `anon` and `authenticated` can no longer execute `get_public_client_review` or `submit_public_client_review` directly against PostgREST (`permission denied`).
  - `service_role` can execute both RPCs while retaining **zero** direct table grants on `profiles`, `projects`, `client_review_links`, and `client_review_responses`.
  - Trigger functions `handle_new_user()` and `set_updated_at()` retain trigger firing while blocking direct `EXECUTE`.
  - FastAPI `POST /api/public/reviews/inspect` and `POST /api/public/reviews/respond` remain functional.

### Phase E — Deploy Updated Vercel Frontend
- Deploy the updated frontend (`brief-ready-indol.vercel.app`) emitting `action="briefready_review"` on `/review`, hardened HTTP response headers, and `sanitizeInternalRedirect`.
- Verify `/review` (`Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`), end-to-end client review submission, and normal `/workspace` analysis.

### Phase F — Disable Legacy Turnstile Compatibility
- Immediately set on Render Oregon:
  - `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=false` *(or unset, as its default is `false`)*
- Wait for Render restart and verify strict separation:
  - `/api/public/reviews/respond` accepts `briefready_review` and rejects `briefready_analyze` with `403 TURNSTILE_ACTION_MISMATCH`.
  - `/api/analyze` accepts `briefready_analyze` and rejects `briefready_review`.

### Rollback Procedure
If Vercel must temporarily roll back to the older frontend build **after** Phase F:
1. First set `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=true` on Render Oregon and wait for restart before rolling back Vercel so legacy review tokens continue working.
2. Do **not** leave legacy `anon`/`authenticated` RPC grants (`004`) or `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=true` enabled permanently; re-verify and return `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=false` as soon as the updated frontend is restored.

---

## Step 7 — Client Feedback Intelligence (`007`–`013`) Controlled Rollout & Recovery

Because the previous `main` backend sends `"schema_version"` in autosave `PATCH /projects` payloads while Migration `007` restricts `authenticated` column `UPDATE` privileges (and revokes `schema_version` update grants), running `007` while old `main` backend containers are serving live traffic will cause `403` autosave errors. Use the controlled maintenance-window rollout below.

> [!IMPORTANT]
> Never use `render.yaml` Blueprint sync against Oregon (`briefready-api-oregon`): Oregon uses `gemini-3.5-flash-lite` and `GEMINI_TIMEOUT_SECONDS=180.0`, while `render.yaml` retains legacy Singapore configuration.

### 1. Preflight Before Touching Production
- Run the offline migration check locally (never modifies any database):
  ```bash
  cd backend && python scripts/deployment_preflight.py --mode offline-repo
  ```
- Inspect live `001`–`006` Production catalog baselines and Migration `007` backfill/coherence preconditions inside a **read-only** transaction in Supabase SQL Editor:
  ```bash
  cd backend && python scripts/deployment_preflight.py --print-pre-migration-audit-sql
  ```
  Verify `sha256_builtin_available = true`, `baseline_rls_forced_table_count = 4`, `baseline_function_count = 4`, `bad_pre_migration_overload_count = 0`, and zero invalid/conflicting project or review rows (`invalid_project_backfill_fields = 0`, `projects_exceeding_007_text_limits = 0`, `projects_failing_007_coherence_guard = 0`, `invalid_pre_migration_hash_candidates = 0`, `orphaned_client_review_links = 0`, `mismatched_client_review_responses = 0`).
  *(Note: `--print-post-migration-audit-sql`, `--print-audit-sql`, and `--mode supabase-rpc` require migrations `007`–`013` and must **not** be run before migrating.)*
- Take a Supabase database backup/snapshot before running any migration.

### 2. Controlled Maintenance-Window Rollout Sequence
1. **Enable frontend & backend maintenance mode and drain old backend traffic:**
   - Enable `NEXT_PUBLIC_MAINTENANCE_MODE=true` on Vercel (or deploy the maintenance screen) so users see the scheduled maintenance screen cleanly.
   - Set `BRIEFREADY_MAINTENANCE_MODE=true` on Render Oregon and wait for the restart/cutover so all old backend traffic is drained and `/api/*` requests return HTTP `503 MAINTENANCE_MODE`, while `GET /health` returns HTTP `200` (`maintenance_mode: true`).
2. **Apply Production Migration `007` as `postgres`:**
   - Run [`supabase/migrations/007_immutable_project_revisions.sql`](../supabase/migrations/007_immutable_project_revisions.sql) (which creates `project_revisions`, backfills initial revisions, adds `public.create_cloud_project_with_initial_revision(...)`, and keeps transitional `current_revision_id` nullability and temporary `INSERT` compatibility until `008`).
3. **Deploy the updated RC backend while maintenance remains enabled:**
   - Deploy the updated Render Oregon backend with `BRIEFREADY_MAINTENANCE_MODE=true` still active, and confirm the rollout completed using `public.create_cloud_project_with_initial_revision(...)` across all project creation paths (`create`, `example`, `import`, `migrate`, conflict copies).
4. **Apply Migration `008` strictly after the updated RC backend deployment:**
   - Run [`supabase/migrations/008_enforce_project_revision_invariants.sql`](../supabase/migrations/008_enforce_project_revision_invariants.sql) as `postgres` to execute catch-up backfill, enforce `public.projects.current_revision_id NOT NULL`, and revoke direct `INSERT` on `public.projects`.
5. **Apply Migrations `009` through `013` sequentially as `postgres`:**
   - [`supabase/migrations/009_client_feedback_intelligence.sql`](../supabase/migrations/009_client_feedback_intelligence.sql)
   - [`supabase/migrations/010_phase3_feedback_revision_lineage.sql`](../supabase/migrations/010_phase3_feedback_revision_lineage.sql)
   - [`supabase/migrations/011_phase4_draft_baseline_and_review_metadata.sql`](../supabase/migrations/011_phase4_draft_baseline_and_review_metadata.sql)
   - [`supabase/migrations/012_schema_capability_probe.sql`](../supabase/migrations/012_schema_capability_probe.sql)
   - [`supabase/migrations/013_preserve_edited_proposal_on_accept.sql`](../supabase/migrations/013_preserve_edited_proposal_on_accept.sql) *(preserves saved owner edits on accept/reject transitions in `triage_feedback_proposal`)*
6. **Reload PostgREST and run the live post-migration read-only invariant audit:**
   - Execute `NOTIFY pgrst, 'reload schema';` in Supabase SQL Editor and run the post-migration audit (`python scripts/deployment_preflight.py --print-post-migration-audit-sql`, or `--print-audit-sql`) inside `BEGIN TRANSACTION READ ONLY; ... COMMIT;` verifying `all_capabilities_ready = true`, `rls_forced_table_count = 9`, `bad_overload_count = 0`, `invalid_project_revision_pointers = 0`, `duplicate_open_draft_projects = 0`, `broken_feedback_proposal_provenance = 0`, and zero invalid hashes.
   - Optionally run `python scripts/deployment_preflight.py --mode supabase-rpc` (now valid because Migration `012` is applied).
7. **Verify backend readiness and required schema capabilities (maintenance still on):**
   - Verify `GET /health` returns HTTP `200`.
   - Verify `GET /ready` reports `"maintenance_mode": true`, `"database_schema_ready": true`, `"migration_012_ready": true`, `"redis_reachable": true`, and all required capability flags ready.
8. **Disable backend maintenance, run smoke tests, then disable frontend maintenance:**
   - Set `BRIEFREADY_MAINTENANCE_MODE=false` on Render Oregon, wait for restart, and verify `GET /ready` returns HTTP `200` (`"ready": true`, `"database_schema_ready": true`).
   - Run authenticated API smoke tests (project creation, autosave, revision compare, feedback triage edit-save-accept, and draft generation).
   - Set `NEXT_PUBLIC_MAINTENANCE_MODE=false` on Vercel, redeploy, and verify `/workspace`, `/projects`, `/brief`, `/review`, `/health`, and `/ready`.

### 3. Non-Destructive Recovery Matrix (Never Drop Revision or Feedback User Data)
- **Migration `007` succeeds, backend cutover fails:** Keep `BRIEFREADY_MAINTENANCE_MODE=true` / maintenance page active while resolving the Render deploy. Never drop `project_revisions`. Do **not** run `008` until the updated RC backend using `create_cloud_project_with_initial_revision(...)` is deployed. If temporary `main` rollback is unavoidable before `008` runs, grant temporary column privilege `GRANT UPDATE (schema_version) ON TABLE public.projects TO authenticated;` (trigger `sync_and_protect_project_row()` still blocks actual `schema_version` mutations) until new backend deploys, then deploy RC backend and run `008` → `013`.
- **Migration `008` fails (`MIGRATION_008_INVARIANT_FAILED`):** Transaction rolls back atomically. Inspect anomalous `public.projects` rows (`current_revision_id IS NULL` or mismatched `readiness_classification`/`total_decisions`), repair row values forward, ensure only the updated RC backend is running, and re-run `008`.
- **Migration `009` succeeds, `010` fails:** Keep `BRIEFREADY_MAINTENANCE_MODE=true` (and even with maintenance off, fail-closed feature gates block `/compare` and `/generate-draft` with `503 FEATURE_MIGRATION_PENDING` and consume zero Gemini quota). Fix `010`, re-run `010` → `011` → `012` → `013`.
- **Migration `011`, `012`, or `013` fails:** Transaction rolls back atomically; feature gates and `/ready` fail closed (`503`). Fix SQL and re-run sequentially without touching prior `007`–`010` user records.
- **PostgREST cache stale (`PGRST202` / `FEATURE_MIGRATION_PENDING`):** Execute `NOTIFY pgrst, 'reload schema';` in Supabase SQL Editor (or restart PostgREST in Supabase Project Settings → API). Backend auto-invalidates its short capability cache on `PGRST202`/`404` and recovers automatically.
- **Backend `/ready` fails (`503`):** Inspect `checks` and `issues` in `/ready` response (`diagnostic_code`, `redis_reachable`, env flags) without exposing secrets; resolve missing env var, Redis issue, or pending migration before removing frontend maintenance mode.
- **Frontend deployment fails:** Keep `NEXT_PUBLIC_MAINTENANCE_MODE=true` or roll back to prior compatible build on Vercel while backend remains in maintenance mode.
- **Partial workflow error mid-session:** Revision draft and feedback tables remain immutable and idempotent (`STALE_DRAFT`, `OPEN_DRAFT_EXISTS`, `idx_prfl_one_approved_proposal`); inspect row state forward rather than deleting historical revisions.
