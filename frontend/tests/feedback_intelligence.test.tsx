import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

import { ClientFeedbackIntelligencePanel } from "@/components/brief/ClientFeedbackIntelligencePanel";
import type {
  FeedbackBatchDetailResponse,
  FeedbackBatchSummary,
  FeedbackProposalRecord,
  OwnerReviewLinkRecord,
} from "@/types/analysis";

const PROJECT_ID = "proj-fb-ui-1";
const SNAP_HASH = "a".repeat(64);
const BASE_HASH = "b".repeat(64);

function makeReviewLinks(): OwnerReviewLinkRecord[] {
  return [
    {
      id: "crl_1",
      project_id: PROJECT_ID,
      snapshot_version: 2,
      snapshot_hash: SNAP_HASH,
      snapshot_is_latest: true,
      status: "changes_requested",
      effective_status: "changes_requested",
      expires_at: "2026-12-30T10:00:00Z",
      revoked_at: null,
      replaced_by_id: null,
      latest_response_at: "2026-12-13T10:05:00Z",
      created_at: "2026-12-13T10:00:00Z",
      updated_at: "2026-12-13T10:05:00Z",
      snapshot_payload: {
        project_title: "Client Portal",
        project_type: "Web Portal",
        review_instructions: "",
        project_overview: "Overview",
        project_objectives: [],
        requirements: [],
        deliverables: [],
        decisions_for_review: [],
        constraints_and_deadlines: [],
        responsibilities: [],
      },
      responses: [
        {
          id: "crr_1",
          review_link_id: "crl_1",
          snapshot_hash: SNAP_HASH,
          response_type: "request_changes",
          client_display_name: "Maya Lin",
          comment: "Please add multi-currency invoicing and extend deadline to June 1.",
          target_item_type: "overall",
          target_item_id: null,
          applied_to_ledger: false,
          applied_at: null,
          created_at: "2026-12-13T10:05:00Z",
        },
        {
          id: "crr_2",
          review_link_id: "crl_1",
          snapshot_hash: SNAP_HASH,
          response_type: "comment",
          client_display_name: "Maya Lin",
          comment: "Keep the existing dashboard charts unchanged.",
          target_item_type: "overall",
          target_item_id: null,
          applied_to_ledger: false,
          applied_at: null,
          created_at: "2026-12-13T10:06:00Z",
        },
      ],
    },
  ];
}

function makeProposal(overrides: Partial<FeedbackProposalRecord>): FeedbackProposalRecord {
  return {
    id: "fprop_1",
    project_id: PROJECT_ID,
    owner_id: "11111111-1111-4111-8111-111111111111",
    batch_id: "fbat_1",
    source_response_id: "crr_1",
    source_review_link_id: "crl_1",
    source_snapshot_hash: SNAP_HASH,
    verbatim_quote: "add multi-currency invoicing",
    quote_verified: true,
    verification_failure_reason: "",
    proposal_type: "add_requirement",
    target_entity_id: null,
    proposed_title: "Support multi-currency invoicing",
    proposed_description: "Enable invoicing in USD and EUR.",
    rationale: "Requested explicitly by Maya.",
    impact_summary: "Adds currency formatter and billing rules.",
    owner_status: "pending",
    owner_edited_title: null,
    owner_edited_description: null,
    owner_confirmation_note: "",
    linked_decision_id: null,
    created_at: "2026-12-13T10:10:00Z",
    updated_at: "2026-12-13T10:10:00Z",
    source_comment: "Please add multi-currency invoicing and extend deadline to June 1.",
    source_client_display_name: "Maya Lin",
    source_response_type: "request_changes",
    source_target_item_type: "overall",
    source_target_item_id: null,
    source_created_at: "2026-12-13T10:05:00Z",
    ...overrides,
  };
}

