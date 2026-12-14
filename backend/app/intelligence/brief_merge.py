"""Deterministic Python equivalents of frontend briefMerge.ts.

Guarantees identical preservation of manual brief edits, custom DEL-CUSTOM-*
checklist items, completion states, estimated_hours, removedChecklistIds,
and structured BriefMergeConflict surfacing across rebuilds and Phase 3 updates.
"""

from __future__ import annotations

import copy
from datetime import datetime, timezone
import re
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from app.schemas.analysis import DeliverableChecklistItem, GeneratedBrief

DESCRIPTIVE_BRIEF_FIELDS: Tuple[str, ...] = (
    "project_overview",
    "project_objectives",
    "confirmed_deliverables",
    "functional_features",
    "constraints_and_deadlines",
    "responsibilities",
    "draft_acceptance_criteria_suggestions",
    "optional_ai_suggestions",
)

BRIEF_FIELD_LABELS: Dict[str, str] = {
    "project_overview": "1. Project Overview",
    "project_objectives": "2. Project Objectives",
    "confirmed_requirements": "3. Confirmed Requirements",
    "confirmed_deliverables": "4. Confirmed Deliverables",
    "functional_features": "5. Functional Features",
    "constraints_and_deadlines": "6. Constraints and Deadlines",
    "responsibilities": "7. Responsibilities",
    "outstanding_decisions": "8. Outstanding Decisions (To Be Confirmed)",
    "draft_acceptance_criteria_suggestions": "9. Draft Acceptance Criteria Suggestions",
    "optional_ai_suggestions": "10. Optional AI Suggestions",
}

_TRAILING_TBC_RE = re.compile(r"\s*\(To be confirmed\)\s*$", re.IGNORECASE)
_VALID_REMOVED_PREFIXES = ("req:", "stem:", "custom:", "title:")


def _normalize_stem(title: str) -> str:
    cleaned = _TRAILING_TBC_RE.sub("", title)
    return cleaned.split(":", 1)[0].strip().lower()


def _to_lines(value: Any) -> List[str]:
    if isinstance(value, str):
        return [value] if value.strip() else []
    if isinstance(value, list):
        return [str(v) for v in value]
    return []


def _upsert_conflict(
    conflicts: List[Dict[str, Any]], conflict_obj: Dict[str, Any]
) -> None:
    conflict_id = conflict_obj["id"]
    for idx, existing in enumerate(conflicts):
        if existing.get("id") == conflict_id:
            conflicts[idx] = conflict_obj
            return
    conflicts.append(conflict_obj)


def get_checklist_deletion_key(item: DeliverableChecklistItem) -> str:
    """Compute stable identity key for checklist deletions (never bare DEL-xxx)."""
    if item.source_requirement_id and item.source_requirement_id.strip():
        return f"req:{item.source_requirement_id.strip()}"
    if item.id.startswith("DEL-CUSTOM-"):
        return f"custom:{item.id}"
    stem = _normalize_stem(item.title)
    if stem:
        return f"stem:{stem}"
    return f"title:{item.title.strip().lower()}"


def migrate_removed_checklist_keys(
    raw_removed_keys: Sequence[str],
    original_checklist: Sequence[DeliverableChecklistItem],
    current_checklist: Sequence[DeliverableChecklistItem],
) -> List[str]:
    """Upgrade legacy bare positional IDs (DEL-xxx) using known baseline items."""
    migrated: List[str] = []
    seen: Set[str] = set()
    lookup_pool = [*current_checklist, *original_checklist]

    def push_unique(key: str) -> None:
        if key not in seen:
            seen.add(key)
            migrated.append(key)

    for raw in raw_removed_keys:
        if raw.startswith(_VALID_REMOVED_PREFIXES):
            push_unique(raw)
            continue
        match = next((item for item in lookup_pool if item.id == raw), None)
        if match is not None:
            push_unique(get_checklist_deletion_key(match))

    return migrated


