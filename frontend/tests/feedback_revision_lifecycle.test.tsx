import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/brief",
  useSearchParams: () => new URLSearchParams(),
}));

let mockAuthState: any = {
  user: { id: "user-1", email: "alice@example.com" },
  accessToken: "tok",
  isSupabaseEnabled: true,
  isCloudAuthEnabled: true,
  isLoading: false,
};

vi.mock("@/contexts/AuthContext", async () => {
  const ReactActual = await import("react");
  return {
    AuthProvider: ({ children }: { children: React.ReactNode }) =>
      ReactActual.createElement(ReactActual.Fragment, null, children),
    useAuth: () => mockAuthState,
    useOptionalAuth: () => mockAuthState,
  };
});

import { AnalysisProvider, useAnalysis } from "@/contexts/AnalysisContext";
import { ClientFeedbackIntelligencePanel } from "@/components/brief/ClientFeedbackIntelligencePanel";
import { EditableBriefView } from "@/components/brief/EditableBriefView";
import type {
  CloudProjectRecord,
  FeedbackBatchSummary,
  FeedbackDraftGenerateResponse,
  FeedbackProposalRecord,
  OwnerReviewLinkRecord,
  RevisionCompareResponse,
} from "@/types/analysis";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const SAMPLE_LINKS: OwnerReviewLinkRecord[] = [
  {
    id: "crl_p3_1",
    project_id: "proj-p3-ui",
    snapshot_version: 1,
    snapshot_hash: "a".repeat(64),
    snapshot_is_latest: false,
    status: "changes_requested",
    effective_status: "revoked",
    expires_at: "2026-12-30T10:00:00Z",
    revoked_at: "2026-12-12T10:00:00Z",
    replaced_by_id: null,
    latest_response_at: "2026-12-12T09:00:00Z",
    created_at: "2026-12-12T08:00:00Z",
    updated_at: "2026-12-12T09:00:00Z",
    snapshot_payload: {
      project_title: "Phase 3 UI Portal",
      project_type: "Web Portal",
      review_instructions: "",
      project_overview: "Overview",
      project_objectives: ["Deliver portal"],
      requirements: [],
      deliverables: [],
      decisions_for_review: [],
      constraints_and_deadlines: [],
      responsibilities: [],
    },
    responses: [
      {
        id: "crr_p3_1",
        review_link_id: "crl_p3_1",
        snapshot_hash: "a".repeat(64),
        response_type: "request_changes",
        client_display_name: "Jordan",
        comment: "Please add CSV export and expand auth flow.",
        target_item_type: "overall",
        target_item_id: null,
        applied_to_ledger: false,
        applied_at: null,
        created_at: "2026-12-12T09:00:00Z",
      },
    ],
  },
];

const BATCH: FeedbackBatchSummary = {
  id: "fbat_p3_1",
  project_id: "proj-p3-ui",
  owner_id: "user-1",
  base_revision_id: "rev_1",
  base_project_version: 1,
  base_state_hash: "b".repeat(64),
  model_name: "gemini-3.5-flash-lite",
  status: "completed",
  response_ids: ["crr_p3_1"],
  proposal_count: 2,
  verified_count: 2,
  pending_count: 0,
  accepted_count: 1,
  edited_count: 1,
  rejected_count: 0,
  created_at: "2026-12-13T10:00:00Z",
};

const PROPOSALS: FeedbackProposalRecord[] = [
  {
    id: "fprop_p3_1",
    project_id: "proj-p3-ui",
    owner_id: "user-1",
    batch_id: "fbat_p3_1",
    source_response_id: "crr_p3_1",
    source_review_link_id: "crl_p3_1",
    source_snapshot_hash: "a".repeat(64),
    verbatim_quote: "add CSV export",
    quote_verified: true,
    verification_failure_reason: "",
    proposal_type: "add_deliverable",
    target_entity_id: null,
    proposed_title: "Add CSV Export",
    proposed_description: "CSV export package.",
    rationale: "Reporting need",
    impact_summary: "+1 deliverable",
    owner_status: "accepted",
    owner_edited_title: null,
    owner_edited_description: null,
    owner_confirmation_note: "",
    linked_decision_id: null,
    incorporated_revision_id: null,
    created_at: "2026-12-13T10:01:00Z",
    updated_at: "2026-12-13T10:02:00Z",
    source_comment: "Please add CSV export and expand auth flow.",
    source_client_display_name: "Jordan",
  },
  {
    id: "fprop_p3_2",
    project_id: "proj-p3-ui",
    owner_id: "user-1",
    batch_id: "fbat_p3_1",
    source_response_id: "crr_p3_1",
    source_review_link_id: "crl_p3_1",
    source_snapshot_hash: "a".repeat(64),
    verbatim_quote: "expand auth flow",
    quote_verified: true,
    verification_failure_reason: "",
    proposal_type: "modify_requirement",
    target_entity_id: "REQ-001",
    proposed_title: "Expand Auth",
    proposed_description: "Expanded auth flow.",
    rationale: "SSO clarity",
    impact_summary: "Modifies REQ-001",
    owner_status: "edited",
    owner_edited_title: "Owner Edited: Expand SSO Auth Flow",
    owner_edited_description: null,
    owner_confirmation_note: "Includes OIDC",
    linked_decision_id: null,
    incorporated_revision_id: null,
    created_at: "2026-12-13T10:01:30Z",
    updated_at: "2026-12-13T10:02:30Z",
    source_comment: "Please add CSV export and expand auth flow.",
    source_client_display_name: "Jordan",
  },
];

