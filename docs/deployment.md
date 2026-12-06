# BriefReady Deployment Guide (Free-Tier Stack)

Target architecture:
- **Frontend:** Vercel (`frontend/`)
- **Backend:** Render (`backend/`, via root `render.yaml`)
- **AI Provider:** Google Gemini API Free Tier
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
2. Click **Add Widget**, choose **Managed** mode, and add your exact frontend hostnames under **Hostname Management** (for example, `your-app.vercel.app` and `localhost` for testing).
3. Copy the **Site Key** (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`) and **Secret Key** (`TURNSTILE_SECRET_KEY`).
4. Set `TURNSTILE_ALLOWED_HOSTNAMES` on Render to match your exact allowed hostnames (for example, `your-app.vercel.app`).
5. Keep `TURNSTILE_EXPECTED_ACTION=briefready_analyze`.

---

## Step 3 — Generate Secrets & Gemini Key

1. Obtain a `GEMINI_API_KEY` from https://aistudio.google.com/ and confirm your supported `GEMINI_MODEL` (for example, `gemini-3.8-flash`). Do not enable paid billing unless intentionally upgrading.
2. Generate strong random secrets locally (for `RATE_LIMIT_HMAC_SECRET` and `ADMIN_USAGE_TOKEN`), e.g.:
   ```powershell
   conda run -p D:\project_env python -c "import secrets; print('HMAC=', secrets.token_hex(32)); print('ADMIN=', secrets.token_urlsafe(32))"
   ```

---

## Step 4 — Deploy Backend on Render

1. Connect the GitHub repository in Render using [render.yaml](../render.yaml) (`rootDir: backend`).
2. Render runs:
   - Build: `pip install -r requirements.txt`
   - Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - Liveness probe: `/health`
3. Configure all Render environment variables:
   - `APP_ENV=production`
   - `GEMINI_API_KEY=<your-key>`
   - `GEMINI_MODEL=gemini-3.8-flash`
   - `GEMINI_DAILY_CALL_LIMIT=10`
   - `GEMINI_CALLS_PER_MINUTE=2`
   - `GEMINI_MAX_CONCURRENT_CALLS=1`
   - `GEMINI_MAX_OUTPUT_TOKENS=4096`
   - `GEMINI_MAX_RETRIES=0`
   - `GEMINI_TIMEOUT_SECONDS=45.0`
   - `CLIENT_ANALYSES_PER_MINUTE=3`
   - `CLIENT_ANALYSES_PER_DAY=10`
   - `MAX_REQUEST_CHARS=12000`
   - `MAX_REQUEST_BODY_BYTES=65536`
   - `UPSTASH_REDIS_REST_URL=<your-upstash-url>`
   - `UPSTASH_REDIS_REST_TOKEN=<your-upstash-token>`
   - `RATE_LIMIT_HMAC_SECRET=<generated-64-hex-secret>`
   - `TURNSTILE_ENABLED=true`
   - `TURNSTILE_SECRET_KEY=<your-turnstile-secret>`
   - `TURNSTILE_ALLOWED_HOSTNAMES=<your-vercel-domain.vercel.app>`
   - `TURNSTILE_EXPECTED_ACTION=briefready_analyze`
   - `ADMIN_USAGE_TOKEN=<generated-admin-token>`
   - `FRONTEND_ORIGIN=https://<your-vercel-domain>.vercel.app`
   - `ALLOWED_HOSTS=<your-render-service>.onrender.com`
   - `TRUST_PROXY_HEADERS=true`
4. Verify `/health` returns `200` and `/ready` returns `200` with `"ready": true`.

---

## Step 5 — Deploy Frontend on Vercel

1. Import the GitHub repository in Vercel and set **Root Directory** to `frontend`.
2. Set ONLY public frontend environment variables in Vercel:
   - `NEXT_PUBLIC_API_BASE_URL=https://<your-render-service>.onrender.com`
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<your-turnstile-site-key>`
3. Never place `GEMINI_API_KEY`, `TURNSTILE_SECRET_KEY`, `UPSTASH_REDIS_REST_TOKEN`, `RATE_LIMIT_HMAC_SECRET`, or `ADMIN_USAGE_TOKEN` in Vercel environment variables.
