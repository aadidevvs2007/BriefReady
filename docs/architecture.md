# BriefReady Architecture

## High-Level System Overview

BriefReady uses a modular two-tier architecture:

```text
Next.js Frontend (TypeScript, React, Tailwind)
        │
        │ HTTP + JSON (NEXT_PUBLIC_API_BASE_URL)
        ▼
FastAPI Backend (Python 3.12, Pydantic)
  ├── api/routes.py          -> /health, /api/samples, /api/analyze, /api/analyze/demo, /api/brief/rebuild
  ├── services/analyzer.py   -> Pipeline orchestration
  └── intelligence/
        ├── extraction.py    -> Google Gemini API (google-genai) structured extraction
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

1. **LLM Extracts, Backend Validates:** Gemini never writes the final brief directly. It produces structured JSON validated by Pydantic (`LLMExtractionOutput`), after which Python rules verify every quotation and build the brief deterministically.
2. **Zero Trust for Offsets:** All `EvidenceMatch(start, end, matched_text)` spans are computed directly against `original_request` in Python (`str.find`), supporting repeated occurrences and rejecting paraphrased quotes.
3. **Downgrade on Verification Failure:** If an extracted `CONFIRMED` requirement lacks a verbatim substring match, `evidence.py` downgrades its status to `UNCLEAR`, sets `evidence_verified=False`, and emits a human-review warning.
4. **No Implied Feature Fabrication:** Prompts and deterministic checklists enforce that stating a basic action (e.g., `"view products"`) does not invent unrequested scope (e.g., cart, auth, payment processing).
5. **Privacy & Secret Hygiene:** `GEMINI_API_KEY` stays strictly server-side; request bodies are held in active session state and never logged by `core/logging.py`.