describe("ClientFeedbackIntelligencePanel", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads empty state cleanly without automatic Gemini requests and recovers from failed batch load on Retry", async () => {
    let batchFetchAttempts = 0;
    const analyzeRequests: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith(`/api/projects/${PROJECT_ID}/feedback/analyze`) && method === "POST") {
        analyzeRequests.push(url);
      }
      if (url.endsWith(`/api/projects/${PROJECT_ID}/feedback/batches`)) {
        batchFetchAttempts += 1;
        if (batchFetchAttempts === 1) {
          return new Response(
            JSON.stringify({ detail: { message: "Temporary batch load error" } }),
            { status: 503 }
          );
        }
        return new Response(JSON.stringify({ project_id: PROJECT_ID, batches: [] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(
      <ClientFeedbackIntelligencePanel
        projectId={PROJECT_ID}
        accessToken="jwt-alice"
        isBackendReady={true}
        turnstileEnabled={false}
        reviewLinks={[]}
        loadingLinks={false}
      />
    );

    expect(screen.getByTestId("no-feedback-submissions-state")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("feedback-batches-error")).toHaveTextContent(
        /Temporary batch load error/i
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /^Retry$/i }));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-batches-empty")).toBeInTheDocument();
    });
    expect(analyzeRequests).toHaveLength(0);
  });

  it("selects feedback, requires privacy disclosure, explicitly triggers Gemini once, verifies provenance, triages accept/edit/reject, and reopens batches", async () => {
    const p1 = makeProposal({ id: "fprop_1" });
    const p2 = makeProposal({
      id: "fprop_2",
      proposal_type: "modify_constraint",
      verbatim_quote: "extend deadline to June 1",
      proposed_title: "Extend schedule deadline to June 1",
      proposed_description: "Update target launch window.",
    });
    const p3Unverified = makeProposal({
      id: "fprop_3",
      quote_verified: false,
      verbatim_quote: "hallucinated mobile app",
      verification_failure_reason:
        "Proposed quotation was not found verbatim in the client comment.",
      proposed_title: "Invented native app requirement",
    });
    const oldBatchProposal = makeProposal({
      id: "fprop_old",
      batch_id: "fbat_old",
      source_response_id: "crr_2",
      verbatim_quote: "dashboard charts unchanged",
      proposed_title: "Preserve existing dashboard charts",
      source_comment: "Keep the existing dashboard charts unchanged.",
      owner_status: "accepted",
    });

    const batchNew: FeedbackBatchSummary = {
      id: "fbat_1",
      project_id: PROJECT_ID,
      owner_id: "11111111-1111-4111-8111-111111111111",
      base_revision_id: "rev_1",
      base_project_version: 2,
      base_state_hash: BASE_HASH,
      model_name: "gemini-3.5-flash-lite",
      status: "completed",
      response_ids: ["crr_1"],
      proposal_count: 3,
      verified_count: 2,
      pending_count: 3,
      accepted_count: 0,
      edited_count: 0,
      rejected_count: 0,
      created_at: "2026-12-13T10:10:00Z",
    };

    const batchOld: FeedbackBatchSummary = {
      id: "fbat_old",
      project_id: PROJECT_ID,
      owner_id: "11111111-1111-4111-8111-111111111111",
      base_revision_id: "rev_1",
      base_project_version: 1,
      base_state_hash: BASE_HASH,
      model_name: "gemini-3.5-flash-lite",
      status: "completed",
      response_ids: ["crr_2"],
      proposal_count: 1,
      verified_count: 1,
      pending_count: 0,
      accepted_count: 1,
      edited_count: 0,
      rejected_count: 0,
      created_at: "2026-12-12T10:00:00Z",
    };

    let storedBatches: FeedbackBatchSummary[] = [batchOld];
    const proposalState = new Map<string, FeedbackProposalRecord>([
      [p1.id, p1],
      [p2.id, p2],
      [p3Unverified.id, p3Unverified],
      [oldBatchProposal.id, oldBatchProposal],
    ]);
    let analyzeCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.endsWith(`/api/projects/${PROJECT_ID}/feedback/batches`) && method === "GET") {
        return new Response(
          JSON.stringify({ project_id: PROJECT_ID, batches: storedBatches }),
          { status: 200 }
        );
      }
      if (url.endsWith(`/api/projects/${PROJECT_ID}/feedback/batches/fbat_old`) && method === "GET") {
        const detail: FeedbackBatchDetailResponse = {
          batch: batchOld,
          source_responses: [],
          proposals: [proposalState.get("fprop_old")!],
        };
        return new Response(JSON.stringify(detail), { status: 200 });
      }
      if (url.endsWith(`/api/projects/${PROJECT_ID}/feedback/batches/fbat_1`) && method === "GET") {
        const detail: FeedbackBatchDetailResponse = {
          batch: batchNew,
          source_responses: [],
          proposals: [
            proposalState.get("fprop_1")!,
            proposalState.get("fprop_2")!,
            proposalState.get("fprop_3")!,
          ],
        };
        return new Response(JSON.stringify(detail), { status: 200 });
      }
      if (url.endsWith(`/api/projects/${PROJECT_ID}/feedback/analyze`) && method === "POST") {
        analyzeCalls += 1;
        const body = JSON.parse(String(init?.body || "{}"));
        expect(body.response_ids).toEqual(["crr_1"]);
        expect(body.privacy_acknowledged).toBe(true);
        storedBatches = [batchNew, batchOld];
        return new Response(
          JSON.stringify({
            batch: batchNew,
            proposals: [p1, p2, p3Unverified],
            rejected_ungrounded_count: 0,
          }),
          { status: 201 }
        );
      }
      const patchMatch = url.match(/\/feedback\/proposals\/([^/]+)$/);
      if (patchMatch && method === "PATCH") {
        const propId = patchMatch[1];
        const existing = proposalState.get(propId)!;
        const body = JSON.parse(String(init?.body || "{}"));
        const updated: FeedbackProposalRecord = {
          ...existing,
          owner_status: body.status,
          owner_edited_title: body.status === "edited" ? body.edited_title : null,
          owner_edited_description:
            body.status === "edited" ? body.edited_description : null,
          owner_confirmation_note: body.confirmation_note ?? "",
        };
        proposalState.set(propId, updated);
        return new Response(JSON.stringify({ proposal: updated }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(
      <ClientFeedbackIntelligencePanel
        projectId={PROJECT_ID}
        accessToken="jwt-alice"
        isBackendReady={true}
        turnstileEnabled={false}
        reviewLinks={makeReviewLinks()}
        loadingLinks={false}
      />
    );

    // Wait for initial batch history load (fbat_old) with zero analyze calls
    await waitFor(() => {
      expect(screen.getByTestId("feedback-proposal-fprop_old")).toBeInTheDocument();
    });
    expect(analyzeCalls).toBe(0);

    // Select crr_1, confirm disabled until privacy checkbox is checked
    const analyzeBtn = screen.getByTestId("analyse-feedback-btn");
    expect(analyzeBtn).toBeDisabled();
    fireEvent.click(screen.getByTestId("select-feedback-response-crr_1"));
    expect(analyzeBtn).toBeDisabled();
    fireEvent.click(screen.getByTestId("feedback-privacy-checkbox"));
    expect(analyzeBtn).toBeEnabled();

    fireEvent.click(analyzeBtn);

    await waitFor(() => {
      expect(screen.getByTestId("feedback-proposal-fprop_1")).toBeInTheDocument();
    });
    expect(analyzeCalls).toBe(1);

    // Verify side-by-side original comment & verification status
    expect(screen.getByTestId("proposal-source-comment-fprop_1")).toHaveTextContent(
      /Please add multi-currency invoicing and extend deadline to June 1\./i
    );
    expect(screen.getByTestId("proposal-verified-badge-fprop_1")).toBeInTheDocument();
    expect(screen.getByTestId("proposal-unverified-badge-fprop_3")).toBeInTheDocument();
    expect(screen.getByTestId("accept-proposal-fprop_3")).toBeDisabled();
    expect(screen.getByTestId("edit-proposal-fprop_3")).toBeDisabled();

    // Triage: Accept fprop_1, Edit fprop_2, Reject fprop_3
    fireEvent.click(screen.getByTestId("accept-proposal-fprop_1"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-proposal-fprop_1")).toHaveTextContent(/Accepted/i);
    });

    fireEvent.click(screen.getByTestId("edit-proposal-fprop_2"));
    fireEvent.change(screen.getByTestId("edit-proposal-title-fprop_2"), {
      target: { value: "Move project delivery target to June 1" },
    });
    fireEvent.click(screen.getByTestId("save-edit-proposal-fprop_2"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-proposal-fprop_2")).toHaveTextContent(
        /Move project delivery target to June 1/i
      );
    });

    fireEvent.click(screen.getByTestId("reject-proposal-fprop_3"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-proposal-fprop_3")).toHaveTextContent(/Rejected/i);
    });

    // Reopen historical batch cleanly (zero extra analyze calls)
    fireEvent.click(screen.getByTestId("feedback-batch-fbat_old"));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-proposal-fprop_old")).toBeInTheDocument();
    });
    expect(analyzeCalls).toBe(1);
  });
});
