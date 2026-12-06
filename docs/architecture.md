# BriefReady Architecture

## High-Level System Overview

BriefReady uses a layered full-stack architecture designed to protect Google Gemini Free Tier quota while guaranteeing verbatim evidence verification:

```text
Public Visitor (Browser)
        │
        │ Cloudflare Turnstile Token + Explicit Privacy Acknowledgement
        ▼
Vercel Next.js Frontend (`https://brief-ready-indol.vercel.app`, TypeScript, React, Tailwind CSS)
        │
        │ HTTP + JSON (NEXT_PUBLIC_API_BASE_URL)
        ▼
Active Render FastAPI Backend — Oregon / US West (`briefready-api-oregon`, `https://briefready-j8gb.onrender.com`)
*(Original legacy Singapore service `briefready-api` at `https://briefready-api-n3c9.onrender.com` is retained separately via `render.yaml`)*
  ├── Middleware: BodySizeLimit (413), TrustedHost, CORS, SecurityHeaders (HTTPS HSTS)
  ├── api/routes.py          -> /health, /ready, /api/samples, /api/analyze, /api/analyze/demo, /api/brief/rebuild, /api/admin/usage
  └── services/
        ├── rate_limit.py    -> Secure CF-Connecting-IP resolution + HMAC-SHA256 per-IP rate limiting
        ├── turnstile.py     -> Cloudflare Siteverify validation + atomic Redis replay guard
        ├── quota_store.py   -> Upstash Redis (prod) / InMemory (dev) atomic Lua + leases
        ├── gemini_quota.py  -> Central global quota reservation, concurrency lease heartbeat, & token accounting
        └── analyzer.py      -> Pipeline orchestration
  └── intelligence/
        ├── extraction.py    -> Google Gemini API (google-genai, ThinkingLevel.LOW, 180s timeout, structured JSON, temperature=0.1, max_output_tokens=4096, tools=None, attempts=1)
        ├── evidence.py      -> Independent Python verbatim substring & offset verification
        ├── ambiguity.py     -> Contextual vague-phrase detection
        ├── missing_info.py  -> Domain-specific gap checklists
        ├── contradictions.py-> Deterministic + semantic conflict candidate detection
        ├── dependencies.py  -> Decision dependency chains
        ├── prioritisation.py-> Explainable HIGH / MEDIUM / LOW prioritisation
        ├── questions.py     -> Targeted clarification question generator
        └── brief_builder.py -> Deterministic brief & checklist assembly
```

## Core Architectural Invariants

1. **Protection Before Provider Calls:** Every live `/api/analyze` request passes body-size limits, schema & privacy-acknowledgement validation, per-IP rate limiting, Turnstile verification, concurrency lease acquisition, and atomic global quota reservation *before* calling Gemini.
2. **Fail-Closed Production Safeguards:** When `APP_ENV=production`, Upstash Redis and Cloudflare Turnstile are mandatory; missing credentials or Redis/Siteverify outages return HTTP `503` without falling back to in-memory counters.
3. **LLM Extracts, Backend Validates:** Gemini performs structured extraction (`GEMINI_MODEL=gemini-3.5-flash-lite` in production with `ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0`, `temperature=0.1` sent in config, `max_output_tokens` enforced, and SDK auto-retries disabled `attempts=1`) validated by Pydantic (`LLMExtractionOutput`); Python independently verifies every verbatim quotation and builds the brief deterministically.
4. **Privacy & Secret Hygiene:** `GEMINI_API_KEY`, `TURNSTILE_SECRET_KEY`, `UPSTASH_REDIS_REST_TOKEN`, `RATE_LIMIT_HMAC_SECRET`, and `ADMIN_USAGE_TOKEN` stay strictly server-side; raw request bodies and visitor IPs are never logged.

See [security.md](security.md) and [quota-management.md](quota-management.md) for detailed design documentation.
