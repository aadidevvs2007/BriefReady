# BriefReady Testing & Verification Guide

All test suites are designed to run completely **offline** using mocked Gemini clients, deterministic intelligence assertions, isolated React Testing Library specs, and offline/mocked Playwright E2E flows—no live Gemini calls or production deployments are required during verification.

---

## Verification Matrix

| Suite | Command | Count | Coverage Summary |
| :--- | :--- | :---: | :--- |
| **Backend Pytest** | `python -m pytest backend/tests` | **55 tests** | API contracts, security guardrails, SDK config/retries, deterministic intelligence, Decision Ledger & Readiness parity |
| **Python Packaging** | `python -m pip check` | — | Dependency compatibility check |
| **Frontend Typecheck** | `npm --prefix frontend run typecheck` | — | `tsc --noEmit` strict TypeScript validation |
| **Frontend Unit & UI Tests** | `npm --prefix frontend test` | **18 tests** | Core workspace workflow, Decision Ledger, Readiness parity, brief merge, checklist deletion identity, cold-start wake-up & POST gating |
| **Frontend Production Build** | `npm --prefix frontend run build` | — | Next.js production bundle across all App Router routes |
| **Playwright E2E** | `npm --prefix frontend run test:e2e` | **3 tests** | End-to-end UI workflows, Decision Ledger/Readiness state persistence, and brief rebuild/export flows |
| **Secret & Hygiene Scan** | Python CI scanner + `git diff --check` | — | Verifies zero leaked keys/tokens across working tree & full Git history, clean formatting/whitespace |

---

## Test File Breakdown

### Backend (`backend/tests/`) — 55 Tests
- `test_security.py` (`21` tests): Gemini SDK `ThinkingLevel.LOW` and timeout configuration, zero automatic retries, structured output handling, key/secret log redaction, Turnstile/IP/rate-limit enforcement, admin header protections, quota bounds.
- `test_intelligence.py` (`13` tests): Evidence substring verification, vague term detection, contradictions, dependencies, missing decisions, prioritization, clarification questions, deterministic brief building.
- `test_api.py` (`11` tests): `/health`, `/ready`, `/api/samples`, `/api/analyze`, `/api/analyze/demo`, `/api/brief/rebuild`, error payloads & privacy disclosure.
- `test_decision_ledger_readiness.py` (`8` tests): Non-empty client confirmation enforcement for `Confirmed` decisions, weighted Readiness scoring & blocker caps (`64`, `69`, `84`), `ROUND_HALF_UP` `.5` boundary parity (`39.5`, `69.5`, `84.5`, etc.), `Insufficiently Assessed` protection, and `Rejected` decision exclusion from confirmed brief deliverables.
- `test_evaluation.py` (`2` tests): Fixture-level end-to-end intelligence accuracy checks.

### Frontend (`frontend/tests/`) — 18 Vitest + 3 Playwright Tests
- `briefready.test.tsx` (`5` tests): Core request workspace validation, sample/clarification/brief flows, and export behavior.
- `ledger_readiness.test.tsx` (`8` tests): Python/TS readiness rounding parity, Decision Ledger 6-state lifecycle & audit history, manual brief edit preservation, conflict resolution, and stable content-backed checklist deletion keys (plus legacy migration isolation).
- `wakeup.test.tsx` (`5` tests): `/health` -> `/ready` cold-start polling lifecycle, `"connecting"` / `"degraded"` / `"error"` / `"ready"` UI states, strict POST disabling across all non-ready states, input preservation, manual retry, and non-auto-submission upon readiness recovery.
- `e2e/workflow.spec.ts` (`3` Playwright tests): Full multi-route user workflows across `/workspace`, `/dashboard`, `/clarifications`, `/decisions`, `/readiness`, and `/brief` with `localStorage` persistence verification. Playwright auto-starts the Next.js frontend server (`localhost:3000`); specs 1–2 require the local FastAPI backend running on `http://localhost:8000` (`uvicorn app.main:app --app-dir backend --port 8000`, using zero Gemini calls), while spec 3 stubs backend cold-start wake-up responses.
