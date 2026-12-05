## Summary

Describe the change and which part of BriefReady it affects (`frontend/`, `backend/`, `docs/`, or `test-data/`).

## Checklist

- [ ] No `.env`, `.env.local`, API keys, or personal credentials are included.
- [ ] `backend/app/schemas/analysis.py` and `frontend/src/types/analysis.ts` remain aligned (if schemas changed).
- [ ] Unconfirmed AI interpretations or suggestions are not presented as confirmed requirements.
- [ ] Backend tests pass (`pytest -v`).
- [ ] Frontend checks pass (`npm run typecheck`, `npm test`, `npm run build` where Node.js is available).
- [ ] Relevant documentation (`README.md`, `docs/`) updated if behavior or endpoints changed.
