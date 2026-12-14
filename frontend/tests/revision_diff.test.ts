import { describe, expect, it } from "vitest";
import {
  computeDiffFromComparePayload,
  computeRevisionDiff,
} from "@/lib/revisionDiff";
import type {
  AnalysisResponse,
  FeedbackProposalRecord,
  PersistedProjectState,
  SourceFeedbackResponseRecord,
} from "@/types/analysis";

function makeBaseState(): PersistedProjectState {
  const analysis: AnalysisResponse = {
    analysis_id: "proj-diff-1",
    project_type: "SaaS Analytics Portal",
    project_summary: "Analytics portal with role auth and dashboards.",
    mode: "live_gemini",
    original_request: "Build role auth and billing module.",
    model_used: "gemini-3.5-flash-lite",
    analysis_warnings: [],
    disclosure: "Disclosure",
    requirements: [
      {
        id: "REQ-001",
        title: "Role-based Auth",
        description: "Support Admin and Viewer roles.",
        category: "functional",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        evidence_quote: "role auth",
        evidence_matches: [{ start: 6, end: 15, matched_text: "role auth" }],
        evidence_verified: true,
        verification_note: "Verified",
        explanation: "Core auth",
        priority: "HIGH",
        manually_reviewed: true,
        evidence_source: "original_request",
      },
      {
        id: "REQ-002",
        title: "Legacy Fax Export",
        description: "Send nightly fax summary.",
        category: "deliverable",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        evidence_quote: "fax",
        evidence_matches: [{ start: 0, end: 3, matched_text: "fax" }],
        evidence_verified: true,
        verification_note: "Verified",
        explanation: "Legacy",
        priority: "LOW",
        manually_reviewed: false,
        evidence_source: "original_request",
      },
    ],
    vague_terms: [],
    missing_decisions: [],
    contradictions: [],
    dependencies: [
      {
        id: "DEP-001",
        source_id: "REQ-001",
        source_label: "Role-based Auth",
        target_id: "REQ-002",
        target_label: "Legacy Fax Export",
        relationship: "informs",
        impact_explanation: "Legacy edge",
      },
    ],
    clarification_questions: [],
    generated_brief: {
      project_overview: "Analytics portal baseline overview.",
      project_objectives: ["Enable role-based login", "Ship reporting"],
      confirmed_requirements: ["REQ-001: Role-based Auth"],
      confirmed_deliverables: ["Auth Module"],
      functional_features: ["Role management"],
      constraints_and_deadlines: ["Target Q3 launch"],
      responsibilities: ["Engineering delivers auth"],
      outstanding_decisions: [],
      draft_acceptance_criteria_suggestions: ["Users can sign in"],
      optional_ai_suggestions: [],
      traceability_notes: ["REQ-001 grounded"],
    },
    deliverables_checklist: [
      {
        id: "DEL-001",
        title: "Role-based Auth",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-001",
        completed: true,
        estimated_hours: 12,
      },
      {
        id: "DEL-002",
        title: "Legacy Fax Export",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-002",
        completed: false,
        estimated_hours: 4,
      },
      {
        id: "DEL-CUSTOM-99",
        title: "Custom Penetration Test Checklist",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: null,
        completed: true,
        estimated_hours: 8,
      },
    ],
    counts: {
      confirmed_requirements: 2,
      unclear_requirements: 0,
      missing_decisions: 0,
      potential_contradictions: 0,
    },
  };

  return {
    version: 1,
    projectTitle: "Diff Test Portal",
    analysis,
    clarificationResponses: {},
    decisionLedger: [
      {
        id: "DEC-001",
        projectId: "proj-diff-1",
        title: "Confirm Auth Standard",
        category: "Scope",
        impact: "HIGH",
        status: "Confirmed",
        whyItMatters: "Security baseline",
        evidenceQuote: "role auth",
        evidenceVerified: true,
        linkedRequirementIds: ["REQ-001", "REQ-002"],
        linkedQuestionId: null,
        linkedMissingDecisionId: null,
        linkedContradictionId: null,
        clarificationQuestion: "Confirm OIDC?",
        clientResponse: "Confirmed OIDC",
        decisionSummary: "Confirmed OIDC",
        owner: "Client",
        notes: "",
        aiSuggestedOptions: [],
        createdAt: "2026-12-13T09:00:00Z",
        updatedAt: "2026-12-13T09:00:00Z",
        confirmedAt: "2026-12-13T09:05:00Z",
        history: [],
      },
    ],
    editableBrief: {
      ...analysis.generated_brief,
      project_overview: "Owner custom manual overview before feedback.",
    },
    checklist: analysis.deliverables_checklist,
    editedBriefFields: { project_overview: true },
    removedChecklistIds: [],
    briefMergeConflicts: [],
    traceabilityLinks: [
      {
        id: "TRL-KEEP",
        requirementId: "REQ-001",
        targetType: "decision",
        targetId: "DEC-001",
        relationship: "governs",
        rationale: "Auth decision",
        approvedByUser: true,
        createdAt: "2026-12-13T09:10:00Z",
      },
      {
        id: "TRL-SIDE-EFFECT",
        requirementId: "REQ-002",
        targetType: "decision",
        targetId: "DEC-001",
        relationship: "impacts",
        rationale: "Linked to legacy fax",
        approvedByUser: true,
        createdAt: "2026-12-13T09:11:00Z",
      },
      {
        id: "TRL-EXPLICIT",
        requirementId: "REQ-001",
        targetType: "deliverable",
        targetId: "DEL-CUSTOM-99",
        relationship: "verifies",
        rationale: "Manual user link",
        approvedByUser: true,
        createdAt: "2026-12-13T09:12:00Z",
      },
    ],
    scopeChangeHistory: [],
    removedRequirements: [],
    updatedAt: "2026-12-13T09:15:00Z",
  };
}

