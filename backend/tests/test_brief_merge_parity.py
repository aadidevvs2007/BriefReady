"""Python parity verification against shared golden fixture with frontend briefMerge.ts."""

from __future__ import annotations

import json
from pathlib import Path

from app.intelligence.brief_merge import (
    get_checklist_deletion_key,
    merge_brief_preserving_edits,
    merge_checklist_preserving_state,
)
from app.schemas.analysis import DeliverableChecklistItem, GeneratedBrief

FIXTURE_PATH = (
    Path(__file__).resolve().parents[2]
    / "shared"
    / "test_fixtures"
    / "brief_merge_parity.json"
)


def test_python_matches_shared_brief_merge_golden_fixture() -> None:
    fixture = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))

    for case in fixture["deletion_key_cases"]:
        item = DeliverableChecklistItem.model_validate(case["item"])
        assert get_checklist_deletion_key(item) == case["expected_key"]

    cl_case = fixture["checklist_merge_case"]
    merged_cl = merge_checklist_preserving_state(
        current_checklist=[
            DeliverableChecklistItem.model_validate(i)
            for i in cl_case["current_checklist"]
        ],
        rebuilt_checklist=[
            DeliverableChecklistItem.model_validate(i)
            for i in cl_case["rebuilt_checklist"]
        ],
        removed_checklist_ids=cl_case["removed_checklist_ids"],
    )
    assert [i.model_dump(mode="json") for i in merged_cl] == cl_case[
        "expected_checklist"
    ]

    br_case = fixture["brief_merge_case"]
    merged_brief, conflicts = merge_brief_preserving_edits(
        current_brief=GeneratedBrief.model_validate(br_case["current_brief"]),
        rebuilt_brief=GeneratedBrief.model_validate(br_case["rebuilt_brief"]),
        edited_fields=br_case["edited_fields"],
        existing_conflicts=[],
        targeted_fields=set(br_case["targeted_fields"]),
        created_at="2026-12-13T12:00:00Z",
    )
    assert merged_brief.model_dump(mode="json") == br_case["expected_brief"]
    assert [c["id"] for c in conflicts] == br_case["expected_conflict_ids"]
