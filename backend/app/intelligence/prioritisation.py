"""Transparent decision and requirement prioritisation engine."""

from typing import Dict, List, Sequence
from app.schemas.analysis import (
    DependencyEdge,
    MissingDecision,
    PriorityLevel,
    Requirement,
)


PRIORITY_RANK: Dict[PriorityLevel, int] = {"HIGH": 0, "MEDIUM": 1, "LOW": 2}


def _infer_requirement_priority(req: Requirement) -> PriorityLevel:
    """Assign transparent priority for unclear requirements without arbitrary risk scores."""
    if req.priority is not None:
        return req.priority

    if req.status == "CONFIRMED":
        if req.category in {"objective", "deliverable", "deadline", "scope"}:
            return "HIGH"
        return "MEDIUM"

    # Unclear items affecting core scope, deadlines, or architecture are HIGH.
    if req.category in {"deadline", "technical", "scope", "deliverable", "quantitative"}:
        return "HIGH"
    if req.category in {"functional", "responsibility", "dependency"}:
        return "MEDIUM"
    return "LOW"


def prioritise_requirements(requirements: Sequence[Requirement]) -> List[Requirement]:
    """Ensure every requirement has an explainable priority level."""
    updated: List[Requirement] = []
    for req in requirements:
        inferred = _infer_requirement_priority(req)
        updated.append(req.model_copy(update={"priority": inferred}))
    return updated


def prioritise_missing_decisions(
    missing_decisions: Sequence[MissingDecision],
    dependencies: Sequence[DependencyEdge],
) -> List[MissingDecision]:
    """Elevate decisions that block downstream items and sort HIGH -> MEDIUM -> LOW."""
    dependency_targets = {edge.target_id for edge in dependencies}
    dependency_sources = {edge.source_id for edge in dependencies}

    enriched: List[MissingDecision] = []
    for dec in missing_decisions:
        priority = dec.priority
        reason = dec.priority_reason
        if (dec.id in dependency_targets or dec.id in dependency_sources) and priority == "MEDIUM":
            priority = "HIGH"
            reason = f"{reason} Elevated to High because other scope decisions depend on resolving this item."

        enriched.append(
            dec.model_copy(
                update={
                    "priority": priority,
                    "priority_reason": reason,
                }
            )
        )

    enriched.sort(key=lambda item: (PRIORITY_RANK[item.priority], item.id))
    return enriched
