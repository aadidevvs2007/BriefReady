# BriefReady Testing & Verification Guide

All test suites are designed to run completely **offline** using mocked Gemini clients, deterministic intelligence assertions, isolated React Testing Library specs, and offline/mocked Playwright E2E flows—no live Gemini calls or production deployments are required during verification.

---

## Verification Matrix

| Suite | Command | Count | Coverage Summary |
| :--- | :--- | :---: | :--- |
| **Backend Pytest** | `python -m pytest backend/tests` | **63 tests** | API contracts, security guardrails, JWT auth & cloud project isolation/concurrency/migration, traceability/scope-change persistence, SQL privilege/RLS assertions, SDK config/retries, deterministic intelligence, Decision Ledger & Readiness parity |
| **Python Packaging** | `python -m pip check` | — | Dependency compatibility check |
| **Frontend Typecheck** | `npm --prefix frontend run typecheck` | — | `tsc --noEmit` strict TypeScript validation |
| **Frontend Unit, UI & DB Tests** | `npm --prefix frontend test` | **42 tests** | Core workspace workflow, Project Library search/archive/backup/document-import, requirement traceability & cycle-safe scope change impact simulation, client re-approval vs internal acknowledgement separation, auth/route gates, cloud sync recovery & local migration, real PostgreSQL (`PGlite`) privilege/trigger/RLS execution tests, Decision Ledger, Readiness parity, brief merge, checklist deletion identity, cold-start wake-up & POST gating |
| **Frontend Production Build** | `npm --prefix frontend run build` | — | Next.js production bundle across all App Router routes |
| **Playwright E2E** | `npm --prefix frontend run test:e2e` | **7 tests** | End-to-end UI workflows, startup wake-up, auth screens, Project Library backup import & 5-stage sidebar navigation, Decision Ledger/Readiness persistence, requirement traceability & scope change cancel/apply/reload, and brief rebuild/export flows |
| **Secret & Hygiene Scan** | Python CI scanner + `git diff --check` | — | Verifies zero leaked keys/tokens across working tree & full Git history, clean formatting/whitespace |

---

## Test File Breakdown

### Backend (`backend/tests/`) — 63 Tests
- `test_security.py` (`21` tests): Gemini SDK `ThinkingLevel.LOW` and timeout configuration, zero automatic retries, structured output handling, key/secret log redaction, Turnstile/IP/rate-limit enforcement, admin header protections, quota bounds.
- `test_intelligence.py` (`13` tests): Evidence substring verification, vague term detection, contradictions, dependencies, missing decisions, prioritization, clarification questions, deterministic brief building.
- `test_api.py` (`11` tests): `/health`, `/ready`, `/api/samples`, `/api/analyze`, `/api/analyze/demo`, `/api/brief/rebuild`, error payloads & privacy disclosure.
- `test_decision_ledger_readiness.py` (`8` tests): Non-empty client confirmation enforcement for `Confirmed` decisions, weighted Readiness scoring & blocker caps (`64`, `69`, `84`), `ROUND_HALF_UP` `.5` boundary parity (`39.5`, `69.5`, `84.5`, etc.), `Insufficiently Assessed` protection, and `Rejected` decision exclusion from confirmed brief deliverables.
- `test_auth_and_cloud_projects.py` (`8` tests): Offline ES256 JWKS signature verification & rejection (`alg=none`, tampered signature, expired, wrong issuer/audience, missing header), unauthenticated HTTP `401` denial across all protected endpoints, SQL privilege/RLS migration verification, `503` fail-closed when Supabase is unconfigured, `GET /api/auth/me`, project CRUD & cross-user isolation (`403`/`404`), reversible `archived` state metadata, `409` optimistic concurrency conflict + recovery, deterministic Example Project (`0` Gemini calls), idempotent local-to-cloud migration, `traceabilityLinks`/`scopeChangeHistory`/`estimated_hours` cloud round-trip persistence, and CORS `Authorization`/`PUT`/`DELETE` preflight checks.
- `test_evaluation.py` (`2` tests): Fixture-level end-to-end intelligence accuracy checks.

