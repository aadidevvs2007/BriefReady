# Supabase Authentication & Cloud Persistence Setup Guide

BriefReady uses **Supabase Auth + Supabase PostgreSQL (Row Level Security)** for durable multi-session user accounts and project storage, operating strictly within the Supabase Free Plan.

---

## Supabase Free Plan Constraints (No Paid Upgrades Required)

- **Database storage:** 500 MB (project states stored as compact validated JSONB alongside relational indexes)
- **Authentication:** 50,000 Monthly Active Users (MAU)
- **API egress:** 5 GB / month
- **Active projects:** Up to 2 free projects per Supabase organization
- **Inactivity notice:** Free projects automatically pause after **7 consecutive days of inactivity** and can be unpaused manually in the Supabase Dashboard.

> [!IMPORTANT]
> Never expose `SUPABASE_SECRET_KEY`, `service_role`, `SUPABASE_JWT_SECRET`, or any secret API key in `frontend/.env.local`, Vercel environment variables, or any `NEXT_PUBLIC_*` variable. BriefReady enforces owner database security using the signed-in user's JWT directly against PostgreSQL RLS policies (`auth.uid() = owner_id`), reserving server-only `SUPABASE_SECRET_KEY` exclusively for the two narrow public review RPCs inside FastAPI.

---

## 1. Create the Supabase Project