const APPLIED_PROP: FeedbackProposalRecord = {
  id: "fprop_diff_1",
  project_id: "proj-diff-1",
  owner_id: "user-1",
  batch_id: "fbat_1",
  source_response_id: "crr_1",
  source_review_link_id: "crl_1",
  source_snapshot_hash: "a".repeat(64),
  verbatim_quote: "replace legacy fax with CSV export",
  quote_verified: true,
  verification_failure_reason: "",
  proposal_type: "add_deliverable",
  target_entity_id: null,
  proposed_title: "CSV Export Deliverable",
  proposed_description: "Export analytics to CSV",
  rationale: "Client modernization",
  impact_summary: "+CSV deliverable",
  owner_status: "edited",
  owner_edited_title: "Owner Approved: CSV Export Package",
  owner_edited_description: "CSV export with UTF-8",
  owner_confirmation_note: "Sprint 2",
  linked_decision_id: null,
  incorporated_revision_id: null,
  created_at: "2026-12-13T10:00:00Z",
  updated_at: "2026-12-13T10:01:00Z",
  source_comment: "Please replace legacy fax with CSV export and use blue icons.",
  source_client_display_name: "Jordan Client",
};

const SKIPPED_PROP: FeedbackProposalRecord = {
  ...APPLIED_PROP,
  id: "fprop_diff_skip",
  verbatim_quote: "use blue icons",
  proposal_type: "modify_constraint",
  proposed_title: "Blue UI Icons",
  owner_status: "accepted",
  owner_edited_title: null,
  owner_edited_description: null,
};

const SOURCE_RESP: SourceFeedbackResponseRecord = {
  id: "crr_1",
  review_link_id: "crl_1",
  project_id: "proj-diff-1",
  snapshot_hash: "a".repeat(64),
  snapshot_version: 2,
  response_type: "request_changes",
  client_display_name: "Jordan Client",
  comment: "Please replace legacy fax with CSV export and use blue icons.",
  target_item_type: "overall",
  target_item_id: null,
  created_at: "2026-12-13T09:50:00Z",
};