### Frontend & PostgreSQL Security (`frontend/tests/`) — 42 Vitest + 7 Playwright Tests
- `traceability_impact.test.tsx` (`4` tests): Requirement-to-deliverable traceability graph construction (`explicit`, `user_approved`, `unapproved_suggestion`), unlinked items & dangling reference reporting, wording-similarity non-inference, cycle-safe BFS downstream impact traversal with consistent multi-hop ripple paths, `0` vs missing (`null`) workload distinction and strict `0–10000` validation, Confirmed decision `needsReapproval` preservation with explicit separation of internal review acknowledgement vs. client re-confirmation (archiving prior client response), cancel-without-mutation vs. confirmed apply + Change History backup/reload round-trip, and malformed traceability/history/effort rejection.
- `phase2_library_import_export.test.tsx` (`6` tests): Portable `.briefready.json` backup generation & schema validation (zero credential leakage, non-overwriting imported IDs, duplicate-ID rejection & dangling-reference warnings), `.txt`/`.md`/`.docx` extraction + zip/size guards + unsupported/empty/scanned PDF rejection + Unicode/HTML-as-text safety, Project Library search & reversible Archive/Restore, `CapabilityStatusPanel` when Gemini is unconfigured, reopenable `OnboardingGuideModal`, and deterministic Complete Report / `.docx` Blob exports.
- `database_security.test.ts` (`4` tests): Executes `supabase/migrations/001_init_profiles_and_projects.sql` directly inside an embedded PostgreSQL (`PGlite`) engine with simulated Supabase defaults (`anon`, `authenticated`, `service_role`, `public` schema `USAGE`, default table privileges), verifying `authenticated` schema `USAGE`, zero `anon`/`service_role` table privileges, least-privilege `authenticated` grants (no `DELETE` on `profiles`), `FORCE ROW LEVEL SECURITY`, owner CRUD, cross-user read/write/spoof denial, unauthenticated denial, `on_auth_user_created` signup trigger execution, and migration idempotency.
- `auth_and_cloud_persistence.test.tsx` (`6` tests): Protected route redirect & restoration, login validation & show/hide password toggle, conditional Demo Account box (hidden unless both public demo vars set), signup email-confirmation & instant session paths, cross-account workspace clearing, cloud project open/save/retry recovery, `409` conflict banner actions, deterministic Example Project creation (`0` AI calls), and non-destructive local-to-cloud migration.
- `startup_ux.test.tsx` (`4` tests): Branded StartupGate stage progression & 5-stage navigation provenance labels.
- `briefready.test.tsx` (`5` tests): Core request workspace validation, sample/clarification/brief flows, and export behavior.
- `ledger_readiness.test.tsx` (`8` tests): Python/TS readiness rounding parity, Decision Ledger 6-state lifecycle & audit history, manual brief edit preservation, conflict resolution, and stable content-backed checklist deletion keys (plus legacy migration isolation).
- `wakeup.test.tsx` (`5` tests): `/health` -> `/ready` cold-start polling lifecycle, `"connecting"` / `"degraded"` / `"error"` / `"ready"` UI states, strict POST disabling across all non-ready states, input preservation, manual retry, and non-auto-submission upon readiness recovery.
- `e2e/workflow.spec.ts` (`7` Playwright tests): Full multi-route user workflows across `/projects`, `/workspace`, `/dashboard`, `/clarifications`, `/decisions`, `/readiness`, `/brief`, `/login`, `/signup` (including `.briefready.json` backup import, sidebar/footer navigation, onboarding guide, requirement traceability + scope change cancel/apply/reload, and desktop/tablet/mobile `390x844` overflow checks). Note: Live external Supabase Auth & PostgreSQL queries require user-supplied credentials (`docs/supabase-setup.md`) and are verified via mocked/in-memory stores during offline CI runs.