def merge_checklist_preserving_state(
    current_checklist: Sequence[DeliverableChecklistItem],
    rebuilt_checklist: Sequence[DeliverableChecklistItem],
    removed_checklist_ids: Sequence[str],
) -> List[DeliverableChecklistItem]:
    """Merge rebuilt deliverables with existing custom items, completion, hours, and deletions."""
    removed_keys = {
        k for k in removed_checklist_ids if k.startswith(_VALID_REMOVED_PREFIXES)
    }
    custom_items = [
        item for item in current_checklist if item.id.startswith("DEL-CUSTOM-")
    ]
    server_prev_items = [
        item for item in current_checklist if not item.id.startswith("DEL-CUSTOM-")
    ]

    used_prev_ids: Set[str] = set()

    def find_prev_match(
        rebuilt: DeliverableChecklistItem,
    ) -> Optional[DeliverableChecklistItem]:
        if rebuilt.source_requirement_id:
            for prev in server_prev_items:
                if (
                    prev.id not in used_prev_ids
                    and prev.source_requirement_id == rebuilt.source_requirement_id
                ):
                    used_prev_ids.add(prev.id)
                    return prev

        rebuilt_lower = rebuilt.title.strip().lower()
        for prev in server_prev_items:
            if (
                prev.id not in used_prev_ids
                and prev.title.strip().lower() == rebuilt_lower
            ):
                used_prev_ids.add(prev.id)
                return prev

        rebuilt_stem = _normalize_stem(rebuilt.title)
        if rebuilt_stem:
            for prev in server_prev_items:
                if (
                    prev.id not in used_prev_ids
                    and prev.source_requirement_id is None
                    and _normalize_stem(prev.title) == rebuilt_stem
                ):
                    used_prev_ids.add(prev.id)
                    return prev

        for prev in server_prev_items:
            if (
                prev.id not in used_prev_ids
                and prev.id == rebuilt.id
                and prev.source_requirement_id == rebuilt.source_requirement_id
                and _normalize_stem(prev.title) == rebuilt_stem
            ):
                used_prev_ids.add(prev.id)
                return prev

        return None

    merged: List[DeliverableChecklistItem] = []
    seen_normalized_titles: Set[str] = set()
    seen_stable_keys: Set[str] = set()

    for rebuilt_item in rebuilt_checklist:
        stable_key = get_checklist_deletion_key(rebuilt_item)
        prev_match = find_prev_match(rebuilt_item)
        prev_key = (
            get_checklist_deletion_key(prev_match) if prev_match is not None else None
        )

        if stable_key in removed_keys or (prev_key and prev_key in removed_keys):
            continue

        norm_title = rebuilt_item.title.strip().lower()
        if norm_title in seen_normalized_titles or stable_key in seen_stable_keys:
            continue
        seen_normalized_titles.add(norm_title)
        seen_stable_keys.add(stable_key)

        merged.append(
            rebuilt_item.model_copy(
                update={
                    "id": prev_match.id if prev_match is not None else rebuilt_item.id,
                    "completed": (
                        prev_match.completed
                        if prev_match is not None
                        else rebuilt_item.completed
                    ),
                    "estimated_hours": (
                        prev_match.estimated_hours
                        if prev_match is not None and prev_match.estimated_hours is not None
                        else rebuilt_item.estimated_hours
                    ),
                }
            )
        )

    for custom in custom_items:
        custom_key = get_checklist_deletion_key(custom)
        if custom_key in removed_keys or custom.id in removed_keys:
            continue
        norm_title = custom.title.strip().lower()
        if norm_title in seen_normalized_titles:
            continue
        seen_normalized_titles.add(norm_title)
        merged.append(custom.model_copy())

    return merged


