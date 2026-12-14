# Contributing to BriefReady

BriefReady prioritizes deterministic correctness, strict AI boundary discipline, security hygiene, and zero regression across Python/TypeScript logic parity.

---

## Engineering Guidelines

1. **Maintain Python / TypeScript Parity**
   - Deterministic readiness weights, decision credits, blocker caps, classification thresholds, and `ROUND_HALF_UP` `.5` rounding rules in `backend/app/intelligence/readiness.py` and `frontend/src/lib/readiness.ts` must remain identical. Add paired parity regression tests when adjusting scoring rules.

2. **Preserve Strict AI & Security Boundaries**
   - Restrict Gemini calls strictly to explicit user-triggered, privacy-acknowledged boundaries inside `backend/app/intelligence/` (`extraction.py`, `feedback_decomposer.py`, and compact delta planning in `feedback_updater.py`) backed by deterministic Python verification.
   - Keep `POST /api/brief/rebuild`, Decision Ledger confirmations, canonical revision/baseline hashing, and Readiness scoring 100% deterministic.
   - Keep POST submissions strictly gated on `connectionState === "ready"` in `RequestWorkspace` / frontend actions so cold-start `"connecting"` / `"degraded"` / `"error"` states preserve user drafts cleanly.

3. **Respect Secret & CI Hygiene**
   - Never commit real credentials or `.env` files (`.env.example` only).
   - Keep working-tree and commit-history secret scans passing before opening a pull request.
   - Use `.github/pull_request_template.md` and the offline verification suite documented in `docs/testing.md`.

4. **Workflow Before Submitting Changes**
   - Run backend unit/API/parity tests (`python -m pytest backend/tests`) and `python -m pip check`.
   - Run frontend typecheck (`npm --prefix frontend run typecheck`), Vitest (`npm --prefix frontend test`), Next.js build (`npm --prefix frontend run build`), and Playwright E2E (`npm --prefix frontend run test:e2e`).
   - Verify `git diff --check` is clean and production configs (`render.yaml`, active Oregon environment defaults, security controls) remain uncompromised unless explicitly scoped.
