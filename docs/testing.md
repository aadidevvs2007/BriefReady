# BriefReady Testing Documentation

## Testing Strategy

BriefReady separates automated verification into deterministic backend unit/API tests (Pytest), frontend component/workflow tests (Vitest + React Testing Library), and end-to-end browser smoke tests (Playwright).

---

## 1. Backend Test Suite (`backend/tests/`)

- **`test_intelligence.py`:**
  - Empty, whitespace-only, and >12,000-character input validation.
  - Exact verbatim evidence matching and Python character offset accuracy.
  - Multiple occurrences of the same evidence quote preserved across all spans.
  - Invalid/paraphrased quotation rejection downgrading `CONFIRMED` -> `UNCLEAR`.
  - Missing requirements prevented from holding fabricated quotations.
  - Contextual vague-term detection (flagging unquantified terms while respecting nearby metrics).
  - Distinction between `UNCLEAR` deadlines (`"ASAP"`) and `MISSING` deadlines (no time reference).
  - Deterministic quantity and date contradiction detection plus requirement-ID reference validation.
  - Deterministic brief restrictions (no implied features invented for `"view products"`, draft AI acceptance criteria isolated).

- **`test_api.py`:**
  - `GET /health` and `GET /api/samples`.
  - Scenarios A–E:
    - **Scenario A:** Vague e-commerce request.
    - **Scenario B:** Detailed portfolio request (zero false contradictions).
    - **Scenario C:** Conflicting page counts and offline vs. real-time cloud sync.
    - **Scenario D:** Implied feature restraint (`"view products"` does not invent cart/payment/auth).
    - **Scenario E:** Gemini unavailable / invalid JSON handling with `preserve_input: true`.
  - `/api/analyze/demo` rejects custom text.
  - `/api/brief/rebuild` incorporates explicitly confirmed client answers.
  - Privacy check confirming confidential request text is absent from logs.

---

## 2. Frontend Test Suite (`frontend/tests/`)

- **`briefready.test.tsx`:** Landing navigation, API loading & error handling with preserved input, real dashboard counts, split-view evidence highlighting across repeated occurrences, dashboard tabs, manual classification review, developer note vs. client confirmation workflow, brief editing, checklist interaction, clipboard copy, and Markdown/text export formatting.
- **`tests/e2e/workflow.spec.ts`:** Playwright smoke test from Landing -> Workspace -> Sample Demo -> Intelligence Dashboard.

---

## 3. Synthetic Test Dataset (`test-data/sample_requests.json`)

Contains five explicitly labelled synthetic sample requests representing Scenarios A–D plus a mobile application scoping scenario.

---

## 4. Actual Current Verification Status

- **Backend Pytest Suite:** Verified passing (**22 passed**) in `D:\project_env` using `StubExtractor` and monkeypatched error handlers (no live `GEMINI_API_KEY` required).
- **FastAPI Server Smoke Test:** Verified `uvicorn app.main:app` returning HTTP `200` on `GET /health`, `GET /api/samples`, and `POST /api/analyze/demo`.
- **Live Gemini API:** Not yet tested (requires configuring `GEMINI_API_KEY` and `GEMINI_MODEL` in `backend/.env`).
- **Frontend Tests & Production Build:** Written in `frontend/tests/`, but **not yet executed** locally because Node.js and npm are not installed on the current Windows machine (and `package-lock.json` has not yet been generated).
