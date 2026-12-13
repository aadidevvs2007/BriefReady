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
> Never expose `service_role`, `SUPABASE_JWT_SECRET`, or any secret API key in `frontend/.env.local` or any `NEXT_PUBLIC_*` environment variable. BriefReady enforces database security using the signed-in user's JWT directly against PostgreSQL RLS policies (`auth.uid() = owner_id`).

---

## 1. Create the Supabase Project

1. Sign in to [Supabase](https://supabase.com/dashboard) and click **New Project**.
2. Choose your Free Plan organization and pick a database password (store it in your password manager—BriefReady runtime calls use HTTPS PostgREST + caller JWTs rather than direct Postgres credentials).
3. Open **Project Settings -> Data API / API Keys** and note:
   - **Project URL** (`https://<your-project-ref>.supabase.co`)
   - **Publishable key** (`sb_publishable_...`, or legacy `anon` public key)

---

## 2. Apply the Database Schema, Explicit Privileges & RLS Policies

Open **SQL Editor** in the Supabase Dashboard and run these versioned migrations in exact order:

1. [`supabase/migrations/001_init_profiles_and_projects.sql`](../supabase/migrations/001_init_profiles_and_projects.sql)
2. [`supabase/migrations/002_client_review_links.sql`](../supabase/migrations/002_client_review_links.sql)
3. [`supabase/migrations/003_harden_client_review_permissions.sql`](../supabase/migrations/003_harden_client_review_permissions.sql)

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
| `SUPABASE_PUBLISHABLE_KEY` | `<your-publishable-key>` | Sent as `apikey` header alongside verified caller `Authorization: Bearer <jwt>` |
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
> Automated test runs (`pytest` `66`, `vitest` `49`, `playwright` `8`, `PGlite` PostgreSQL security suite) verify all review-link flows, privileges, and RPC guards locally using offline stores and embedded PostgreSQL; live Supabase execution of `002_client_review_links.sql` happens only when you run Step 2 above against your Supabase project.