describe("Phase 3 Feedback Draft Generation & Lifecycle UI", () => {
  it("gates draft generation behind privacy disclosure, handles 409 open-draft & stale-rebase flows, and renders diff/conflicts/approve/discard", async () => {
    let generateAttempts = 0;
    let approved = false;
    const capturedPayloads: Array<Record<string, unknown>> = [];

    const draftResponse: FeedbackDraftGenerateResponse = {
      revision: {
        id: "rev_draft_2",
        project_id: "proj-p3-ui",
        owner_id: "user-1",
        revision_number: 2,
        revision_kind: "feedback_rerun",
        status: "draft",
        label: "Feedback Update Draft #2",
        snapshot_project_name: "Phase 3 UI Portal",
        snapshot_project_type: "Web Portal",
        snapshot_snippet: "Scope snippet",
        snapshot_readiness_score: 76,
        snapshot_readiness_classification: "Ready for Estimation",
        snapshot_unresolved_decisions: 1,
        snapshot_total_decisions: 2,
        parent_revision_id: "rev_1",
        restored_from_revision_id: null,
        base_project_version: 2,
        base_state_hash: "c".repeat(64),
        snapshot_schema_version: 1,
        snapshot_hash: "d".repeat(64),
        created_at: "2026-12-13T11:00:00Z",
        approved_at: null,
        approved_by: null,
        discarded_at: null,
        discarded_by: null,
        snapshot_state: {
          version: 1,
          projectTitle: "Phase 3 UI Portal",
          analysis: {
            analysis_id: "proj-p3-ui",
            mode: "live_gemini",
            model_used: "gemini-3.5-flash-lite",
            project_type: "Web Portal",
            original_request: "Original request text",
            project_summary: "Summary",
            counts: {
              confirmed_requirements: 2,
              unclear_requirements: 0,
              missing_decisions: 0,
              potential_contradictions: 0,
            },
            requirements: [],
            missing_decisions: [],
            vague_terms: [],
            contradictions: [],
            dependencies: [],
            clarification_questions: [],
            deliverables_checklist: [],
            generated_brief: {
              project_overview: "Overview",
              project_objectives: [],
              confirmed_requirements: [],
              confirmed_deliverables: [],
              functional_features: [],
              constraints_and_deadlines: [],
              responsibilities: [],
              outstanding_decisions: [],
              draft_acceptance_criteria_suggestions: [],
              optional_ai_suggestions: [],
              traceability_notes: [],
            },
            analysis_warnings: [],
            disclosure: "Disclosure",
          },
          clarificationResponses: {},
          decisionLedger: [],
          editableBrief: null,
          checklist: [],
          briefMergeConflicts: [
            {
              id: "conflict-project-overview",
              field: "project_overview",
              fieldLabel: "1. Project Overview",
              userEditedLines: ["Manual overview"],
              newlyConfirmedLines: ["Updated overview"],
              message: "Manual overview preserved.",
              createdAt: "2026-12-13T11:00:00Z",
            },
          ],
          updatedAt: "2026-12-13T11:00:00Z",
        },
      },
      revision_summary: "Applied CSV export; skipped REQ-001 modification.",
      applied_proposal_ids: ["fprop_p3_1"],
      skipped_proposals: [
        {
          proposal_id: "fprop_p3_2",
          code: "NO_APPLIED_DELTA",
          reason: "Already matched current requirement text.",
        },
      ],
      added_requirement_ids: ["REQ-002"],
      modified_requirement_ids: [],
      removed_requirement_ids: [],
      deliverable_changes: [
        {
          deliverable_id: "REQ-002",
          title: "Add CSV Export",
          action: "added",
          estimated_hours: 6,
          source_proposal_id: "fprop_p3_1",
        },
      ],
      readiness_before: {
        overall_score: 70,
        raw_score: 70,
        classification: "Ready for Estimation",
        insufficiently_assessed: false,
        blocker_cap_applied: false,
        blocker_reasons: [],
        open_high_risks: 0,
        open_medium_risks: 1,
        open_low_risks: 0,
        unresolved_decisions_count: 1,
        confirmed_decisions_count: 1,
        dimensions: [],
        risks: [],
      },
      readiness_after: {
        overall_score: 76,
        raw_score: 76,
        classification: "Ready for Estimation",
        insufficiently_assessed: false,
        blocker_cap_applied: false,
        blocker_reasons: [],
        open_high_risks: 0,
        open_medium_risks: 0,
        open_low_risks: 0,
        unresolved_decisions_count: 1,
        confirmed_decisions_count: 1,
        dimensions: [],
        risks: [],
      },
      reapproval_decision_ids: ["DEC-001"],
      brief_merge_conflicts: [
        {
          id: "conflict-project-overview",
          field: "project_overview",
          fieldLabel: "1. Project Overview",
          userEditedLines: ["Manual overview"],
          newlyConfirmedLines: ["Updated overview"],
          message: "Manual overview preserved.",
          createdAt: "2026-12-13T11:00:00Z",
        },
      ],
      warnings: ["Source review link crl_p3_1 was later revoked; historical feedback remains valid."],
    };

    const baseStatePayload = structuredClone(draftResponse.revision.snapshot_state);
    baseStatePayload.briefMergeConflicts = [];
    baseStatePayload.editableBrief = {
      ...baseStatePayload.analysis.generated_brief,
      project_overview: "Overview",
    };

    const currentCloudProject: CloudProjectRecord = {
      id: "proj-p3-ui",
      owner_id: "user-1",
      project_name: "Phase 3 UI Portal",
      project_type: "Web Portal",
      snippet: "Scope snippet",
      schema_version: 1,
      version: 2,
      state_hash: "c".repeat(64),
      current_revision_id: "rev_1",
      readiness_score: 70,
      readiness_classification: "Ready for Estimation",
      unresolved_decisions: 1,
      total_decisions: 2,
      is_example: false,
      created_at: "2026-12-13T09:00:00Z",
      updated_at: "2026-12-13T10:00:00Z",
      state: baseStatePayload,
    };

    const comparePayload: RevisionCompareResponse = {
      project_id: "proj-p3-ui",
      current_revision_id: approved ? "rev_draft_2" : "rev_1",
      current_project_version: approved ? 3 : 2,
      current_state_hash: approved ? "d".repeat(64) : "c".repeat(64),
      revision: {
        ...draftResponse.revision,
        status: approved ? "approved" : "draft",
        base_snapshot_schema_version: 1,
        base_snapshot_state: baseStatePayload,
        base_project_metadata: {
          project_name: "Phase 3 UI Portal",
          project_type: "Web Portal",
          snippet: "Scope snippet",
          version: 2,
          state_hash: "c".repeat(64),
          current_revision_id: "rev_1",
          readiness_score: 70,
          readiness_classification: "Ready for Estimation",
          unresolved_decisions: 1,
          total_decisions: 2,
          is_example: false,
          schema_version: 1,
        },
        review_metadata: {
          batch_id: "fbat_p3_1",
          revision_summary: draftResponse.revision_summary,
          applied_proposal_ids: draftResponse.applied_proposal_ids,
          skipped_proposals: draftResponse.skipped_proposals,
          skipped_operations: [],
          reapproval_decision_ids: draftResponse.reapproval_decision_ids,
          deliverable_changes: draftResponse.deliverable_changes,
          warnings: draftResponse.warnings,
          source_snapshot_warnings: draftResponse.warnings,
          readiness_before: draftResponse.readiness_before,
          readiness_after: draftResponse.readiness_after,
          stale_batch_rebase_used: false,
        },
      },
      baseline_available: true,
      baseline_exact: true,
      baseline_source: "revision_baseline",
      baseline_unavailable_reason: null,
      baseline_state: baseStatePayload,
      baseline_project_metadata: {
        project_name: "Phase 3 UI Portal",
        project_type: "Web Portal",
        snippet: "Scope snippet",
        version: 2,
        state_hash: "c".repeat(64),
        current_revision_id: "rev_1",
        readiness_score: 70,
        readiness_classification: "Ready for Estimation",
        unresolved_decisions: 1,
        total_decisions: 2,
        is_example: false,
        schema_version: 1,
      },
      review_metadata: {
        batch_id: "fbat_p3_1",
        revision_summary: draftResponse.revision_summary,
        applied_proposal_ids: draftResponse.applied_proposal_ids,
        skipped_proposals: draftResponse.skipped_proposals,
        skipped_operations: [],
        reapproval_decision_ids: draftResponse.reapproval_decision_ids,
        deliverable_changes: draftResponse.deliverable_changes,
        warnings: draftResponse.warnings,
        source_snapshot_warnings: draftResponse.warnings,
        readiness_before: draftResponse.readiness_before,
        readiness_after: draftResponse.readiness_after,
        stale_batch_rebase_used: false,
      },
      applied_lineage_proposal_ids: ["fprop_p3_1"],
      applied_proposals: [PROPOSALS[0]],
      skipped_proposals: [PROPOSALS[1]],
      source_responses: [],
      review_links: [],
      is_stale_draft: false,
      stale_reasons: [],
      lineage_mismatch_warning: null,
    };

    let hasActiveDraft = false;
    let draftStatus: "draft" | "approved" | "discarded" = "draft";

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({
            status: "ok",
            service: "BriefReady API",
            version: "0.2.0",
            app_env: "development",
            gemini_configured: true,
            gemini_model: "gemini-3.5-flash-lite",
            turnstile_enabled: false,
            turnstile_ready: true,
            config_message: null,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/ready")) {
        return new Response(
          JSON.stringify({
            status: "ready",
            ready: true,
            checks: { gemini: true, quota_store: true },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/projects") && method === "GET") {
        return new Response(JSON.stringify({ projects: [currentCloudProject] }), { status: 200 });
      }
      if (url.endsWith("/api/projects/proj-p3-ui") && method === "GET") {
        return new Response(
          JSON.stringify(
            approved
              ? {
                  ...currentCloudProject,
                  version: 3,
                  current_revision_id: "rev_draft_2",
                  state: draftResponse.revision.snapshot_state,
                }
              : currentCloudProject
          ),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/projects/proj-p3-ui/revisions") && method === "GET") {
        const revs = hasActiveDraft
          ? [{ ...draftResponse.revision, status: draftStatus }]
          : [];
        return new Response(
          JSON.stringify({
            project_id: "proj-p3-ui",
            current_revision_id: approved ? "rev_draft_2" : "rev_1",
            current_project_version: approved ? 3 : 2,
            revisions: revs,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/revisions/rev_draft_2/compare") && method === "GET") {
        return new Response(
          JSON.stringify({
            ...comparePayload,
            revision: { ...comparePayload.revision, status: draftStatus },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/feedback/batches") && method === "GET") {
        return new Response(
          JSON.stringify({ project_id: "proj-p3-ui", batches: [BATCH] }),
          { status: 200 }
        );
      }
      if (url.endsWith("/feedback/batches/fbat_p3_1") && method === "GET") {
        const props = approved
          ? PROPOSALS.map((p) =>
              p.id === "fprop_p3_1" ? { ...p, incorporated_revision_id: "rev_draft_2" } : p
            )
          : PROPOSALS;
        return new Response(
          JSON.stringify({ batch: BATCH, source_responses: [], proposals: props }),
          { status: 200 }
        );
      }
      if (url.endsWith("/feedback/batches/fbat_p3_1/generate-draft") && method === "POST") {
        generateAttempts += 1;
        const body = JSON.parse(String(init?.body ?? "{}"));
        capturedPayloads.push(body);
        if (generateAttempts === 1) {
          return new Response(
            JSON.stringify({
              detail: {
                code: "STALE_FEEDBACK_BATCH",
                message: "Project working state changed since feedback batch creation.",
              },
            }),
            { status: 409 }
          );
        }
        if (generateAttempts === 2) {
          return new Response(
            JSON.stringify({
              detail: {
                code: "OPEN_DRAFT_EXISTS",
                message: "Open draft revision #2 already exists.",
              },
            }),
            { status: 409 }
          );
        }
        hasActiveDraft = true;
        draftStatus = "draft";
        return new Response(JSON.stringify(draftResponse), { status: 201 });
      }
      if (url.endsWith("/revisions/rev_draft_2/discard") && method === "POST") {
        draftStatus = "discarded";
        hasActiveDraft = false;
        return new Response(
          JSON.stringify({ revision: { ...draftResponse.revision, status: "discarded" } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/revisions/rev_draft_2/approve") && method === "POST") {
        approved = true;
        draftStatus = "approved";
        return new Response(
          JSON.stringify({
            project: {
              ...currentCloudProject,
              version: 3,
              current_revision_id: "rev_draft_2",
              state: draftResponse.revision.snapshot_state,
            },
            revision: { ...draftResponse.revision, status: "approved" },
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    function WorkspaceHarness() {
      const ctx = useAnalysis();
      return (
        <>
          <button
            type="button"
            data-testid="harness-open-project-btn"
            onClick={() => void ctx.openCloudProject("proj-p3-ui")}
          >
            Open Project
          </button>
          <ClientFeedbackIntelligencePanel
            projectId="proj-p3-ui"
            accessToken="tok"
            isBackendReady={true}
            turnstileEnabled={false}
            reviewLinks={SAMPLE_LINKS}
            loadingLinks={false}
            projectVersion={2}
          />
        </>
      );
    }

    render(
      <AnalysisProvider wakeupOptions={{ pollIntervalMs: 50, maxWaitMs: 5000, requestTimeoutMs: 2000 }}>
        <WorkspaceHarness />
      </AnalysisProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("harness-open-project-btn"));
    });

    await waitFor(() => {
      expect(screen.getByTestId("feedback-proposal-fprop_p3_1")).toBeInTheDocument();
    });

    // Privacy disclosure required before generating draft
    expect(screen.getByTestId("generate-feedback-draft-btn")).toBeDisabled();
    fireEvent.click(screen.getByTestId("feedback-draft-privacy-checkbox"));
    expect(screen.getByTestId("generate-feedback-draft-btn")).toBeEnabled();

    // 1st click -> 409 STALE_FEEDBACK_BATCH -> explicit rebase confirmation banner
    fireEvent.click(screen.getByTestId("generate-feedback-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-draft-conflict-banner")).toBeInTheDocument();
    });
    expect(screen.getByTestId("confirm-rebase-generate-btn")).toBeInTheDocument();

    // 2nd click (rebase confirmed) -> 409 OPEN_DRAFT_EXISTS -> explicit replace banner
    fireEvent.click(screen.getByTestId("confirm-rebase-generate-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("replace-open-draft-generate-btn")).toBeInTheDocument();
    });
    expect(capturedPayloads[1].allow_stale_batch_rebase).toBe(true);

    // 3rd click (replace open draft + sticky rebase) -> 201 Draft Preview
    fireEvent.click(screen.getByTestId("replace-open-draft-generate-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-generated-draft-preview")).toBeInTheDocument();
    });
    expect(capturedPayloads[2].replace_existing_draft).toBe(true);
    expect(screen.getByTestId("draft-revision-summary")).toHaveTextContent(
      "Applied CSV export; skipped REQ-001 modification."
    );
    expect(screen.getByTestId("draft-applied-proposals")).toHaveTextContent("fprop_p3_1");
    expect(screen.getByTestId("draft-skipped-proposals")).toHaveTextContent("fprop_p3_2");
    expect(screen.getByTestId("draft-reapproval-warning")).toHaveTextContent("DEC-001");
    expect(screen.getByTestId("draft-merge-conflicts-warning")).toBeInTheDocument();
    expect(screen.getByTestId("draft-rebase-warnings")).toHaveTextContent("revoked");

    // Discard leaves proposals reusable without invoking Gemini again
    fireEvent.click(screen.getByTestId("discard-generated-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-draft-lifecycle-notice")).toHaveTextContent("Discarded draft Revision #2");
    });
    expect(generateAttempts).toBe(3);

    // Regenerate -> inspect side-by-side comparison -> explicitly Approve -> marks proposal incorporated
    fireEvent.click(screen.getByTestId("generate-feedback-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("approve-generated-draft-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("open-draft-compare-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("revision-comparison-dialog")).toBeInTheDocument();
    });
    expect(screen.getByTestId("compare-baseline-status-badge")).toHaveTextContent(
      "Exact Baseline Captured"
    );
    expect(screen.getByTestId("compare-skipped-proposals")).toHaveTextContent("fprop_p3_2");
    fireEvent.click(screen.getByLabelText("Close revision comparison"));

    fireEvent.click(screen.getByTestId("approve-generated-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-draft-lifecycle-notice")).toHaveTextContent("Approved Revision #2");
    });
    await waitFor(() => {
      expect(screen.getByTestId("proposal-incorporated-badge-fprop_p3_1")).toBeInTheDocument();
    });
  });

  it("disables direct non-context approval, guards unsaved edits on approve/restore, and reconciles ambiguous network approval failures", async () => {
    // 1. Standalone panel without AnalysisProvider cannot approve directly
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith("/feedback/batches")) {
        return new Response(JSON.stringify({ project_id: "proj-p3-ui", batches: [BATCH] }), { status: 200 });
      }
      if (url.endsWith("/feedback/batches/fbat_p3_1")) {
        return new Response(JSON.stringify({ batch: BATCH, source_responses: [], proposals: PROPOSALS }), { status: 200 });
      }
      if (url.endsWith("/feedback/batches/fbat_p3_1/generate-draft") && method === "POST") {
        return new Response(
          JSON.stringify({
            revision: {
              id: "rev_draft_standalone",
              project_id: "proj-p3-ui",
              owner_id: "user-1",
              revision_number: 2,
              revision_kind: "feedback_rerun",
              status: "draft",
              label: "Standalone Draft",
              snapshot_project_name: "Portal",
              snapshot_project_type: "Web",
              snapshot_snippet: "Snap",
              snapshot_readiness_score: 75,
              snapshot_readiness_classification: "Ready for Estimation",
              snapshot_unresolved_decisions: 0,
              snapshot_total_decisions: 1,
              parent_revision_id: "rev_1",
              restored_from_revision_id: null,
              base_project_version: 2,
              base_state_hash: "c".repeat(64),
              snapshot_schema_version: 1,
              snapshot_hash: "d".repeat(64),
              created_at: "2026-12-13T11:00:00Z",
              approved_at: null,
              approved_by: null,
              discarded_at: null,
              discarded_by: null,
              snapshot_state: {
                version: 1,
                projectTitle: "Portal",
                analysis: {
                  analysis_id: "proj-p3-ui",
                  mode: "live_gemini",
                  model_used: "gemini-3.5-flash-lite",
                  project_type: "Web",
                  original_request: "Req",
                  project_summary: "Sum",
                  counts: {
                    confirmed_requirements: 0,
                    unclear_requirements: 0,
                    missing_decisions: 0,
                    potential_contradictions: 0,
                  },
                  requirements: [],
                  missing_decisions: [],
                  vague_terms: [],
                  contradictions: [],
                  dependencies: [],
                  clarification_questions: [],
                  deliverables_checklist: [],
                  generated_brief: {
                    project_overview: "Overview",
                    project_objectives: [],
                    confirmed_requirements: [],
                    confirmed_deliverables: [],
                    functional_features: [],
                    constraints_and_deadlines: [],
                    responsibilities: [],
                    outstanding_decisions: [],
                    draft_acceptance_criteria_suggestions: [],
                    optional_ai_suggestions: [],
                    traceability_notes: [],
                  },
                  analysis_warnings: [],
                  disclosure: "Disc",
                },
                clarificationResponses: {},
                decisionLedger: [],
                editableBrief: null,
                checklist: [],
                updatedAt: "2026-12-13T11:00:00Z",
              },
            },
            revision_summary: "Summary",
            applied_proposal_ids: ["fprop_p3_1"],
            skipped_proposals: [],
            added_requirement_ids: [],
            modified_requirement_ids: [],
            removed_requirement_ids: [],
            deliverable_changes: [],
            readiness_before: {
              overall_score: 70,
              raw_score: 70,
              classification: "Ready for Estimation",
              insufficiently_assessed: false,
              blocker_cap_applied: false,
              blocker_reasons: [],
              open_high_risks: 0,
              open_medium_risks: 0,
              open_low_risks: 0,
              unresolved_decisions_count: 0,
              confirmed_decisions_count: 0,
              dimensions: [],
              risks: [],
            },
            readiness_after: {
              overall_score: 75,
              raw_score: 75,
              classification: "Ready for Estimation",
              insufficiently_assessed: false,
              blocker_cap_applied: false,
              blocker_reasons: [],
              open_high_risks: 0,
              open_medium_risks: 0,
              open_low_risks: 0,
              unresolved_decisions_count: 0,
              confirmed_decisions_count: 0,
              dimensions: [],
              risks: [],
            },
            reapproval_decision_ids: [],
            brief_merge_conflicts: [],
            warnings: [],
          }),
          { status: 201 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    render(
      <ClientFeedbackIntelligencePanel
        projectId="proj-p3-ui"
        accessToken="tok"
        isBackendReady={true}
        turnstileEnabled={false}
        reviewLinks={SAMPLE_LINKS}
        loadingLinks={false}
        projectVersion={2}
      />
    );
    await waitFor(() => {
      expect(screen.getByTestId("feedback-draft-privacy-checkbox")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("feedback-draft-privacy-checkbox"));
    fireEvent.click(screen.getByTestId("generate-feedback-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("approve-generated-draft-btn")).toBeDisabled();
    });
    cleanup();

    // 2. Inside AnalysisProvider: dirty local edit blocks approve & restore, explicit discard-local succeeds,
    //    and ambiguous network drop during approve reconciles committed DB state without duplicate mutations!
    let serverCommittedOnNetworkDrop = false;
    let approveCalls = 0;
    const baseProj: CloudProjectRecord = {
      id: "proj-p4-guard",
      owner_id: "user-1",
      project_name: "Guard Portal",
      project_type: "Web",
      snippet: "Spec",
      schema_version: 1,
      version: 2,
      state_hash: "c".repeat(64),
      current_revision_id: "rev_1",
      readiness_score: 70,
      readiness_classification: "Ready for Estimation",
      unresolved_decisions: 0,
      total_decisions: 1,
      is_example: false,
      created_at: "2026-12-13T09:00:00Z",
      updated_at: "2026-12-13T10:00:00Z",
      state: {
        version: 1,
        projectTitle: "Guard Portal",
        analysis: {
          analysis_id: "proj-p4-guard",
          mode: "live_gemini",
          model_used: "gemini-3.5-flash-lite",
          project_type: "Web",
          original_request: "Req",
          project_summary: "Sum",
          counts: {
            confirmed_requirements: 0,
            unclear_requirements: 0,
            missing_decisions: 0,
            potential_contradictions: 0,
          },
          requirements: [],
          missing_decisions: [],
          vague_terms: [],
          contradictions: [],
          dependencies: [],
          clarification_questions: [],
          deliverables_checklist: [],
          generated_brief: {
            project_overview: "Server Overview v2",
            project_objectives: [],
            confirmed_requirements: [],
            confirmed_deliverables: [],
            functional_features: [],
            constraints_and_deadlines: [],
            responsibilities: [],
            outstanding_decisions: [],
            draft_acceptance_criteria_suggestions: [],
            optional_ai_suggestions: [],
            traceability_notes: [],
          },
          analysis_warnings: [],
          disclosure: "Disc",
        },
        clarificationResponses: {},
        decisionLedger: [],
        editableBrief: {
          project_overview: "Server Overview v2",
          project_objectives: [],
          confirmed_requirements: [],
          confirmed_deliverables: [],
          functional_features: [],
          constraints_and_deadlines: [],
          responsibilities: [],
          outstanding_decisions: [],
          draft_acceptance_criteria_suggestions: [],
          optional_ai_suggestions: [],
          traceability_notes: [],
        },
        checklist: [],
        updatedAt: "2026-12-13T10:00:00Z",
      },
    };
    const approvedProj: CloudProjectRecord = {
      ...baseProj,
      version: 3,
      current_revision_id: "rev_draft_guard",
      state: {
        ...baseProj.state,
        editableBrief: {
          ...baseProj.state.editableBrief!,
          project_overview: "Approved Feedback Overview v3",
        },
      },
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({
            status: "ok",
            service: "BriefReady API",
            version: "0.2.0",
            app_env: "development",
            gemini_configured: true,
            gemini_model: "gemini-3.5-flash-lite",
            turnstile_enabled: false,
            turnstile_ready: true,
            config_message: null,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/ready")) {
        return new Response(JSON.stringify({ status: "ready", ready: true }), { status: 200 });
      }
      if (url.endsWith("/api/projects") && method === "GET") {
        return new Response(
          JSON.stringify({
            projects: [serverCommittedOnNetworkDrop ? approvedProj : baseProj],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/projects/proj-p4-guard") && method === "GET") {
        return new Response(
          JSON.stringify(serverCommittedOnNetworkDrop ? approvedProj : baseProj),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/projects/proj-p4-guard/revisions") && method === "GET") {
        return new Response(
          JSON.stringify({
            project_id: "proj-p4-guard",
            current_revision_id: serverCommittedOnNetworkDrop ? "rev_draft_guard" : "rev_1",
            current_project_version: serverCommittedOnNetworkDrop ? 3 : 2,
            revisions: [
              {
                id: "rev_draft_guard",
                project_id: "proj-p4-guard",
                owner_id: "user-1",
                revision_number: 2,
                revision_kind: "feedback_rerun",
                status: serverCommittedOnNetworkDrop ? "approved" : "draft",
                label: "Draft Guard",
                snapshot_project_name: "Guard Portal",
                snapshot_project_type: "Web",
                snapshot_snippet: "Spec",
                snapshot_readiness_score: 75,
                snapshot_readiness_classification: "Ready for Estimation",
                snapshot_unresolved_decisions: 0,
                snapshot_total_decisions: 1,
                parent_revision_id: "rev_1",
                restored_from_revision_id: null,
                base_project_version: 2,
                base_state_hash: "c".repeat(64),
                snapshot_schema_version: 1,
                snapshot_hash: "d".repeat(64),
                created_at: "2026-12-13T11:00:00Z",
                approved_at: serverCommittedOnNetworkDrop ? "2026-12-13T11:05:00Z" : null,
                approved_by: serverCommittedOnNetworkDrop ? "user-1" : null,
                discarded_at: null,
                discarded_by: null,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/revisions/rev_draft_guard/approve") && method === "POST") {
        approveCalls += 1;
        // Commit succeeded on server, but network dropped before response reached browser
        serverCommittedOnNetworkDrop = true;
        throw new TypeError("Failed to fetch");
      }
      return new Response("Not Found", { status: 404 });
    });

    function GuardHarness() {
      const ctx = useAnalysis();
      const [statusOut, setStatusOut] = React.useState("");
      return (
        <div>
          <span data-testid="guard-overview">{ctx.editableBrief?.project_overview ?? ""}</span>
          <span data-testid="guard-outcome">{statusOut}</span>
          <button
            type="button"
            data-testid="guard-open"
            onClick={() => void ctx.openCloudProject("proj-p4-guard")}
          >
            Open
          </button>
          <button
            type="button"
            data-testid="guard-edit"
            onClick={() => ctx.updateBriefField("project_overview", "Unsaved Local Edit")}
          >
            Edit
          </button>
          <button
            type="button"
            data-testid="guard-approve-blocked"
            onClick={() =>
              void ctx.approveDraftRevision("rev_draft_guard").then((r) =>
                setStatusOut(`approve:${r.code ?? "ok"}`)
              )
            }
          >
            Approve
          </button>
          <button
            type="button"
            data-testid="guard-restore-blocked"
            onClick={() =>
              void ctx.restoreHistoricalRevision("rev_1").then((r) =>
                setStatusOut(`restore:${r.code ?? "ok"}`)
              )
            }
          >
            Restore
          </button>
          <button
            type="button"
            data-testid="guard-discard-local-approve"
            onClick={() =>
              void ctx
                .approveDraftRevision("rev_draft_guard", {
                  discardUnsavedLocalChanges: true,
                })
                .then((r) =>
                  setStatusOut(
                    `reconciled:${r.ok}:${Boolean(r.reconciledAfterNetworkError)}`
                  )
                )
            }
          >
            Discard Local &amp; Approve
          </button>
        </div>
      );
    }

    render(
      <AnalysisProvider wakeupOptions={{ pollIntervalMs: 50, maxWaitMs: 5000, requestTimeoutMs: 2000 }}>
        <GuardHarness />
      </AnalysisProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("guard-open"));
    });
    await waitFor(() => {
      expect(screen.getByTestId("guard-overview")).toHaveTextContent("Server Overview v2");
    });

    // Make unsaved edit -> blocks BOTH approve and restore cleanly without calling server POST!
    fireEvent.click(screen.getByTestId("guard-edit"));
    expect(screen.getByTestId("guard-overview")).toHaveTextContent("Unsaved Local Edit");
    await act(async () => {
      fireEvent.click(screen.getByTestId("guard-approve-blocked"));
    });
    expect(screen.getByTestId("guard-outcome")).toHaveTextContent(
      "approve:UNSAVED_LOCAL_CHANGES"
    );
    expect(approveCalls).toBe(0);

    await act(async () => {
      fireEvent.click(screen.getByTestId("guard-restore-blocked"));
    });
    expect(screen.getByTestId("guard-outcome")).toHaveTextContent(
      "restore:UNSAVED_LOCAL_CHANGES"
    );
    expect(screen.getByTestId("guard-overview")).toHaveTextContent("Unsaved Local Edit");

    // Explicit discardUnsavedLocalChanges -> reloads server state, then approves; network drop reconciles committed server state cleanly!
    await act(async () => {
      fireEvent.click(screen.getByTestId("guard-discard-local-approve"));
    });
    await waitFor(() => {
      expect(screen.getByTestId("guard-outcome")).toHaveTextContent("reconciled:true:true");
    });
    expect(approveCalls).toBe(1);
    expect(screen.getByTestId("guard-overview")).toHaveTextContent(
      "Approved Feedback Overview v3"
    );
  });

  it("clears stale generatedDraft immediately on external approve (RevisionHistoryPanel), external discard (EditableBriefView draft banner), and converges on reload", async () => {
    const rev1Summary = {
      id: "rev_1",
      project_id: "proj-p3-ui",
      owner_id: "user-1",
      revision_number: 1,
      revision_kind: "initial" as const,
      status: "approved" as const,
      label: "Initial Approved Revision",
      snapshot_project_name: "Phase 3 UI Portal",
      snapshot_project_type: "Web Portal",
      snapshot_snippet: "Initial",
      snapshot_readiness_score: 70,
      snapshot_readiness_classification: "Ready for Estimation" as const,
      snapshot_unresolved_decisions: 1,
      snapshot_total_decisions: 1,
      parent_revision_id: null,
      restored_from_revision_id: null,
      base_project_version: 1,
      base_state_hash: "b".repeat(64),
      snapshot_schema_version: 1,
      snapshot_hash: "b".repeat(64),
      created_at: "2026-12-12T08:00:00Z",
      approved_at: "2026-12-12T08:00:00Z",
      approved_by: "user-1",
      discarded_at: null,
      discarded_by: null,
    };

    const baseState = {
      version: 1 as const,
      projectTitle: "Phase 3 UI Portal",
      analysis: {
        analysis_id: "proj-p3-ui",
        mode: "live_gemini" as const,
        model_used: "gemini-3.5-flash-lite",
        project_type: "Web Portal",
        original_request: "Build portal",
        project_summary: "Portal summary",
        counts: {
          confirmed_requirements: 0,
          unclear_requirements: 0,
          missing_decisions: 1,
          potential_contradictions: 0,
        },
        requirements: [],
        missing_decisions: [],
        vague_terms: [],
        contradictions: [],
        dependencies: [],
        clarification_questions: [],
        deliverables_checklist: [],
        generated_brief: {
          project_overview: "Overview v2",
          project_objectives: ["Deliver portal"],
          confirmed_requirements: [],
          confirmed_deliverables: [],
          functional_features: [],
          constraints_and_deadlines: [],
          responsibilities: [],
          outstanding_decisions: [],
          draft_acceptance_criteria_suggestions: [],
          optional_ai_suggestions: [],
          traceability_notes: [],
        },
        analysis_warnings: [],
        disclosure: "Disclosure",
      },
      clarificationResponses: {},
      decisionLedger: [],
      editableBrief: {
        project_overview: "Overview v2",
        project_objectives: ["Deliver portal"],
        confirmed_requirements: [],
        confirmed_deliverables: [],
        functional_features: [],
        constraints_and_deadlines: [],
        responsibilities: [],
        outstanding_decisions: [],
        draft_acceptance_criteria_suggestions: [],
        optional_ai_suggestions: [],
        traceability_notes: [],
      },
      checklist: [],
      updatedAt: "2026-12-13T09:00:00Z",
    };

    const makeDraftResponse = (
      id: string,
      revNum: number,
      label: string
    ): FeedbackDraftGenerateResponse => ({
      revision: {
        id,
        project_id: "proj-p3-ui",
        owner_id: "user-1",
        revision_number: revNum,
        revision_kind: "feedback_rerun",
        status: "draft",
        label,
        snapshot_project_name: "Phase 3 UI Portal",
        snapshot_project_type: "Web Portal",
        snapshot_snippet: label,
        snapshot_readiness_score: 76,
        snapshot_readiness_classification: "Ready for Estimation",
        snapshot_unresolved_decisions: 1,
        snapshot_total_decisions: 1,
        parent_revision_id: "rev_1",
        restored_from_revision_id: null,
        base_project_version: revNum === 2 ? 2 : 3,
        base_state_hash: "b".repeat(64),
        snapshot_schema_version: 1,
        snapshot_hash: (revNum === 2 ? "d" : "e").repeat(64),
        created_at: "2026-12-13T11:00:00Z",
        approved_at: null,
        approved_by: null,
        discarded_at: null,
        discarded_by: null,
        snapshot_state: {
          ...baseState,
          editableBrief: {
            ...baseState.editableBrief,
            project_overview: `Updated via ${label}`,
          },
        },
      },
      revision_summary: `Summary for ${label}`,
      applied_proposal_ids: revNum === 2 ? ["fprop_p3_1"] : ["fprop_p3_2"],
      skipped_proposals: [],
      added_requirement_ids: [],
      modified_requirement_ids: [],
      removed_requirement_ids: [],
      deliverable_changes: [],
      readiness_before: {
        overall_score: 70,
        raw_score: 70,
        classification: "Ready for Estimation",
        insufficiently_assessed: false,
        blocker_cap_applied: false,
        blocker_reasons: [],
        open_high_risks: 0,
        open_medium_risks: 0,
        open_low_risks: 0,
        unresolved_decisions_count: 1,
        confirmed_decisions_count: 0,
        dimensions: [],
        risks: [],
      },
      readiness_after: {
        overall_score: 76,
        raw_score: 76,
        classification: "Ready for Estimation",
        insufficiently_assessed: false,
        blocker_cap_applied: false,
        blocker_reasons: [],
        open_high_risks: 0,
        open_medium_risks: 0,
        open_low_risks: 0,
        unresolved_decisions_count: 1,
        confirmed_decisions_count: 0,
        dimensions: [],
        risks: [],
      },
      reapproval_decision_ids: [],
      brief_merge_conflicts: [],
      warnings: [],
    });

    const draft2Resp = makeDraftResponse("rev_ext_2", 2, "Draft #2 Ext");
    const draft3Resp = makeDraftResponse("rev_ext_3", 3, "Draft #3 Ext");

    let projectVersion = 2;
    let currentRevisionId = "rev_1";
    let currentOverview = "Overview v2";
    const revisionMap: Record<string, any> = {
      rev_1: rev1Summary,
    };

    const currentProjectPayload = (): CloudProjectRecord => ({
      id: "proj-p3-ui",
      owner_id: "user-1",
      project_name: "Phase 3 UI Portal",
      project_type: "Web Portal",
      snippet: "Overview",
      schema_version: 1,
      version: projectVersion,
      state_hash: "b".repeat(64),
      current_revision_id: currentRevisionId,
      readiness_score: 70,
      readiness_classification: "Ready for Estimation",
      unresolved_decisions: 1,
      total_decisions: 1,
      is_example: false,
      created_at: "2026-12-12T08:00:00Z",
      updated_at: "2026-12-13T10:00:00Z",
      state: {
        ...baseState,
        editableBrief: {
          ...baseState.editableBrief,
          project_overview: currentOverview,
        },
      },
    });

    const makeCompareFor = (revId: string): RevisionCompareResponse => {
      const revObj = revisionMap[revId] ?? draft2Resp.revision;
      return {
        project_id: "proj-p3-ui",
        current_revision_id: currentRevisionId,
        current_project_version: projectVersion,
        current_state_hash: "b".repeat(64),
        revision: revObj,
        baseline_source: "revision_baseline",
        baseline_available: true,
        baseline_exact: true,
        baseline_unavailable_reason: null,
        baseline_project_metadata: {
          project_name: "Phase 3 UI Portal",
          project_type: "Web Portal",
          snippet: "Overview",
          schema_version: 1,
          version: 2,
          state_hash: "b".repeat(64),
          current_revision_id: "rev_1",
          readiness_score: 70,
          readiness_classification: "Ready for Estimation",
          unresolved_decisions: 1,
          total_decisions: 1,
          is_example: false,
        },
        baseline_state: baseState,
        review_metadata: {
          batch_id: "fbat_p3_1",
          revision_summary: revObj.label,
          applied_proposal_ids: revId === "rev_ext_2" ? ["fprop_p3_1"] : ["fprop_p3_2"],
          skipped_proposals: [],
          skipped_operations: [],
          reapproval_decision_ids: [],
          deliverable_changes: [],
          warnings: [],
          source_snapshot_warnings: [],
          readiness_before: draft2Resp.readiness_before,
          readiness_after: draft2Resp.readiness_after,
          stale_batch_rebase_used: false,
        },
        applied_lineage_proposal_ids: revId === "rev_ext_2" ? ["fprop_p3_1"] : ["fprop_p3_2"],
        applied_proposals: [PROPOSALS[0]],
        skipped_proposals: [],
        source_responses: [],
        review_links: [],
        is_stale_draft: false,
        stale_reasons: [],
        lineage_mismatch_warning: null,
      };
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({
            status: "ok",
            service: "BriefReady API",
            version: "0.2.0",
            app_env: "development",
            gemini_configured: true,
            gemini_model: "gemini-3.5-flash-lite",
            turnstile_enabled: false,
            turnstile_ready: true,
            config_message: null,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/ready")) {
        return new Response(
          JSON.stringify({
            status: "ready",
            ready: true,
            checks: { gemini: true, quota_store: true },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/projects") && method === "GET") {
        return new Response(JSON.stringify({ projects: [currentProjectPayload()] }), { status: 200 });
      }
      if (url.endsWith("/api/projects/proj-p3-ui") && method === "GET") {
        return new Response(JSON.stringify(currentProjectPayload()), { status: 200 });
      }
      if (url.endsWith("/api/projects/proj-p3-ui/review-links") && method === "GET") {
        return new Response(JSON.stringify({ project_id: "proj-p3-ui", review_links: SAMPLE_LINKS }), { status: 200 });
      }
      if (url.endsWith("/api/projects/proj-p3-ui/review-links/preview") && method === "POST") {
        return new Response(
          JSON.stringify({
            project_title: "Phase 3 UI Portal",
            project_type: "Web Portal",
            requirements_count: 0,
            deliverables_count: 0,
            decisions_count: 0,
            snapshot_payload: SAMPLE_LINKS[0].snapshot_payload,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/projects/proj-p3-ui/revisions") && method === "GET") {
        const list = Object.values(revisionMap).sort((a, b) => b.revision_number - a.revision_number);
        return new Response(
          JSON.stringify({
            project_id: "proj-p3-ui",
            current_revision_id: currentRevisionId,
            current_project_version: projectVersion,
            revisions: list,
          }),
          { status: 200 }
        );
      }
      const compareMatch = url.match(/\/revisions\/([^/]+)\/compare$/);
      if (compareMatch && method === "GET") {
        return new Response(JSON.stringify(makeCompareFor(compareMatch[1])), { status: 200 });
      }
      const approveMatch = url.match(/\/revisions\/([^/]+)\/approve$/);
      if (approveMatch && method === "POST") {
        const id = approveMatch[1];
        revisionMap[id] = {
          ...revisionMap[id],
          status: "approved",
          approved_at: "2026-12-13T11:30:00Z",
          approved_by: "user-1",
        };
        currentRevisionId = id;
        projectVersion += 1;
        currentOverview = `Updated via ${revisionMap[id].label}`;
        return new Response(
          JSON.stringify({
            project: currentProjectPayload(),
            revision: revisionMap[id],
          }),
          { status: 200 }
        );
      }
      const discardMatch = url.match(/\/revisions\/([^/]+)\/discard$/);
      if (discardMatch && method === "POST") {
        const id = discardMatch[1];
        revisionMap[id] = {
          ...revisionMap[id],
          status: "discarded",
          discarded_at: "2026-12-13T11:45:00Z",
          discarded_by: "user-1",
        };
        return new Response(
          JSON.stringify({ revision: revisionMap[id] }),
          { status: 200 }
        );
      }
      if (url.endsWith("/feedback/batches") && method === "GET") {
        return new Response(JSON.stringify({ project_id: "proj-p3-ui", batches: [BATCH] }), { status: 200 });
      }
      if (url.endsWith("/feedback/batches/fbat_p3_1") && method === "GET") {
        const incorporatedRev2 = revisionMap.rev_ext_2?.status === "approved" ? "rev_ext_2" : null;
        const props = PROPOSALS.map((p) =>
          p.id === "fprop_p3_1" ? { ...p, incorporated_revision_id: incorporatedRev2 } : p
        );
        return new Response(JSON.stringify({ batch: BATCH, source_responses: [], proposals: props }), { status: 200 });
      }
      if (url.endsWith("/feedback/batches/fbat_p3_1/generate-draft") && method === "POST") {
        if (!revisionMap.rev_ext_2) {
          revisionMap.rev_ext_2 = draft2Resp.revision;
          return new Response(JSON.stringify(draft2Resp), { status: 201 });
        }
        revisionMap.rev_ext_3 = draft3Resp.revision;
        return new Response(JSON.stringify(draft3Resp), { status: 201 });
      }
      return new Response("Not Found", { status: 404 });
    });

    function IntegratedBriefHarness() {
      const ctx = useAnalysis();
      return (
        <div>
          <button
            type="button"
            data-testid="ext-sync-open-btn"
            onClick={() => void ctx.openCloudProject("proj-p3-ui")}
          >
            Open Project
          </button>
          {ctx.analysis && <EditableBriefView />}
        </div>
      );
    }

    const firstRender = render(
      <AnalysisProvider wakeupOptions={{ pollIntervalMs: 50, maxWaitMs: 5000, requestTimeoutMs: 2000 }}>
        <IntegratedBriefHarness />
      </AnalysisProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("ext-sync-open-btn"));
    });
    await waitFor(() => {
      expect(screen.getByTestId("share-for-review-btn")).toBeInTheDocument();
    });

    // Open ClientReviewSharePanel -> embeds ClientFeedbackIntelligencePanel
    fireEvent.click(screen.getByTestId("share-for-review-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("generate-feedback-draft-btn")).toBeInTheDocument();
    });

    // Generate Draft #2 in feedback panel
    fireEvent.click(screen.getByTestId("feedback-draft-privacy-checkbox"));
    fireEvent.click(screen.getByTestId("generate-feedback-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-generated-draft-preview")).toBeInTheDocument();
    });
    expect(screen.getByTestId("feedback-generated-draft-preview")).toHaveTextContent("Draft Rev #2");

    // Test A: Approve externally via RevisionHistoryPanel -> pending preview card vanishes immediately without reload
    fireEvent.click(screen.getByTestId("toggle-revisions-panel-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("approve-revision-2-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("approve-revision-2-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("feedback-generated-draft-preview")).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId("open-draft-workspace-banner")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("proposal-incorporated-badge-fprop_p3_1")).toBeInTheDocument();
    });

    // Generate Draft #3 in feedback panel -> banner appears too
    fireEvent.click(screen.getByTestId("generate-feedback-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-generated-draft-preview")).toHaveTextContent("Draft Rev #3");
    });
    await waitFor(() => {
      expect(screen.getByTestId("banner-review-open-draft-btn")).toBeInTheDocument();
    });

    // Test B: Discard externally via EditableBriefView draft banner dialog -> pending preview card vanishes immediately
    fireEvent.click(screen.getByTestId("banner-review-open-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("compare-discard-draft-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("compare-discard-draft-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("feedback-generated-draft-preview")).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId("open-draft-workspace-banner")).not.toBeInTheDocument();

    // Test E: Simulate navigation / browser reload -> converges cleanly on DB state with no resurrected draft
    firstRender.unmount();
    render(
      <AnalysisProvider wakeupOptions={{ pollIntervalMs: 50, maxWaitMs: 5000, requestTimeoutMs: 2000 }}>
        <IntegratedBriefHarness />
      </AnalysisProvider>
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("ext-sync-open-btn"));
    });
    await waitFor(() => {
      expect(screen.getByTestId("share-for-review-btn")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("open-draft-workspace-banner")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("share-for-review-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-proposal-fprop_p3_2")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("feedback-generated-draft-preview")).not.toBeInTheDocument();
  });

  it("prevents resurrecting already-approved generatedDraft on hydration and shields newer drafts from out-of-order async compare responses", async () => {
    const buildStandaloneDraft = (id: string, num: number, label: string): FeedbackDraftGenerateResponse => ({
      revision: {
        id,
        project_id: "proj-p3-ui",
        owner_id: "user-1",
        revision_number: num,
        revision_kind: "feedback_rerun",
        status: "draft",
        label,
        snapshot_project_name: "Portal",
        snapshot_project_type: "Web",
        snapshot_snippet: label,
        snapshot_readiness_score: 75,
        snapshot_readiness_classification: "Ready for Estimation",
        snapshot_unresolved_decisions: 0,
        snapshot_total_decisions: 1,
        parent_revision_id: "rev_1",
        restored_from_revision_id: null,
        base_project_version: 2,
        base_state_hash: "c".repeat(64),
        snapshot_schema_version: 1,
        snapshot_hash: (num === 2 ? "d" : "e").repeat(64),
        created_at: "2026-12-13T11:00:00Z",
        approved_at: null,
        approved_by: null,
        discarded_at: null,
        discarded_by: null,
        snapshot_state: {
          version: 1,
          projectTitle: "Portal",
          analysis: {
            analysis_id: "proj-p3-ui",
            mode: "live_gemini",
            model_used: "gemini-3.5-flash-lite",
            project_type: "Web",
            original_request: "Req",
            project_summary: "Sum",
            counts: {
              confirmed_requirements: 0,
              unclear_requirements: 0,
              missing_decisions: 0,
              potential_contradictions: 0,
            },
            requirements: [],
            missing_decisions: [],
            vague_terms: [],
            contradictions: [],
            dependencies: [],
            clarification_questions: [],
            deliverables_checklist: [],
            generated_brief: {
              project_overview: "Overview",
              project_objectives: [],
              confirmed_requirements: [],
              confirmed_deliverables: [],
              functional_features: [],
              constraints_and_deadlines: [],
              responsibilities: [],
              outstanding_decisions: [],
              draft_acceptance_criteria_suggestions: [],
              optional_ai_suggestions: [],
              traceability_notes: [],
            },
            analysis_warnings: [],
            disclosure: "Disc",
          },
          clarificationResponses: {},
          decisionLedger: [],
          editableBrief: null,
          checklist: [],
          updatedAt: "2026-12-13T11:00:00Z",
        },
      },
      revision_summary: `Summary for ${label}`,
      applied_proposal_ids: ["fprop_p3_1"],
      skipped_proposals: [],
      added_requirement_ids: [],
      modified_requirement_ids: [],
      removed_requirement_ids: [],
      deliverable_changes: [],
      readiness_before: {
        overall_score: 70,
        raw_score: 70,
        classification: "Ready for Estimation",
        insufficiently_assessed: false,
        blocker_cap_applied: false,
        blocker_reasons: [],
        open_high_risks: 0,
        open_medium_risks: 0,
        open_low_risks: 0,
        unresolved_decisions_count: 0,
        confirmed_decisions_count: 0,
        dimensions: [],
        risks: [],
      },
      readiness_after: {
        overall_score: 75,
        raw_score: 75,
        classification: "Ready for Estimation",
        insufficiently_assessed: false,
        blocker_cap_applied: false,
        blocker_reasons: [],
        open_high_risks: 0,
        open_medium_risks: 0,
        open_low_risks: 0,
        unresolved_decisions_count: 0,
        confirmed_decisions_count: 0,
        dimensions: [],
        risks: [],
      },
      reapproval_decision_ids: [],
      brief_merge_conflicts: [],
      warnings: [],
    });

    const oldDraft = buildStandaloneDraft("rev_race_old", 2, "Old Race Draft");
    const newDraft = buildStandaloneDraft("rev_race_new", 3, "New Race Draft");

    let resolveOldCompare!: (res: Response) => void;
    const oldComparePromise = new Promise<Response>((resolve) => {
      resolveOldCompare = resolve;
    });
    let draftCallCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith("/feedback/batches")) {
        return new Response(JSON.stringify({ project_id: "proj-p3-ui", batches: [BATCH] }), { status: 200 });
      }
      if (url.endsWith("/feedback/batches/fbat_p3_1")) {
        return new Response(JSON.stringify({ batch: BATCH, source_responses: [], proposals: PROPOSALS }), { status: 200 });
      }
      if (url.endsWith("/feedback/batches/fbat_p3_1/generate-draft") && method === "POST") {
        draftCallCount += 1;
        return new Response(
          JSON.stringify(draftCallCount === 1 ? oldDraft : newDraft),
          { status: 201 }
        );
      }
      if (url.endsWith("/revisions/rev_race_old/compare") && method === "GET") {
        return oldComparePromise;
      }
      if (url.endsWith("/revisions/rev_race_new/compare") && method === "GET") {
        const statusVal = newCompareAsApproved ? "approved" : "draft";
        return new Response(
          JSON.stringify({
            project_id: "proj-p3-ui",
            revision: { ...newDraft.revision, status: statusVal },
            baseline_source: "revision_baseline",
            baseline_available: false,
            baseline_revision: null,
            baseline_project_metadata: null,
            baseline_state: null,
            review_metadata: {
              batch_id: "fbat_p3_1",
              revision_summary: "New Race Draft",
              applied_proposal_ids: ["fprop_p3_1"],
              skipped_proposals: [],
              skipped_operations: [],
              reapproval_decision_ids: [],
              deliverable_changes: [],
              warnings: [],
              source_snapshot_warnings: [],
              readiness_before: newDraft.readiness_before,
              readiness_after: newDraft.readiness_after,
              stale_batch_rebase_used: false,
            },
            applied_lineage_proposal_ids: ["fprop_p3_1"],
            applied_proposals: [PROPOSALS[0]],
            skipped_proposals: [],
            source_responses: [],
            review_links: [],
            is_stale_draft: false,
            stale_reasons: [],
            lineage_mismatch_warning: null,
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    let newCompareAsApproved = false;
    const { rerender } = render(
      <ClientFeedbackIntelligencePanel
        projectId="proj-p3-ui"
        accessToken="tok"
        isBackendReady={true}
        turnstileEnabled={false}
        reviewLinks={SAMPLE_LINKS}
        loadingLinks={false}
        projectVersion={2}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId("feedback-draft-privacy-checkbox")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("feedback-draft-privacy-checkbox"));

    // 1. Generate old draft -> starts in-flight compare for rev_race_old
    fireEvent.click(screen.getByTestId("generate-feedback-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-generated-draft-preview")).toHaveTextContent("Old Race Draft");
    });

    // 2. Test D: While rev_race_old compare is still pending, generate newer draft rev_race_new
    fireEvent.click(screen.getByTestId("generate-feedback-draft-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-generated-draft-preview")).toHaveTextContent("New Race Draft");
    });

    // Late arrival of older compare response saying rev_race_old is discarded MUST NOT clear rev_race_new!
    await act(async () => {
      resolveOldCompare(
        new Response(
          JSON.stringify({
            project_id: "proj-p3-ui",
            revision: { ...oldDraft.revision, status: "discarded" },
            baseline_source: "revision_baseline",
            baseline_available: false,
            baseline_revision: null,
            baseline_project_metadata: null,
            baseline_state: null,
            review_metadata: {
              batch_id: "fbat_p3_1",
              revision_summary: "Old Race Draft",
              applied_proposal_ids: ["fprop_p3_1"],
              skipped_proposals: [],
              skipped_operations: [],
              reapproval_decision_ids: [],
              deliverable_changes: [],
              warnings: [],
              source_snapshot_warnings: [],
              readiness_before: oldDraft.readiness_before,
              readiness_after: oldDraft.readiness_after,
              stale_batch_rebase_used: false,
            },
            applied_lineage_proposal_ids: ["fprop_p3_1"],
            applied_proposals: [PROPOSALS[0]],
            skipped_proposals: [],
            source_responses: [],
            review_links: [],
            is_stale_draft: false,
            stale_reasons: [],
            lineage_mismatch_warning: null,
          }),
          { status: 200 }
        )
      );
    });
    expect(screen.getByTestId("feedback-generated-draft-preview")).toHaveTextContent("New Race Draft");

    // 3. Test C: Re-hydrating when server returns status="approved" clears generatedDraft and cannot resurrect it
    newCompareAsApproved = true;
    rerender(
      <ClientFeedbackIntelligencePanel
        projectId="proj-p3-ui"
        accessToken="tok"
        isBackendReady={true}
        turnstileEnabled={false}
        reviewLinks={SAMPLE_LINKS}
        loadingLinks={false}
        projectVersion={3}
      />
    );
    // Toggle readiness off -> on to trigger fresh authoritative hydration check
    rerender(
      <ClientFeedbackIntelligencePanel
        projectId="proj-p3-ui"
        accessToken="tok"
        isBackendReady={false}
        turnstileEnabled={false}
        reviewLinks={SAMPLE_LINKS}
        loadingLinks={false}
        projectVersion={3}
      />
    );
    rerender(
      <ClientFeedbackIntelligencePanel
        projectId="proj-p3-ui"
        accessToken="tok"
        isBackendReady={true}
        turnstileEnabled={false}
        reviewLinks={SAMPLE_LINKS}
        loadingLinks={false}
        projectVersion={3}
      />
    );
    await waitFor(() => {
      expect(screen.queryByTestId("feedback-generated-draft-preview")).not.toBeInTheDocument();
    });
  });
});
