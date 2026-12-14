import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getChecklistDeletionKey,
  mergeBriefPreservingEdits,
  mergeChecklistPreservingState,
} from "@/lib/briefMerge";
import type {
  DeliverableChecklistItem,
  EditableBriefFieldsMap,
  GeneratedBrief,
} from "@/types/analysis";

const FIXTURE_PATH = path.resolve(
  __dirname,
  "../../shared/test_fixtures/brief_merge_parity.json"
);

describe("TypeScript/Python Brief Merge Golden Fixture Parity", () => {
  it("matches the shared golden fixture across deletion keys, checklist merge, and conflict surfacing", () => {
    const fixture = JSON.parse(readFileSync(FIXTURE_PATH, "utf-8")) as {
      deletion_key_cases: Array<{
        item: DeliverableChecklistItem;
        expected_key: string;
      }>;
      checklist_merge_case: {
        current_checklist: DeliverableChecklistItem[];
        rebuilt_checklist: DeliverableChecklistItem[];
        removed_checklist_ids: string[];
        expected_checklist: DeliverableChecklistItem[];
      };
      brief_merge_case: {
        current_brief: GeneratedBrief;
        rebuilt_brief: GeneratedBrief;
        edited_fields: EditableBriefFieldsMap;
        targeted_fields: Array<keyof GeneratedBrief>;
        expected_brief: GeneratedBrief;
        expected_conflict_ids: string[];
      };
    };

    for (const entry of fixture.deletion_key_cases) {
      expect(getChecklistDeletionKey(entry.item)).toBe(entry.expected_key);
    }

    const mergedChecklist = mergeChecklistPreservingState({
      currentChecklist: fixture.checklist_merge_case.current_checklist,
      rebuiltChecklist: fixture.checklist_merge_case.rebuilt_checklist,
      removedChecklistIds: fixture.checklist_merge_case.removed_checklist_ids,
    });
    expect(mergedChecklist).toEqual(
      fixture.checklist_merge_case.expected_checklist
    );

    const { mergedBrief, conflicts } = mergeBriefPreservingEdits({
      currentBrief: fixture.brief_merge_case.current_brief,
      rebuiltBrief: fixture.brief_merge_case.rebuilt_brief,
      editedFields: fixture.brief_merge_case.edited_fields,
      existingConflicts: [],
      targetedFields: fixture.brief_merge_case.targeted_fields,
    });
    expect(mergedBrief).toEqual(fixture.brief_merge_case.expected_brief);
    expect(conflicts.map((c) => c.id)).toEqual(
      fixture.brief_merge_case.expected_conflict_ids
    );
  });
});
