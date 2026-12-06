# AI Usage, Data Provenance & External Services Disclosure

This document describes how artificial intelligence, external APIs, and development assistants are used in **BriefReady**.

---

## 1. Google Gemini API Role & Free-Tier Privacy Disclosure

BriefReady uses the **Google Gemini API** exclusively on the backend (`backend/app/intelligence/extraction.py`) via the official `google-genai` Python SDK.

- **Free-Tier Data Handling Disclosure:** The owner uses Google's Gemini API Free Tier. Under Google's published pricing/terms for the Gemini Free Tier, submitted content may be used by Google to improve its products. BriefReady displays a clear notice and requires explicit user acknowledgement (`privacy_acknowledged: true`) before sending any live request to Gemini:
  > *"Your project request will be processed using the Google Gemini API. When using the Gemini Free Tier, submitted content may be used by Google to improve its products. Do not submit confidential client information unless you have permission to share it."*
- **Upgrading to Paid Tier:** If the owner later switches to a paid Gemini API billing tier with different data-retention/training terms, the disclosure text and this document must be updated explicitly to reflect the active tier's terms.
- **Scoped Role & Bounds:** Gemini performs a single structured JSON extraction call (`gemini-3.5-flash-lite` recommended in production) configured with `ThinkingLevel.LOW`, `GEMINI_TIMEOUT_SECONDS=180.0` (`180,000` ms client timeout and `X-Server-Timeout: 180`), `GEMINI_MAX_OUTPUT_TOKENS` (`4096` default), `temperature=0.1` (preserved in config even if a selected model ignores custom temperature), `tools=None` (no Search or Maps grounding), and SDK auto-retries disabled (`attempts=1`). Python validates structured output via Pydantic, verifies every verbatim quotation, and assembles the brief deterministically.
- **Model Selection:** Read from `GEMINI_MODEL` in `backend/.env` and validated against supported Gemini models in `backend/app/core/config.py`.

---

## 2. Development Assistance & Human Review

- **Development Assistant:** Google **Antigravity** was used as an AI coding and documentation assistant during implementation, security hardening, test authoring, and documentation.
- **Team Responsibility:** **Aadidev VS** and **Varshini RV** review, audit, and test all code, security controls, and documentation before acceptance or publication.

---

## 3. Input Data & Synthetic Test Data

- **Primary Runtime Input:** User-submitted requests pasted into `/workspace`. Requests are processed in memory for the active session, never saved to a server database, and excluded from logs (`backend/app/core/logging.py`).
- **Synthetic Sample Data:** Three illustrative sample presets (`backend/app/services/sample_data.py`) and 32 labelled synthetic evaluation scenarios (`test-data/sample_requests.json`) were created solely for testing and demonstration.
- **No External Datasets:** No external user-research or proprietary client datasets were used.

---

## 4. External Services & Core Libraries

- **AI Provider:** Google Gemini API (`google-genai` SDK) — active only on `/api/analyze` when `GEMINI_API_KEY` and `GEMINI_MODEL` are configured.
- **Distributed Quota & Rate Limiting:** Upstash Redis (`upstash-redis`, `upstash-ratelimit`) in production; explicit in-memory development store in local dev/tests.
- **Bot Protection:** Cloudflare Turnstile (`challenges.cloudflare.com/turnstile/v0/siteverify`).
- **Hosting Topology:** Vercel (`https://brief-ready-indol.vercel.app`, configured in `frontend/vercel.json`), active Render Free Web Service in Oregon (`briefready-api-oregon` at `https://briefready-j8gb.onrender.com`, configured via Render Dashboard), and retained original legacy Singapore Render service (`briefready-api` at `https://briefready-api-n3c9.onrender.com`, described by `render.yaml`).