1. Sign in to [Supabase](https://supabase.com/dashboard) and click **New Project**.
2. Choose your Free Plan organization and pick a database password (store it in your password manager—BriefReady runtime calls use HTTPS PostgREST + caller JWTs rather than direct Postgres credentials).
3. Open **Project Settings -> Data API / API Keys** and note:
   - **Project URL** (`https://<your-project-ref>.supabase.co`)
   - **Publishable key** (`sb_publishable_...`, or legacy `anon` public key)

---

## 2. Apply the Database Schema, Explicit Privileges & RLS Policies

Open **SQL Editor** in the Supabase Dashboard and run these versioned migrations in order (noting that transitional deployments split backend cutovers between `004`/`005` and between `007`/`008` as detailed in [`docs/deployment.md`](./deployment.md)):

1. [`supabase/migrations/001_init_profiles_and_projects.sql`](../supabase/migrations/001_init_profiles_and_projects.sql)
2. [`supabase/migrations/002_client_review_links.sql`](../supabase/migrations/002_client_review_links.sql)
3. [`supabase/migrations/003_harden_client_review_permissions.sql`](../supabase/migrations/003_harden_client_review_permissions.sql)
4. [`supabase/migrations/004_enable_server_gateway_review_rpc.sql`](../supabase/migrations/004_enable_server_gateway_review_rpc.sql) *(transitional grant before backend rollout — see [`docs/deployment.md`](./deployment.md) Step 6)*
5. [`supabase/migrations/005_restrict_review_rpc_to_server_gateway.sql`](../supabase/migrations/005_restrict_review_rpc_to_server_gateway.sql) *(final RPC isolation to `service_role` only — run strictly after deploying the secret-key backend)*
6. [`supabase/migrations/006_restrict_trigger_function_execution.sql`](../supabase/migrations/006_restrict_trigger_function_execution.sql) *(revoke direct `EXECUTE` on internal trigger functions `handle_new_user` and `set_updated_at`)*
7. [`supabase/migrations/007_immutable_project_revisions.sql`](../supabase/migrations/007_immutable_project_revisions.sql) *(apply during maintenance mode **before** deploying the updated RC backend: adds canonical state hashing, `project_revisions`, initial backfill, and `public.create_cloud_project_with_initial_revision(...)` while keeping transitional `INSERT` compatibility)*
8. [`supabase/migrations/008_enforce_project_revision_invariants.sql`](../supabase/migrations/008_enforce_project_revision_invariants.sql) *(apply strictly **after** Migration `007` and **after** deploying the updated RC backend using `create_cloud_project_with_initial_revision(...)` across all project creation paths: runs catch-up backfill, enforces `current_revision_id NOT NULL`, and revokes direct project `INSERT`)*
9. [`supabase/migrations/009_client_feedback_intelligence.sql`](../supabase/migrations/009_client_feedback_intelligence.sql) *(Phase 2: `feedback_analysis_batches`, `feedback_analysis_batch_responses`, `feedback_proposals`, quote provenance triggers, and triage RPCs — apply sequentially after `008`)*
10. [`supabase/migrations/010_phase3_feedback_revision_lineage.sql`](../supabase/migrations/010_phase3_feedback_revision_lineage.sql) *(Phase 3: `project_revision_feedback_links`, eligibility enforcement, duplicate-application index, and draft creation RPC)*
11. [`supabase/migrations/011_phase4_draft_baseline_and_review_metadata.sql`](../supabase/migrations/011_phase4_draft_baseline_and_review_metadata.sql) *(Phase 4: immutable draft baseline snapshots `base_snapshot_state`/`base_project_metadata` and `review_metadata`)*
12. [`supabase/migrations/012_schema_capability_probe.sql`](../supabase/migrations/012_schema_capability_probe.sql) *(read-only catalog probe `get_briefready_schema_capabilities()` for `/ready` and fail-closed feature gates)*
13. [`supabase/migrations/013_preserve_edited_proposal_on_accept.sql`](../supabase/migrations/013_preserve_edited_proposal_on_accept.sql) *(RC fix: preserves saved `owner_edited_title`, `owner_edited_description`, `owner_confirmation_note`, and `linked_decision_id` during status-only accept/reject transitions in `triage_feedback_proposal`)*

> [!NOTE]
> Migrations `007`–`013` are part of the Release Candidate (`rc/feedback-and-tutorial`) schema rollout and have **not** been applied to Production. Always run `backend/scripts/deployment_preflight.py --mode offline-repo` locally and follow the exact maintenance-window rollout in [`docs/deployment.md`](./deployment.md) Step 7 (`007` -> deploy updated RC backend -> `008` -> `009`–`013`).

Migration `001` configures **both** Supabase Data API security layers safely in one idempotent script:
- **Explicit Schema & Table Privileges (`GRANT`/`REVOKE`):**
  - Preserves Supabase's existing `public` schema permissions while explicitly ensuring `USAGE` on schema `public` is granted to `authenticated`.
  - Revokes all table privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role` on `public.profiles` and `public.projects` first (ensuring zero anonymous or direct `service_role` table access).
  - Grants `SELECT, INSERT, UPDATE` only (no `DELETE`) on `public.profiles` to `authenticated`.
  - Grants `SELECT, INSERT, UPDATE, DELETE` on `public.projects` to `authenticated`.
  - Does not rely on `service_role` or alter `service_role` BYPASSRLS defaults.
- **Tables, Signup Trigger & Strict RLS (`FORCE ROW LEVEL SECURITY`):**
  - `public.profiles` linked `1:1` to `auth.users(id)` (`ON DELETE CASCADE`) with automatic signup trigger (`handle_new_user`), constraints, and `FORCE ROW LEVEL SECURITY` (`(select auth.uid()) = id`).
  - `public.projects` with `owner_id`, `version` optimistic concurrency counter, relational summary columns (`readiness_score`, `unresolved_decisions`, `is_example`, etc.), validated `state jsonb`, covering indexes, and `FORCE ROW LEVEL SECURITY` (`(select auth.uid()) = owner_id`).

Verify both tables appear under **Table Editor** with **RLS Enabled** and inspect privileges via SQL Editor (`information_schema.table_privileges`) if needed.

Migration `002_client_review_links.sql` adds **Client Review Links & Persistent Cloud Collaboration** cleanly without adding any `service_role` secret key:
- Creates `public.client_review_links` (SHA-256 `token_hash` regex check, `snapshot_version`, SHA-256 `snapshot_hash`, strictly allowlisted `snapshot_payload jsonb`, status, expiry, revocation) and `public.client_review_responses` (append-only client submissions with idempotency `submission_key`).
- Revokes all table privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role` on both tables; grants `SELECT, INSERT, UPDATE, DELETE` on `client_review_links` and `SELECT, UPDATE` on `client_review_responses` to `authenticated` under `FORCE ROW LEVEL SECURITY` (`(select auth.uid()) = owner_id`). **`anon` and `service_role` have zero direct table privileges.**
- Exposes only two restricted `SECURITY DEFINER` RPCs (`public.get_public_client_review` and `public.submit_public_client_review`) with `set search_path = ''`, qualified table references, zero dynamic SQL, SHA-256 `token_hash` + expiry/revocation checks, and snapshot target validation. `EXECUTE` is revoked from `PUBLIC` and granted solely to `anon, authenticated`.
- **Production environment variables:** Cloud review persistence uses your `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` / `NEXT_PUBLIC_SUPABASE_*` variables (`PUBLIC_REVIEW_READS_PER_MINUTE=30`, `PUBLIC_REVIEW_WRITES_PER_MINUTE=10`), plus `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<public-cloudflare-site-key>` on Vercel and `TURNSTILE_EXPECTED_ACTION=briefready_analyze` / `TURNSTILE_REVIEW_ACTION=briefready_review` on Render Oregon.

Migration `003_harden_client_review_permissions.sql` hardens live review privileges and RLS cleanly after `002`:
- Replaces `"crl_update_own"` on `public.client_review_links` so both `USING` and `WITH CHECK` verify ownership of both `owner_id` and the target `public.projects` row.
- Revokes table-wide `UPDATE` on `public.client_review_responses` from `authenticated` (retaining `SELECT`) and grants column-level `UPDATE (applied_to_ledger, applied_at)` only.
- Preserves `FORCE ROW LEVEL SECURITY` and zero direct privileges for `PUBLIC`, `anon`, and `service_role`.

Migrations `004`–`006` complete server-gateway isolation cleanly across zero-breakage deployment phases:
- **`004_enable_server_gateway_review_rpc.sql` (Transitional):** Revokes `PUBLIC` execute and adds `EXECUTE` for `service_role` on `get_public_client_review` and `submit_public_client_review` while temporarily leaving `anon`/`authenticated` grants intact during the backend rollout.
- **`005_restrict_review_rpc_to_server_gateway.sql` (Final RPC Isolation):** Revokes `EXECUTE` from `PUBLIC`, `anon`, and `authenticated` on both review RPCs so only FastAPI (using server-only `SUPABASE_SECRET_KEY` with caller `Authorization` omitted) can invoke them under Cloudflare Turnstile and Redis rate limits. `service_role` continues to have **zero** direct table grants on `profiles`, `projects`, `client_review_links`, and `client_review_responses`.
- **`006_restrict_trigger_function_execution.sql` (Trigger Function Hardening):** Revokes direct `EXECUTE` privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role` on `public.handle_new_user()` and `public.set_updated_at()` while keeping triggers functional.

Migrations `007`–`013` add **Immutable Revisions, Client Feedback Intelligence, Draft Baselines, Schema Capability Probes, and Triage Edit Preservation** (following the staged cutover sequence `007` -> RC backend deployment -> `008` -> `009`–`013` in [`docs/deployment.md`](./deployment.md)):
- **`007_immutable_project_revisions.sql` & `008_enforce_project_revision_invariants.sql`:** `007` (applied before RC backend deployment) creates `public.project_revisions` with SHA-256 canonical `state_hash` verification, immutability triggers (`guard_project_revision_immutability`), and atomic RPCs including `public.create_cloud_project_with_initial_revision(...)` while preserving temporary `INSERT` compatibility; `008` (applied strictly after deploying the updated RC backend using `create_cloud_project_with_initial_revision`) runs catch-up backfill, enforces `current_revision_id NOT NULL`, and revokes direct `INSERT` on `public.projects`.
- **`009_client_feedback_intelligence.sql` & `010_phase3_feedback_revision_lineage.sql`:** Add `feedback_analysis_batches`, `feedback_analysis_batch_responses`, `feedback_proposals`, and `project_revision_feedback_links` with composite owner/project foreign keys, verified verbatim quote enforcement, and duplicate-application guards (`idx_prfl_one_approved_proposal`).
- **`011_phase4_draft_baseline_and_review_metadata.sql` & `012_schema_capability_probe.sql`:** Add immutable pre-draft baseline columns (`base_snapshot_schema_version`, `base_snapshot_state`, `base_project_metadata`) plus `review_metadata` on `project_revisions`, and add read-only catalog probe `public.get_briefready_schema_capabilities()` for `/ready` and fail-closed `503 FEATURE_MIGRATION_PENDING` gates.
- **`013_preserve_edited_proposal_on_accept.sql`:** Updates `public.triage_feedback_proposal` so transitioning a previously edited proposal to `accepted`, `rejected`, or `pending` preserves saved `owner_edited_title`, `owner_edited_description`, `owner_confirmation_note`, and `linked_decision_id`.

---

## 3. Configure Supabase Authentication URLs

In Supabase Dashboard -> **Authentication -> Providers -> Email**:
1. Ensure **Email** provider is enabled.
2. Decide whether email confirmation is required (**Confirm email** toggle). BriefReady handles both: showing an inbox verification message when confirmation is on, or signing the user into `/projects` immediately when confirmation is off.

In **Authentication -> URL Configuration**:
- **Site URL:** `https://brief-ready-indol.vercel.app` (or `http://localhost:3000` during local testing)
- **Redirect URLs** (add both local and production callback paths):
  - `http://localhost:3000/auth/confirm`
  - `http://localhost:3000/reset-password`
  - `https://brief-ready-indol.vercel.app/auth/confirm`
  - `https://brief-ready-indol.vercel.app/reset-password`

---

## 4. Environment Variable Split (Vercel vs. Render)

### Frontend (`frontend/.env.local` or Vercel Environment Variables)
| Variable | Value | Notes |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_API_BASE_URL` | `https://briefready-j8gb.onrender.com` (prod) / `http://127.0.0.1:8000` (local) | FastAPI backend URL |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | `<public-cloudflare-site-key>` | Cloudflare Turnstile public site key (used by `/workspace` and `/review`) |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` | Public project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `<your-publishable-key>` | Public client key only |
| `NEXT_PUBLIC_PASSWORD_RECOVERY_ENABLED` | `true` / `false` | Shows "Forgot password?" link only when email delivery is configured |
| `NEXT_PUBLIC_DEMO_EMAIL` | Optional low-privilege demo user email | Leave unset unless sharing a manual demo login |
| `NEXT_PUBLIC_DEMO_PASSWORD` | Optional demo user password | Rendered on `/login` only when **both** demo vars are set |

### Backend (`backend/.env` or Render `briefready-api-oregon` Environment Variables)
| Variable | Value | Notes |
| :--- | :--- | :--- |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` | Used for JWKS issuer verification and HTTPS PostgREST requests |
| `SUPABASE_PUBLISHABLE_KEY` | `<your-publishable-key>` | Sent as `apikey` header alongside verified caller `Authorization: Bearer <jwt>` for ordinary owner CRUD |
| `SUPABASE_SECRET_KEY` | `<sb_secret-key>` | Server-only Secret API key sent **only** as `apikey` (without `Authorization`) for the two public client-review RPCs; **NEVER** configure on Vercel |
| `SUPABASE_ANON_KEY` | Optional fallback if publishable key is omitted | Same public PostgREST scope |
| `SUPABASE_JWT_SECRET` | Optional legacy fallback (`""` recommended) | Asymmetric JWKS (`ES256`/`RS256`) requires no shared secret |
| `SUPABASE_JWKS_TTL_SECONDS` | `3600` | Local JWKS key cache lifetime |
| `SUPABASE_TIMEOUT_SECONDS` | `8.0` | Timeout per Supabase JWKS / PostgREST HTTPS call |
| `PROJECT_OPS_PER_MINUTE` | `120` | Fixed-window rate limit for cloud project CRUD endpoints |
| `PUBLIC_REVIEW_READS_PER_MINUTE` | `30` | Per-IP rate limit for `/api/public/reviews/inspect` |
| `PUBLIC_REVIEW_WRITES_PER_MINUTE` | `10` | Per-IP rate limit for `/api/public/reviews/respond` |
| `TURNSTILE_EXPECTED_ACTION` | `briefready_analyze` | Expected Turnstile action for `POST /api/analyze` |
| `TURNSTILE_REVIEW_ACTION` | `briefready_review` | Expected Turnstile action for `POST /api/public/reviews/respond` |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1,briefready-j8gb.onrender.com` | Include your Render backend hostname in production |
| `FRONTEND_ORIGIN` | `https://brief-ready-indol.vercel.app` | Must match Vercel domain for CORS preflight (`PUT`, `DELETE`, `Authorization`) |

---

## 5. Optional: Creating a Manual Public Demo Account

BriefReady does **not** automatically create or seed user credentials. If you choose to expose an optional "Explore Demo Workspace" card on `/login`:
1. Manually create a normal non-privileged user in Supabase **Authentication -> Users -> Add User** (e.g., `demo@example.com` with an arbitrary strong password).
2. Set both `NEXT_PUBLIC_DEMO_EMAIL` and `NEXT_PUBLIC_DEMO_PASSWORD` in Vercel.
3. Only when **both** variables are set will `/login` display the optional Demo Account login helper. Leave both unset in strict private deployments.

---

## 6. Post-Setup Live Verification Checklist

Once you configure live Supabase credentials locally or in production:
1. Run `supabase` migration `001_init_profiles_and_projects.sql` and verify RLS is enabled on `profiles` and `projects`.
2. Visit `/signup` and register a user; confirm `profiles` row is created by `on_auth_user_created`.
3. Sign in at `/login`, visit `/projects`, and click **Create Example Project** (confirms PostgreSQL insert + zero Gemini quota consumption).
4. Open `/brief`, edit text and toggle checklist items, reload browser (`F5`), and verify changes persist from PostgreSQL.
5. Sign in with a second account in an incognito window and verify Project A is invisible (`GET /api/projects` returns `[]` and direct `GET /api/projects/<id-from-user-a>` returns `403`/`404`).
6. If prior `localStorage` projects exist on the device, verify the **Import Browser-Local Projects** panel imports them cleanly into the signed-in account and skips duplicates on retry.
7. Run migrations `002_client_review_links.sql` and `003_harden_client_review_permissions.sql` in exact order in Supabase SQL Editor, open a saved cloud project -> Stage 5 (**Deliver**) -> click **Share for review** -> **Preview Client View** / **Create Review Link**, open `/review#token=...` in a private/logged-out browser, submit **Approve Scope** or a targeted decision comment, and confirm feedback persists cross-device without auto-confirming unrelated Decision Ledger items.

> [!NOTE]
> Automated test runs (`pytest` `109`, `vitest` `100` across `20` files including `PGlite` PostgreSQL migrations `001`–`013`, plus `playwright` `12`) verify all revision, feedback, privilege, RPC gateway isolation, trigger-execution revocation, and RLS guards locally using offline stores and embedded PostgreSQL; live Supabase execution happens only when you follow [`docs/deployment.md`](./deployment.md) against your own Supabase project.
