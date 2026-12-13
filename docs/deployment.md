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
   - `PUBLIC_REVIEW_READS_PER_MINUTE=30`
   - `PUBLIC_REVIEW_WRITES_PER_MINUTE=10`
3. Verify `https://briefready-j8gb.onrender.com/health` returns `200` and `/ready` returns `200` with `"ready": true` (note: `/docs` returns `404` when `APP_ENV=production`). Also apply Supabase migrations in exact order (`001_init_profiles_and_projects.sql`, `002_client_review_links.sql`, `003_harden_client_review_permissions.sql`) as detailed in [`docs/supabase-setup.md`](./supabase-setup.md).

---

## Step 5 — Configure Frontend on Vercel

1. Import the GitHub repository in Vercel and set **Root Directory** to `frontend`.
2. Set ONLY public frontend environment variables in Vercel:
   - `NEXT_PUBLIC_API_BASE_URL=https://briefready-j8gb.onrender.com`
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<public-cloudflare-site-key>`
   - `NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<supabase-publishable-key>`
3. Never place `GEMINI_API_KEY`, `TURNSTILE_SECRET_KEY`, `UPSTASH_REDIS_REST_TOKEN`, `RATE_LIMIT_HMAC_SECRET`, or `ADMIN_USAGE_TOKEN` in Vercel environment variables.
4. Confirm `https://brief-ready-indol.vercel.app` loads `/workspace`, displays `Gemini Ready`, completes Turnstile verification, and runs end-to-end `/api/analyze` cleanly against Oregon.

---

## Step 6 — Controlled Turnstile Action Transition Rollout & Rollback

When upgrading a live production deployment where the previous frontend still emits `briefready_analyze` on `/review` while the new backend expects `briefready_review` on `POST /api/public/reviews/respond`, follow this exact rollout sequence:

> [!NOTE]
> `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION` defaults to `false`, applies **only** to `POST /api/public/reviews/respond` (never `/api/analyze`), and preserves all Cloudflare Siteverify, hostname, and Redis replay checks. Compatibility prevents an action-mismatch outage between the backend and frontend updates, but it does **not** guarantee zero downtime from provider container restarts or independent deployment failures.

### Step A — Database
- Confirm migrations `001_init_profiles_and_projects.sql` and `002_client_review_links.sql` are already applied and live hardening is intact.
- Apply `supabase/migrations/003_harden_client_review_permissions.sql` in Supabase SQL Editor when appropriate (it is idempotent and reasserts the hardened `crl_update_own` policy and column-level `UPDATE (applied_to_ledger, applied_at)` grants).

### Step B — Render Oregon first
Deploy the updated backend to `briefready-api-oregon` with:
- `TURNSTILE_EXPECTED_ACTION=briefready_analyze`
- `TURNSTILE_REVIEW_ACTION=briefready_review`
- `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=true`

Verify `GET https://briefready-j8gb.onrender.com/health` (`200`) and `GET /ready` (`200`). During this window:
- Existing old-frontend review tokens (`briefready_analyze`) still work on `/api/public/reviews/respond`.
- New-frontend review tokens (`briefready_review`) also work on `/api/public/reviews/respond`.
- `POST /api/analyze` strictly continues accepting **only** `briefready_analyze`.

### Step C — Vercel second
Deploy the updated frontend (`brief-ready-indol.vercel.app`) with `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<public-cloudflare-site-key>`. Verify:
- The `/review` Turnstile widget renders with `action="briefready_review"`.
- A test client-review submission succeeds cleanly end-to-end.
- Normal `/workspace` analysis (`POST /api/analyze`) continues succeeding.

### Step D — Disable compatibility immediately
Once the updated frontend is verified live, immediately set on Render Oregon:
- `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=false` *(or unset the variable, as its default is `false`)*

Wait for Render to restart, then verify:
- New `briefready_review` review tokens succeed on `/api/public/reviews/respond`.
- Legacy `briefready_analyze` tokens are rejected with `403 TURNSTILE_ACTION_MISMATCH` on `/api/public/reviews/respond`.
- `briefready_analyze` remains valid on `/api/analyze`, while `briefready_review` is rejected on `/api/analyze`.

### Rollback Procedure
If Vercel must temporarily be rolled back to the older frontend build **after** Step D has disabled compatibility:
1. First set `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=true` on Render Oregon and wait for the backend restart before/while rolling back Vercel so legacy review links do not break.
2. Once a corrected frontend emitting `briefready_review` is re-deployed and verified, set `TURNSTILE_REVIEW_ALLOW_LEGACY_ANALYZE_TRANSITION=false` again immediately.
