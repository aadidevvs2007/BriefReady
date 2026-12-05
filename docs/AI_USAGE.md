# AI Usage, Data Provenance & External Services Disclosure

This document describes how artificial intelligence, external APIs, and development assistants are used in **BriefReady**.

---

## 1. Google Gemini API Role in BriefReady

BriefReady uses the **Google Gemini API** exclusively on the backend (`backend/app/intelligence/extraction.py`) via the official `google-genai` Python SDK.

- **Scoped Role:** Gemini interprets the informal project request and returns a structured JSON payload (`LLMExtractionOutput`) containing candidate requirements, exact verbatim quotations, vague-term signals, semantic contradiction candidates, and optional draft suggestions.
- **Validation Boundary:** The model does **not** author the final confirmed brief. All model-proposed quotations are verified character-for-character in Python (`backend/app/intelligence/evidence.py`), and the final brief and deliverables checklist are assembled deterministically (`backend/app/intelligence/brief_builder.py`).
- **Model Selection:** The model identifier is never hardcoded. It is read at runtime from `GEMINI_MODEL` in `backend/.env` and validated in `backend/app/core/config.py` (`validate_gemini_configuration`).

---

## 2. Development Assistance & Human Review

- **Development Assistant:** Google **Antigravity** was used as an AI coding and documentation assistant during architecture scaffolding, implementation, test authoring, and repository audit preparation.
- **Team Responsibility:** All source code, schemas, intelligence heuristics, security controls, and documentation remain the responsibility of the project team (**Aadidev VS** and **Varshini RV**), who review, verify, and test every change before acceptance or publication.

---

## 3. Input Data & Sample Test Data

- **Primary Runtime Input:** User-submitted project requests pasted into the Request Workspace (`POST /api/analyze`). Submitted text is processed in memory during the active session, is not persisted in any database, and is excluded from application logs (`backend/app/core/logging.py`).
- **Synthetic Sample Data:** Three illustrative sample presets in `backend/app/services/sample_data.py` (`frontend/src/lib/samples.ts`) and five synthetic test scenarios in `test-data/sample_requests.json` were authored specifically for testing and demonstration.
- **No External Datasets:** No external user-research datasets, proprietary client datasets, or third-party benchmark corpora were used to build or evaluate this MVP.

---

## 4. External Services & Core Libraries

- **External AI Service:** Google Gemini API (`google-genai` SDK) — active only when `GEMINI_API_KEY` and `GEMINI_MODEL` are configured and `/api/analyze` is invoked.
- **Backend Libraries:** FastAPI, Uvicorn, Pydantic v2, `pydantic-settings`, `python-dotenv`, HTTPX, Pytest.
- **Frontend Libraries:** Next.js, React, TypeScript, Tailwind CSS, `lucide-react`, `clsx`, `tailwind-merge`, `class-variance-authority`, Vitest, React Testing Library, Playwright.
- **Deployment Targets (Configured Only, Not Deployed):** Render (`render.yaml`) and Vercel (`frontend/vercel.json`).
