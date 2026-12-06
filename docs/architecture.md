# BriefReady Architecture

## High-Level System Overview

BriefReady uses a layered full-stack architecture designed to protect Google Gemini Free Tier quota while guaranteeing verbatim evidence verification:

```text
Public Visitor (Browser)
        │
        │ Cloudflare Turnstile Token + Explicit Privacy Acknowledgement
        ▼
Vercel Next.js Frontend (TypeScript, React, Tailwind CSS)
        │
        │ HTTP + JSON (NEXT_PUBLIC_API_BASE_URL)
        ▼
Render FastAPI Backend (Python 3.12, Pydantic)
  ├── Middleware: BodySizeLimit (413), TrustedHost, CORS, SecurityHeaders
  ├── api/routes.py          -> /health, /ready, /api/samples, /api/analyze, /api/analyze/demo, /api/brief/rebuild, /api/admin/usage
  └── services/
        ├── rate_limit.py    -> Secure IP resolution + HMAC-SHA256 per-IP rate limiting
        ├── turnstile.py     -> Cloudflare Siteverify validation
        ├── quota_store.py   -> Upstash Redis (prod) / InMemory (dev) atomic Lua + leases
        ├── gemini_quota.py  -> Central global quota reservation, concurrency lease, & token accounting
        └── analyzer.py      -> Pipeline orchestration
  └── intelligence/
        ├── extraction.py    -> Google Gemini API (google-genai, max_output_tokens, no tools, no hidden SDK retries)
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
3. **LLM Extracts, Backend Validates:** Gemini produces structured JSON validated by Pydantic (`LLMExtractionOutput`) with `max_output_tokens` enforced and SDK auto-retries disabled (`attempts=1`); Python independently verifies every quotation and builds the brief deterministically.
4. **Privacy & Secret Hygiene:** `GEMINI_API_KEY`, `TURNSTILE_SECRET_KEY`, `UPSTASH_REDIS_REST_TOKEN`, `RATE_LIMIT_HMAC_SECRET`, and `ADMIN_USAGE_TOKEN` stay strictly server-side; raw request bodies and visitor IPs are never logged.

See [security.md](security.md) and [quota-management.md](quota-management.md) for detailed design documentation.
