# BriefReady API Contract

Base URL (local): `http://127.0.0.1:8000`

All Pydantic models reside in `backend/app/schemas/analysis.py` and mirror `frontend/src/types/analysis.ts`.

---

## Endpoints

### `GET /health`

Returns server readiness and non-secret Gemini configuration state.

**Response `200 OK`:**
```json
{
  "status": "ok",
  "service": "BriefReady API",
  "version": "0.1.0",
  "gemini_configured": true,
  "gemini_model": "gemini-2.5-flash",
  "config_message": null
}
```

### `GET /api/samples`

Returns the three clearly labelled illustrative sample project presets (`SampleRequestPreset[]`).

### `POST /api/analyze`

Runs live requirement extraction via Google Gemini (`google-genai`) followed by deterministic verification, NLP gap analysis, contradiction checks, prioritisation, and brief generation.

**Request Body (`AnalysisRequest`):**
- `original_request` (`string`, required): Non-empty after trimming, maximum `12000` characters. Preserved verbatim.
- `optional_project_type` (`string | null`, optional): User hint such as `"website"`, `"ecommerce"`, `"mobile_app"`, `"software_platform"`, or `"general"`.

**Response `200 OK` (`AnalysisResponse`):**
- `analysis_id`: Session-scoped identifier (`anl_...`).
- `mode`: `"live_gemini"` or `"sample_demo"`.
- `model_used`: Configured Gemini model name (or `null` in demo mode).
- `original_request`: Verbatim submitted string.
- `project_type`, `project_summary`
- `counts`: `{ confirmed_requirements, unclear_requirements, missing_decisions, potential_contradictions }`
- `requirements[]`: `id`, `title`, `description`, `category`, `status` (`CONFIRMED | UNCLEAR | MISSING`), `proposed_status`, `evidence_quote`, `evidence_matches[]` (`{ start, end, matched_text }`), `evidence_verified`, `verification_note`, `explanation`, `priority`, `manually_reviewed`
- `missing_decisions[]`: `id`, `title`, `category`, `reason`, `priority` (`HIGH | MEDIUM | LOW`), `priority_reason`, `suggested_question`, `related_requirement_ids[]`
- `vague_terms[]`
- `contradictions[]`: Always marked `needs_human_review: true`, `status_label: "Potential contradiction — needs review"`
- `dependencies[]`
- `clarification_questions[]`
- `deliverables_checklist[]`
- `generated_brief`
- `analysis_warnings[]`
- `disclosure`

**Error Responses:**
- `422 Unprocessable Entity`: Empty/whitespace-only or oversized (>12,000 chars) request.
- `503 Service Unavailable`: `GEMINI_API_KEY` or `GEMINI_MODEL` missing/unsupported (`code: "GEMINI_NOT_CONFIGURED"`, `preserve_input: true`).
- `502 Bad Gateway`: Upstream Gemini API failure (`GEMINI_PROVIDER_ERROR`) or malformed response (`INVALID_MODEL_RESPONSE`), both with `preserve_input: true`.

### `POST /api/analyze/demo`

Explicitly labelled Sample Demonstration Mode. Accepts only requests matching one of the three built-in illustrative sample presets; rejects custom inputs with `400 Bad Request` (`SAMPLE_DEMO_ONLY`) so sample fixtures never impersonate live AI results.

### `POST /api/brief/rebuild`

Deterministically rebuilds `counts`, `generated_brief`, and `deliverables_checklist` after manual classification overrides or explicitly confirmed client clarification responses.
