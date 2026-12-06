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
5. Keep `TURNSTILE_EXPECTED_ACTION=briefready_analyze`.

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
   - `ADMIN_USAGE_TOKEN=<generated-admin-token>`
   - `FRONTEND_ORIGIN=https://brief-ready-indol.vercel.app`
   - `ALLOWED_HOSTS=briefready-j8gb.onrender.com`
   - `TRUST_PROXY_HEADERS=true`
3. Verify `https://briefready-j8gb.onrender.com/health` returns `200` and `/ready` returns `200` with `"ready": true` (note: `/docs` returns `404` when `APP_ENV=production`).

---

## Step 5 — Configure Frontend on Vercel

1. Import the GitHub repository in Vercel and set **Root Directory** to `frontend`.
2. Set ONLY public frontend environment variables in Vercel:
   - `NEXT_PUBLIC_API_BASE_URL=https://briefready-j8gb.onrender.com`
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<your-turnstile-site-key>`
3. Never place `GEMINI_API_KEY`, `TURNSTILE_SECRET_KEY`, `UPSTASH_REDIS_REST_TOKEN`, `RATE_LIMIT_HMAC_SECRET`, or `ADMIN_USAGE_TOKEN` in Vercel environment variables.
4. Confirm `https://brief-ready-indol.vercel.app` loads `/workspace`, displays `Gemini Ready`, completes Turnstile verification, and runs end-to-end `/api/analyze` cleanly against Oregon.