def merge_brief_preserving_edits(
    *,
    current_brief: Optional[GeneratedBrief],
    rebuilt_brief: GeneratedBrief,
    edited_fields: Dict[str, bool],
    existing_conflicts: Sequence[Dict[str, Any]],
    targeted_fields: Optional[Set[str]] = None,
    created_at: Optional[str] = None,
) -> Tuple[GeneratedBrief, List[Dict[str, Any]]]:
    """Merge rebuilt brief sections while preserving manual edits and surfacing conflicts."""
    if current_brief is None:
        return rebuilt_brief.model_copy(), [copy.deepcopy(c) for c in existing_conflicts]

    merged_data = rebuilt_brief.model_dump(mode="json")
    current_data = current_brief.model_dump(mode="json")
    rebuilt_data = rebuilt_brief.model_dump(mode="json")
    next_conflicts = [copy.deepcopy(c) for c in existing_conflicts]
    conflict_ts = created_at or datetime.now(timezone.utc).isoformat()
    targeted = targeted_fields or set()

    # 1. Preserve user-edited descriptive fields cleanly (surface conflict only when directly targeted)
    for field in DESCRIPTIVE_BRIEF_FIELDS:
        if edited_fields.get(field):
            merged_data[field] = copy.deepcopy(current_data[field])
            if field in targeted and current_data[field] != rebuilt_data[field]:
                field_label = BRIEF_FIELD_LABELS.get(field, field)
                current_lines = _to_lines(current_data[field])
                rebuilt_lines = _to_lines(rebuilt_data[field])
                current_set = set(current_lines)
                new_lines = (
                    [line for line in rebuilt_lines if line not in current_set]
                    if field != "project_overview"
                    else rebuilt_lines
                )
                if new_lines:
                    _upsert_conflict(
                        next_conflicts,
                        {
                            "id": f"conflict-{field.replace('_', '-')}",
                            "field": field,
                            "fieldLabel": field_label,
                            "userEditedLines": current_lines,
                            "newlyConfirmedLines": new_lines,
                            "message": (
                                f"You manually edited '{field_label}' while accepted client feedback updated this section. "
                                "Your manual text was preserved; review and merge the suggested update below."
                            ),
                            "createdAt": conflict_ts,
                        },
                    )

    # 2. Retain user edits AND any newly added traceability notes
    if edited_fields.get("traceability_notes"):
        existing_notes = list(current_data["traceability_notes"])
        existing_set = set(existing_notes)
        additions = [
            line for line in rebuilt_data["traceability_notes"] if line not in existing_set
        ]
        merged_data["traceability_notes"] = [*existing_notes, *additions]

    # 3. Handle Confirmed Requirements: preserve manual edits and surface conflicts on new confirmations
    if edited_fields.get("confirmed_requirements"):
        current_lines = list(current_data["confirmed_requirements"])
        merged_data["confirmed_requirements"] = current_lines
        current_set = set(current_lines)
        new_confirmations = [
            line
            for line in rebuilt_data["confirmed_requirements"]
            if (line.startswith("[Confirmed ") or "confirmed_requirements" in targeted)
            and line not in current_set
        ]
        if new_confirmations:
            _upsert_conflict(
                next_conflicts,
                {
                    "id": "conflict-confirmed-requirements",
                    "field": "confirmed_requirements",
                    "fieldLabel": "3. Confirmed Requirements",
                    "userEditedLines": list(current_lines),
                    "newlyConfirmedLines": new_confirmations,
                    "message": (
                        "You manually edited '3. Confirmed Requirements' while new client confirmations were recorded. "
                        "Your manual text was preserved; review and merge the newly confirmed item(s) below."
                    ),
                    "createdAt": conflict_ts,
                },
            )

    # 4. Handle Outstanding Decisions: preserve manual edits and surface conflict if updates occurred
    if edited_fields.get("outstanding_decisions"):
        current_outstanding = list(current_data["outstanding_decisions"])
        rebuilt_outstanding = list(rebuilt_data["outstanding_decisions"])
        merged_data["outstanding_decisions"] = current_outstanding
        if "\n".join(current_outstanding) != "\n".join(rebuilt_outstanding):
            _upsert_conflict(
                next_conflicts,
                {
                    "id": "conflict-outstanding-decisions",
                    "field": "outstanding_decisions",
                    "fieldLabel": "8. Outstanding Decisions (To Be Confirmed)",
                    "userEditedLines": list(current_outstanding),
                    "newlyConfirmedLines": list(rebuilt_outstanding),
                    "message": (
                        "You manually edited '8. Outstanding Decisions' while decision status changes occurred. "
                        "Your edits were preserved; review the updated list below."
                    ),
                    "createdAt": conflict_ts,
                },
            )

    return GeneratedBrief.model_validate(merged_data), next_conflicts