describe("computeRevisionDiff deterministic engine", () => {
  it("computes stable-ID diffs across requirements, shifted deliverables, brief lines, tombstones, conflicts, decisions, and provenance while ignoring JSON reorders", () => {
    const base = makeBaseState();
    const draft: PersistedProjectState = structuredClone(base);

    // Reorder project objectives & decision linkedRequirementIds WITHOUT semantic change -> ZERO false diffs!
    draft.editableBrief!.project_objectives = [
      "Ship reporting",
      "Enable role-based login",
    ];
    draft.decisionLedger[0].linkedRequirementIds = ["REQ-002", "REQ-001"];

    // Modify REQ-001, Remove REQ-002 (tombstone), Add REQ-003 (CSV Export)
    draft.analysis.requirements[0].description =
      "Support Admin, Analyst, and Viewer roles.";
    draft.analysis.requirements[0].feedback_provenance = {
      batch_id: "fbat_1",
      proposal_id: APPLIED_PROP.id,
      source_response_id: "crr_1",
      source_review_link_id: "crl_1",
      source_snapshot_hash: "a".repeat(64),
      verbatim_quote: APPLIED_PROP.verbatim_quote,
      quote_verified: true,
      owner_status: "edited",
      feedback_updated_at: "2026-12-13T10:05:00Z",
    };
    draft.analysis.requirements = [
      draft.analysis.requirements[0],
      {
        id: "REQ-003",
        title: "CSV Export Package",
        description: "CSV export with UTF-8",
        category: "deliverable",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        evidence_quote: APPLIED_PROP.verbatim_quote,
        evidence_matches: [],
        evidence_verified: true,
        verification_note: "From client feedback",
        explanation: "Added",
        priority: "MEDIUM",
        manually_reviewed: true,
        evidence_source: "client_feedback",
        feedback_provenance: {
          batch_id: "fbat_1",
          proposal_id: APPLIED_PROP.id,
          source_response_id: "crr_1",
          source_review_link_id: "crl_1",
          source_snapshot_hash: "a".repeat(64),
          verbatim_quote: APPLIED_PROP.verbatim_quote,
          quote_verified: true,
          owner_status: "edited",
          feedback_updated_at: "2026-12-13T10:05:00Z",
        },
      },
    ];
    draft.removedRequirements = [
      {
        id: "REQ-002",
        title: "Legacy Fax Export",
        description: "Send nightly fax summary.",
        category: "deliverable",
        previous_status: "CONFIRMED",
        evidence_source: "original_request",
        evidence_quote: "fax",
        removed_by_proposal_id: APPLIED_PROP.id,
        removed_by_batch_id: "fbat_1",
        source_response_id: "crr_1",
        source_snapshot_hash: "a".repeat(64),
        rationale: "Replaced by CSV export per client feedback",
        removed_at: "2026-12-13T10:05:00Z",
      },
    ];

    // Shift checklist positional IDs cleanly (DEL-001 stays REQ-001, old DEL-002 removed, REQ-003 gets DEL-002!)
    // plus DEL-CUSTOM-99 preserved unchanged!
    draft.checklist = [
      {
        id: "DEL-001",
        title: "Role-based Auth",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-001",
        completed: true,
        estimated_hours: 12,
      },
      {
        id: "DEL-002",
        title: "CSV Export Package",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-003",
        completed: false,
        estimated_hours: 6,
      },
      {
        id: "DEL-CUSTOM-99",
        title: "Custom Penetration Test Checklist",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: null,
        completed: true,
        estimated_hours: 8,
      },
    ];

    // Decision reapproval + new unresolved decision
    draft.decisionLedger[0].needsReapproval = true;
    draft.decisionLedger[0].reapprovalReason = "REQ-001 roles expanded.";
    draft.decisionLedger.push({
      id: "DEC-002",
      projectId: "proj-diff-1",
      title: "Confirm CSV delimiter convention",
      category: "Scope",
      impact: "MEDIUM",
      status: "Unresolved",
      whyItMatters: "Avoid spreadsheet parsing mismatch.",
      evidenceQuote: APPLIED_PROP.verbatim_quote,
      evidenceVerified: true,
      linkedRequirementIds: ["REQ-003"],
      linkedQuestionId: null,
      linkedMissingDecisionId: null,
      linkedContradictionId: null,
      clarificationQuestion: "Use standard comma delimiters?",
      clientResponse: "",
      decisionSummary: "",
      owner: "Pending Review",
      notes: "Suggested from feedback",
      aiSuggestedOptions: [],
      createdAt: "2026-12-13T10:05:00Z",
      updatedAt: "2026-12-13T10:05:00Z",
      confirmedAt: null,
      history: [],
    });

    // Separate side-effect traceability cleanup (TRL-SIDE-EFFECT) vs explicit removal (TRL-EXPLICIT)
    draft.traceabilityLinks = [base.traceabilityLinks![0]];

    // Newly introduced manual merge conflict on preserved project_overview
    draft.briefMergeConflicts = [
      {
        id: "BMC-1",
        field: "project_overview",
        fieldLabel: "1. Project Overview",
        userEditedLines: ["Owner custom manual overview before feedback."],
        newlyConfirmedLines: ["Added CSV export package for reporting."],
        message: "Manual overview preserved while feedback added CSV summary.",
        createdAt: "2026-12-13T10:05:00Z",
      },
    ];

    const diff = computeRevisionDiff({
      baselineState: base,
      baselineAvailable: true,
      baselineExact: true,
      draftState: draft,
      reviewMetadata: {
        batch_id: "fbat_1",
        revision_summary: "Replaced fax export with CSV export.",
        applied_proposal_ids: [APPLIED_PROP.id],
        skipped_proposals: [
          {
            proposal_id: SKIPPED_PROP.id,
            code: "NO_APPLIED_DELTA",
            reason: "No net change to working scope.",
          },
        ],
        skipped_operations: [
          {
            proposal_id: APPLIED_PROP.id,
            operation_type: "brief_section_patch",
            target_id: "project_overview",
            code: "NO_TEXT_CHANGE",
            reason: "Overview matched.",
          },
        ],
      },
      appliedProposals: [APPLIED_PROP],
      skippedProposals: [SKIPPED_PROP],
      sourceResponses: [SOURCE_RESP],
      reviewLinks: [
        {
          id: "crl_1",
          snapshot_version: 2,
          snapshot_hash: "a".repeat(64),
          created_at: "2026-12-13T09:40:00Z",
          expires_at: "2026-12-20T09:40:00Z",
          revoked_at: null,
        },
      ],
    });

    expect(diff.baselineAvailable).toBe(true);
    // Requirements by stable ID + tombstones + provenance
    expect(diff.requirements.added.map((r) => r.id)).toEqual(["REQ-003"]);
    expect(diff.requirements.added[0].provenance?.ownerStatus).toBe("edited");
    expect(diff.requirements.added[0].provenance?.effectiveTitle).toBe(
      "Owner Approved: CSV Export Package"
    );
    expect(diff.requirements.modified.map((r) => r.id)).toEqual(["REQ-001"]);
    expect(diff.requirements.modified[0].fieldDeltas[0].field).toBe("Description");
    expect(diff.requirements.removed.map((r) => r.id)).toEqual(["REQ-002"]);
    expect(diff.requirements.removed[0].tombstone?.rationale).toContain("CSV export");

    // Positional DEL-001 & DEL-002 shifting must NOT confuse DEL-002 added (REQ-003) with DEL-002 removed (REQ-002)!
    expect(diff.deliverables.added).toHaveLength(1);
    expect(diff.deliverables.added[0].after?.source_requirement_id).toBe("REQ-003");
    expect(diff.deliverables.removed).toHaveLength(1);
    expect(diff.deliverables.removed[0].before?.source_requirement_id).toBe("REQ-002");
    expect(diff.deliverables.modified).toHaveLength(0);
    expect(diff.deliverables.preservedCustomCount).toBe(1);

    // Reordered project_objectives produces ZERO changes!
    const objSection = diff.briefSections.find((s) => s.field === "project_objectives");
    expect(objSection?.hasChanges).toBe(false);
    expect(objSection?.unchangedLines).toHaveLength(2);

    // Decisions: reordered linkedRequirementIds on DEC-001 triggers ONLY reapprovalRequired (not false edit)
    expect(diff.decisions.reapprovalRequired.map((d) => d.decisionId)).toEqual(["DEC-001"]);
    expect(diff.decisions.reapprovalRequired[0].originalClientResponse).toBe(
      "Confirmed OIDC"
    );
    expect(diff.decisions.newlySuggestedUnresolved.map((d) => d.decisionId)).toEqual([
      "DEC-002",
    ]);

    // Traceability cleanup vs explicit removal vs requirement tombstone
    expect(diff.traceability.removedByRequirementCleanup.map((l) => l.link.id)).toEqual([
      "TRL-SIDE-EFFECT",
    ]);
    expect(diff.traceability.removedExplicitLinks.map((l) => l.link.id)).toEqual([
      "TRL-EXPLICIT",
    ]);

    // Manual conflict preservation
    expect(diff.manualEdits.preservedFieldKeys).toContain("project_overview");
    expect(diff.manualEdits.newlyIntroducedConflicts[0].preservedManualContent).toBe(
      "Owner custom manual overview before feedback."
    );

    // Readiness delta & weights
    expect(diff.readiness?.dimensions.map((d) => d.weightPercent)).toEqual([
      35, 30, 20, 15,
    ]);

    // Applied & skipped provenance
    expect(diff.proposals.applied[0].verbatimQuote).toBe(
      "replace legacy fax with CSV export"
    );
    expect(diff.proposals.applied[0].sourceSnapshotVersion).toBe(2);
    expect(diff.proposals.skipped[0].code).toBe("NO_APPLIED_DELTA");
    expect(diff.proposals.skippedOperations[0].code).toBe("NO_TEXT_CHANGE");
  });

  it("never fabricates diffs when baseline is unavailable for legacy revisions", () => {
    const draft = makeBaseState();
    const diff = computeRevisionDiff({
      baselineState: null,
      baselineAvailable: false,
      baselineExact: false,
      baselineUnavailableReason:
        "Legacy revision created before exact baseline capture.",
      draftState: draft,
    });
    expect(diff.baselineAvailable).toBe(false);
    expect(diff.baselineUnavailableReason).toContain("Legacy revision");
    expect(diff.requirements.added).toEqual([]);
    expect(diff.briefSections).toEqual([]);
    expect(diff.readiness).toBeNull();
  });

  it("preserves owner_edited_title and owner_edited_description in provenance when owner_status is accepted after editing", () => {
    const base = makeBaseState();
    const draft = makeBaseState();
    const editedThenAccepted: FeedbackProposalRecord = {
      ...APPLIED_PROP,
      owner_status: "accepted",
      owner_edited_title: "Clarify Razorpay preference before gateway selection",
      owner_edited_description:
        "The client prefers Razorpay for online payments. Treat this as a stated preference, not a final gateway selection.",
    };
    draft.analysis.requirements[0].description =
      "The client prefers Razorpay for online payments. Treat this as a stated preference, not a final gateway selection.";
    draft.analysis.requirements[0].feedback_provenance = {
      batch_id: "fbat_1",
      proposal_id: editedThenAccepted.id,
      source_response_id: "crr_1",
      source_review_link_id: "crl_1",
      source_snapshot_hash: "a".repeat(64),
      verbatim_quote: editedThenAccepted.verbatim_quote,
      quote_verified: true,
      owner_status: "accepted",
      feedback_updated_at: "2026-12-13T10:05:00Z",
    };

    const diff = computeDiffFromComparePayload({
      project_id: "proj-diff-1",
      current_revision_id: "rev_1",
      current_project_version: 1,
      current_state_hash: "a".repeat(64),
      revision: {
        id: "rev_diff_edited_accepted",
        project_id: "proj-diff-1",
        owner_id: "user-1",
        revision_number: 2,
        revision_kind: "feedback_rerun",
        status: "draft",
        label: "Draft",
        snapshot_project_name: "Portal",
        snapshot_project_type: "Web App",
        snapshot_snippet: "",
        snapshot_readiness_score: 80,
        snapshot_readiness_classification: "Ready for Estimation",
        snapshot_unresolved_decisions: 0,
        snapshot_total_decisions: 1,
        parent_revision_id: "rev_1",
        restored_from_revision_id: null,
        base_project_version: 1,
        base_state_hash: "a".repeat(64),
        snapshot_schema_version: 1,
        snapshot_hash: "b".repeat(64),
        created_at: "2026-12-13T10:00:00Z",
        approved_at: null,
        approved_by: null,
        discarded_at: null,
        discarded_by: null,
        snapshot_state: draft,
        base_snapshot_state: base,
        base_snapshot_schema_version: 1,
        review_metadata: {
          applied_proposal_ids: [editedThenAccepted.id],
          skipped_proposals: [],
          skipped_operations: [],
        },
      },
      baseline_available: true,
      baseline_exact: true,
      baseline_source: "revision_baseline",
      baseline_unavailable_reason: null,
      baseline_state: base,
      baseline_project_metadata: null,
      review_metadata: {
        applied_proposal_ids: [editedThenAccepted.id],
        skipped_proposals: [],
        skipped_operations: [],
      },
      applied_lineage_proposal_ids: [editedThenAccepted.id],
      applied_proposals: [editedThenAccepted],
      skipped_proposals: [],
      source_responses: [SOURCE_RESP],
      review_links: [],
      is_stale_draft: false,
      stale_reasons: [],
      lineage_mismatch_warning: null,
    });

    expect(diff.proposals.applied).toHaveLength(1);
    expect(diff.proposals.applied[0].effectiveTitle).toBe(
      "Clarify Razorpay preference before gateway selection"
    );
    expect(diff.proposals.applied[0].effectiveDescription).toBe(
      "The client prefers Razorpay for online payments. Treat this as a stated preference, not a final gateway selection."
    );
  });
});
