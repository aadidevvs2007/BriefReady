# Team Ownership & Planned Contributions

This document records the planned division of responsibilities and contribution workflow for **BriefReady**. It reflects agreed team ownership and does not claim completed commit history prior to repository publication.

---

## Team Members

### Aadidev VS — Technical Lead & Backend/AI Engineer
- Python 3.12 and FastAPI backend architecture (`backend/app/main.py`, `backend/app/api/routes.py`, `backend/app/core/`).
- Google Gemini API (`google-genai`) structured extraction (`backend/app/intelligence/extraction.py`).
- Independent verbatim evidence verification engine (`backend/app/intelligence/evidence.py`).
- Requirement classification orchestration (`backend/app/services/analyzer.py`).
- Rule-based NLP ambiguity detection (`backend/app/intelligence/ambiguity.py`) and domain missing-information checklists (`backend/app/intelligence/missing_info.py`).
- Contradiction detection (`backend/app/intelligence/contradictions.py`), dependency mapping (`backend/app/intelligence/dependencies.py`), and transparent prioritisation (`backend/app/intelligence/prioritisation.py`).
- Clarification question generation (`backend/app/intelligence/questions.py`) and deterministic brief builder (`backend/app/intelligence/brief_builder.py`).
- Backend Pytest test suite and API contract validation.

### Varshini RV — Frontend Developer & UI/UX Engineer
- Next.js App Router, React, TypeScript, and Tailwind CSS architecture (`frontend/src/`).
- Landing page (`frontend/src/components/landing/LandingView.tsx`) and navigation (`frontend/src/components/Navbar.tsx`).
- Project Request Workspace (`frontend/src/components/intake/RequestWorkspace.tsx`) and illustrative sample selector.
- Intelligence Dashboard split-view (`frontend/src/components/analysis/IntelligenceDashboard.tsx`) and interactive multi-occurrence evidence highlighter (`frontend/src/components/evidence/EvidenceHighlighter.tsx`).
- Decision and dependency views (`frontend/src/components/decisions/DecisionsView.tsx`).
- Client Clarification Workspace (`frontend/src/components/clarification/ClarificationWorkspace.tsx`) separating developer notes from confirmed client responses.
- Editable Project Brief, deliverables checklist, clipboard/export, and print controls (`frontend/src/components/brief/EditableBriefView.tsx`).
- Responsive layout accessibility and frontend Vitest / Playwright testing.

### Shared Responsibilities
- System architecture and Pydantic <-> TypeScript schema alignment (`backend/app/schemas/analysis.py` and `frontend/src/types/analysis.ts`).
- End-to-end integration testing and debugging.
- Repository hygiene, security auditing, documentation, deployment configuration, and hackathon demonstration preparation.

---

## Contribution Guidelines

1. Never commit `.env`, `.env.local`, API keys, `node_modules/`, or local Python environments.
2. Keep `backend/app/schemas/analysis.py` and `frontend/src/types/analysis.ts` synchronized on any schema change.
3. Run backend tests (`pytest -v` in `D:\project_env`) and frontend checks (`npm test`, `npm run typecheck`, `npm run build` once Node.js is available) before opening a pull request.
4. Use [.github/pull_request_template.md](../.github/pull_request_template.md) for all pull requests.
