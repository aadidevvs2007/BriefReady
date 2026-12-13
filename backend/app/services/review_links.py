"""Cryptographic token helpers and strict snapshot allowlist builders for client reviews."""

from __future__ import annotations

import hashlib
import json
import secrets

from app.schemas.projects import CloudProjectRecord
from app.schemas.reviews import (
    ClientReviewSnapshotPayload,
    CreateReviewLinkRequest,
    ReviewDecisionSnapshot,
    ReviewDeliverableSnapshot,
    ReviewRequirementSnapshot,
)


def generate_review_token() -> tuple[str, str]:
    """Generate a 256-bit URL-safe capability token and its SHA-256 hex digest."""
    raw_token = secrets.token_urlsafe(32)
    return raw_token, hash_review_token(raw_token)


def hash_review_token(raw_token: str) -> str:
    """Return the 64-character lowercase SHA-256 hex digest of a raw capability token."""
    cleaned = raw_token.strip()
    return hashlib.sha256(cleaned.encode("utf-8")).hexdigest()


def compute_snapshot_hash(snapshot: ClientReviewSnapshotPayload) -> str:
    """Compute deterministic canonical SHA-256 hash over allowlisted snapshot contents."""
    canonical = json.dumps(
        snapshot.model_dump(mode="json"),
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def build_allowlisted_review_snapshot(
    project: CloudProjectRecord, req: CreateReviewLinkRequest
) -> tuple[ClientReviewSnapshotPayload, str]:
    """Build a strictly allowlisted client snapshot and deterministic hash from an owned project.

    Never copies raw PersistedProjectState, internal notes, risks, internal re-approval flags,
    traceability edges, conflicts, or owner credentials.
    """
    state = project.state
    analysis = state.analysis
    brief = state.editableBrief or analysis.generated_brief

    req_filter = (
        set(req.included_requirement_ids)
        if req.included_requirement_ids is not None
        else None
    )
    del_filter = (
        set(req.included_deliverable_ids)
        if req.included_deliverable_ids is not None
        else None
    )
    dec_filter = (
        set(req.included_decision_ids)
        if req.included_decision_ids is not None
        else None
    )

    shared_requirements: list[ReviewRequirementSnapshot] = []
    for item in analysis.requirements:
        if req_filter is not None and item.id not in req_filter:
            continue
        shared_requirements.append(
            ReviewRequirementSnapshot(
                id=item.id,
                title=item.title,
                description=item.description,
                category=item.category,
                status=item.status,
                evidence_quote=item.evidence_quote if item.evidence_verified else None,
            )
        )

    source_deliverables = state.checklist or analysis.deliverables_checklist
    shared_deliverables: list[ReviewDeliverableSnapshot] = []
    for item in source_deliverables:
        if del_filter is not None and item.id not in del_filter:
            continue
        shared_deliverables.append(
            ReviewDeliverableSnapshot(
                id=item.id,
                title=item.title,
                status_label=item.status_label,
                confirmed=item.confirmed,
                estimated_hours=(
                    item.estimated_hours if req.include_effort_estimates else None
                ),
            )
        )

    shared_decisions: list[ReviewDecisionSnapshot] = []
    for raw in state.decisionLedger:
        dec_id = str(raw.get("id") or "").strip()
        if not dec_id:
            continue
        if dec_filter is not None and dec_id not in dec_filter:
            continue
        # Only expose allowlisted client-facing summary fields; NEVER notes, history, aiSuggestedOptions, or needsReapproval
        raw_status = str(raw.get("status") or "Unresolved")
        if raw_status not in (
            "Unresolved",
            "Question Prepared",
            "Awaiting Client",
            "Confirmed",
            "Rejected",
            "Deferred",
        ):
            raw_status = "Unresolved"
        shared_decisions.append(
            ReviewDecisionSnapshot(
                id=dec_id,
                title=str(raw.get("title") or "Decision"),
                category=str(raw.get("category") or "Scope"),
                status=raw_status,  # type: ignore[arg-type]
                clarification_question=str(raw.get("clarificationQuestion") or ""),
                decision_summary=str(raw.get("decisionSummary") or ""),
                client_response=str(raw.get("clientResponse") or ""),
            )
        )

    snapshot = ClientReviewSnapshotPayload(
        project_title=project.project_name,
        project_type=analysis.project_type or "General Project",
        review_instructions=req.review_instructions.strip(),
        project_overview=brief.project_overview,
        project_objectives=list(brief.project_objectives),
        requirements=shared_requirements,
        deliverables=shared_deliverables,
        decisions_for_review=shared_decisions,
        constraints_and_deadlines=list(brief.constraints_and_deadlines),
        responsibilities=list(brief.responsibilities),
    )
    return snapshot, compute_snapshot_hash(snapshot)
