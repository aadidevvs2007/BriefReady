import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AnalysisProvider } from "@/contexts/AnalysisContext";
import { RiskReadinessView } from "@/components/readiness/RiskReadinessView";
import { DecisionLedgerView } from "@/components/ledger/DecisionLedgerView";
import { EditableBriefView } from "@/components/brief/EditableBriefView";
import {
  buildProjectTraceabilityGraph,
  calculateEffortImpact,
  normalizeEstimatedHours,
  simulateScopeChange,
} from "@/lib/traceability";
import { applyDecisionEntryUpdate } from "@/lib/decisionLedger";
import {
  buildProjectBackupPayload,
  validateProjectBackupText,
} from "@/lib/projectBackup";
import { loadPersistedProject, savePersistedProject } from "@/lib/persistence";
import type {
  AnalysisResponse,
  DecisionLedgerEntry,
  DeliverableChecklistItem,
  PersistedProjectState,
  UserTraceabilityLink,
} from "@/types/analysis";

function makeHealthOk() {
  return new Response(
    JSON.stringify({
      status: "ok",
      service: "BriefReady API",
      version: "0.2.0",
      gemini_configured: true,
      gemini_model: "gemini-3.5-flash-lite",
      config_message: null,
    }),
    { status: 200 }
  );
}

function makeReadyOk() {
  return new Response(
    JSON.stringify({
      ready: true,
      app_env: "test",
      checks: { gemini_configured: true, redis_reachable: null },
      issues: [],
    }),
    { status: 200 }
  );
}

function buildRichAnalysis(id = "anl_trace_01"): AnalysisResponse {
  return {
    analysis_id: id,
    mode: "sample_demo",
    model_used: "sample-demo-deterministic",
    original_request:
      "Build online booking with Stripe deposit payments and mobile sync. Launch target ASAP.",
    project_type: "Web Portal",
    project_summary: "Online booking portal with Stripe and mobile sync.",
    counts: {
      confirmed_requirements: 2,
      unclear_requirements: 1,
      missing_decisions: 1,
      potential_contradictions: 0,
    },
    requirements: [
      {
        id: "REQ-001",
        title: "Stripe Deposit Checkout",
        description: "Accept booking deposits via Stripe.",
        category: "functional",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        evidence_quote: "Stripe deposit payments",
        evidence_matches: [
          { start: 26, end: 49, matched_text: "Stripe deposit payments" },
        ],
        evidence_verified: true,
        verification_note: null,
        explanation: "Explicitly stated.",
        priority: "HIGH",
        manually_reviewed: false,
      },
      {
        id: "REQ-002",
        title: "Mobile Appointment Sync",
        description: "Sync appointment updates cleanly on mobile.",
        category: "functional",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        evidence_quote: "mobile sync",
        evidence_matches: [
          { start: 54, end: 65, matched_text: "mobile sync" },
        ],
        evidence_verified: true,
        verification_note: null,
        explanation: "Explicitly requested.",
        priority: "MEDIUM",
        manually_reviewed: false,
      },
      {
        id: "REQ-003",
        title: "Standalone Unlinked Branding Requirement",
        description: "Apply clean styling across static pages.",
        category: "design",
        status: "UNCLEAR",
        proposed_status: "UNCLEAR",
        evidence_quote: null,
        evidence_matches: [],
        evidence_verified: false,
        verification_note: null,
        explanation: "No explicit brand colors supplied.",
        priority: "LOW",
        manually_reviewed: false,
      },
    ],
    missing_decisions: [
      {
        id: "MIS-001",
        title: "Refund & Cancellation Policy",
        category: "Payments",
        reason: "Stripe deposit refund notice window unstated.",
        priority: "HIGH",
        priority_reason: "Governs Stripe settlement rules.",
        suggested_question: "What cancellation notice applies to deposits?",
        related_requirement_ids: ["REQ-001"],
      },
    ],
    vague_terms: [],
    contradictions: [],
    dependencies: [
      {
        id: "DEP-001",
        source_id: "REQ-001",
        source_label: "Stripe Deposit Checkout",
        target_id: "REQ-002",
        target_label: "Mobile Appointment Sync",
        relationship: "payment_receipt_triggers_sync",
        impact_explanation: "Booking confirmation pushes receipt to mobile sync.",
      },
      {
        id: "DEP-CYCLE",
        source_id: "REQ-002",
        source_label: "Mobile Appointment Sync",
        target_id: "REQ-001",
        target_label: "Stripe Deposit Checkout",
        relationship: "reconciles_payment_status",
        impact_explanation: "Intentional cycle edge to verify BFS termination.",
      },
      {
        id: "DEP-DANGLING",
        source_id: "REQ-001",
        source_label: "Stripe Deposit Checkout",
        target_id: "REQ-MISSING-999",
        target_label: "Missing Target",
        relationship: "depends_on",
        impact_explanation: "Dangling reference edge test.",
      },
    ],
    clarification_questions: [
      {
        id: "CLQ-001",
        question: "What cancellation notice applies to deposits?",
        reason: "Stripe refund rules",
        priority: "HIGH",
        related_decision_id: "MIS-001",
        related_requirement_ids: ["REQ-001"],
        suggested_options: ["24-hour notice"],
      },
    ],
    deliverables_checklist: [
      {
        id: "DEL-001",
        title: "Stripe Deposit Flow",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-001",
        completed: false,
        estimated_hours: 12,
      },
      {
        id: "DEL-002",
        title: "Mobile Sync Worker",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-002",
        completed: false,
        estimated_hours: 8,
      },
      {
        id: "DEL-UNLINKED",
        title: "Legacy CSV Migration Script",
        confirmed: true,
        status_label: "User-added",
        source_requirement_id: null,
        completed: false,
        estimated_hours: null,
      },
      {
        id: "DEL-SUGGESTED",
        title: "Refund & Cancellation Policy: (To be confirmed)",
        confirmed: false,
        status_label: "To be confirmed",
        source_requirement_id: null,
        completed: false,
        estimated_hours: null,
      },
    ],
    generated_brief: {
      project_overview: "Booking portal with Stripe deposits.",
      project_objectives: ["Accept Stripe booking deposits"],
      confirmed_requirements: ["REQ-001: Stripe Deposit Checkout"],
      confirmed_deliverables: ["Stripe Deposit Flow"],
      functional_features: ["Mobile Sync"],
      constraints_and_deadlines: [],
      responsibilities: [],
      outstanding_decisions: ["Confirm refund policy"],
      draft_acceptance_criteria_suggestions: [],
      optional_ai_suggestions: [],
      traceability_notes: [],
    },
    analysis_warnings: [],
    disclosure: "Sample fixture",
  };
}

function buildDecisions(projectId = "anl_trace_01"): DecisionLedgerEntry[] {
  return [
    {
      id: "DEC-001",
      projectId,
      title: "Refund & Cancellation Policy",
      category: "Payments",
      impact: "HIGH",
      status: "Confirmed",
      whyItMatters: "Governs Stripe refund webhook logic.",
      evidenceQuote: "Stripe deposit payments",
      evidenceVerified: true,
      linkedRequirementIds: ["REQ-001"],
      linkedQuestionId: "CLQ-001",
      linkedMissingDecisionId: "MIS-001",
      linkedContradictionId: null,
      clarificationQuestion: "What cancellation notice applies?",
      clientResponse: "24-hour refund window approved by clinic lead.",
      decisionSummary: "Confirmed: 24-hour refund window approved by clinic lead.",
      owner: "Clinic PO",
      notes: "",
      aiSuggestedOptions: ["24-hour notice"],
      createdAt: "2026-04-02T10:00:00Z",
      updatedAt: "2026-04-02T10:05:00Z",
      confirmedAt: "2026-04-02T10:05:00Z",
      history: [],
    },
  ];
}

describe("Improvement 2: Requirement Traceability & Scope Change Impact Analysis", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        if (url.endsWith("/api/brief/rebuild")) {
          const analysis = buildRichAnalysis();
          return Promise.resolve(
            new Response(
              JSON.stringify({
                counts: analysis.counts,
                generated_brief: analysis.generated_brief,
                deliverables_checklist: analysis.deliverables_checklist,
              }),
              { status: 200 }
            )
          );
        }
        return Promise.reject(new Error(`Unexpected network call: ${url}`));
      })
    );
  });

  it("builds explicit, user-approved, and unapproved suggestion links while isolating unlinked and dangling references", () => {
    const analysis = buildRichAnalysis();
    const decisions = buildDecisions();
    const userLinks: UserTraceabilityLink[] = [
      {
        id: "TRL-1",
        requirementId: "REQ-001",
        targetType: "deliverable",
        targetId: "DEL-UNLINKED",
        relationship: "user_linked",
        rationale: "CSV script includes payment deposit column.",
        approvedByUser: true,
        createdAt: "2026-04-03T09:00:00Z",
      },
      // Duplicate link should deduplicate cleanly
      {
        id: "TRL-DUP",
        requirementId: "REQ-001",
        targetType: "deliverable",
        targetId: "DEL-001",
        relationship: "user_linked",
        rationale: "Duplicate origin still distinguishes user_approved vs explicit without crashing.",
        approvedByUser: true,
        createdAt: "2026-04-03T09:00:00Z",
      },
    ];

    const graph = buildProjectTraceabilityGraph({
      analysis,
      decisions,
      checklist: analysis.deliverables_checklist,
      risks: [],
      traceabilityLinks: userLinks,
    });

    const req1Trace = graph.tracesByRequirementId["REQ-001"];
    expect(req1Trace.linkedDeliverableIds).toEqual(
      expect.arrayContaining(["DEL-001", "DEL-UNLINKED"])
    );
    // DEL-SUGGESTED matches unapproved suggestion ONLY — never auto-added to approved deliverables
    expect(req1Trace.linkedDeliverableIds).not.toContain("DEL-SUGGESTED");
    expect(
      req1Trace.edges.some(
        (e) => e.targetId === "DEL-SUGGESTED" && e.origin === "unapproved_suggestion"
      )
    ).toBe(true);
    expect(
      req1Trace.edges.some(
        (e) => e.targetId === "DEL-UNLINKED" && e.origin === "user_approved"
      )
    ).toBe(true);
    expect(
      req1Trace.edges.some(
        (e) => e.targetId === "DEL-001" && e.origin === "explicit"
      )
    ).toBe(true);

    // Unlinked requirement REQ-003 stays visible, never discarded
    expect(graph.unlinkedRequirements.map((r) => r.id)).toContain("REQ-003");
    // Unlinked suggested deliverable DEL-SUGGESTED remains unlinked until approved
    expect(graph.unlinkedDeliverables.map((d) => d.id)).toContain("DEL-SUGGESTED");
    // Dangling reference DEP-DANGLING -> REQ-MISSING-999 detected explicitly
    expect(
      graph.danglingReferences.some((d) => d.missingTargetId === "REQ-MISSING-999")
    ).toBe(true);
  });

  it("handles dependency cycles, transitive traversal, quantified vs unknown effort, and Confirmed decision preservation cleanly", () => {
    const analysis = buildRichAnalysis();
    const decisions = buildDecisions();

    // Unknown effort when NO affected deliverables carry estimated hours (must NOT report 0 hours)
    const noEstimateSummary = calculateEffortImpact({
      impactedDeliverables: [
        analysis.deliverables_checklist[2], // estimated_hours: null
      ],
    });
    expect(noEstimateSummary.status).toBe("unknown");
    expect(noEstimateSummary.totalEstimatedHours).toBeNull();
    expect(noEstimateSummary.note).toMatch(/workload is unknown/i);

    // Partial & quantified effort sums
    const quantifiedPreview = simulateScopeChange({
      requirementId: "REQ-001",
      proposedTitle: "Multi-currency Stripe Checkout",
      proposedDescription: "Support USD and EUR deposits.",
      proposedStatus: "UNCLEAR",
      changeSummary: "Client asked for multi-currency support",
      analysis,
      decisions,
      checklist: analysis.deliverables_checklist,
      brief: analysis.generated_brief,
    });

    expect(quantifiedPreview).not.toBeNull();
    // Traverses cycle REQ-001 -> REQ-002 -> REQ-001 safely without infinite loop or duplicate IDs
    expect(quantifiedPreview!.impactedRequirementIds).toEqual(["REQ-002"]);
    expect(quantifiedPreview!.impactedDeliverableIds).toEqual(
      expect.arrayContaining(["DEL-001", "DEL-002"])
    );
    expect(new Set(quantifiedPreview!.impactedDeliverableIds).size).toBe(
      quantifiedPreview!.impactedDeliverableIds.length
    );
    // Aggregated effort: DEL-001 (12h) + DEL-002 (8h) = 20h
    expect(quantifiedPreview!.effortImpact.status).toBe("quantified");
    expect(quantifiedPreview!.effortImpact.totalEstimatedHours).toBe(20);
    // DEL-SUGGESTED was unapproved so NOT in deliverables count unless approved
    expect(quantifiedPreview!.impactedDeliverableIds).not.toContain("DEL-SUGGESTED");
    // Flags Confirmed DEC-001 for re-approval while leaving it intact
    expect(quantifiedPreview!.confirmedDecisionsRequiringReapproval).toContain(
      "DEC-001"
    );
    expect(quantifiedPreview!.ripplePaths.length).toBeGreaterThanOrEqual(2);
    expect(quantifiedPreview!.readinessAfter.overall_score).toBeLessThanOrEqual(
      quantifiedPreview!.readinessBefore.overall_score
    );
  });

  it("cancels proposed change cleanly, applies with explicit confirmation, preserves Confirmed client answer with re-approval flag, and persists across backup/reload", async () => {
    const analysis = buildRichAnalysis();
    const decisions = buildDecisions();
    const initialState: PersistedProjectState = {
      version: 1,
      projectTitle: "Clinic Portal",
      analysis,
      clarificationResponses: {},
      decisionLedger: decisions,
      editableBrief: analysis.generated_brief,
      checklist: analysis.deliverables_checklist,
      editedBriefFields: {},
      removedChecklistIds: [],
      briefMergeConflicts: [],
      updatedAt: "2026-04-02T10:10:00Z",
    };

    // Legacy backward compatibility: state without traceabilityLinks / scopeChangeHistory saves and loads cleanly
    savePersistedProject(initialState);
    const hydratedLegacy = loadPersistedProject(analysis.analysis_id);
    expect(hydratedLegacy?.traceabilityLinks).toEqual([]);
    expect(hydratedLegacy?.scopeChangeHistory).toEqual([]);

    const { unmount } = render(
      <AnalysisProvider>
        <RiskReadinessView />
        <DecisionLedgerView />
        <EditableBriefView />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("traceability-impact-panel")).toBeInTheDocument();
    });

    // Update optional effort estimate on DEL-001 in Brief checklist (12 -> 16)
    const hoursInput = screen.getByLabelText("Estimated hours for Stripe Deposit Flow");
    fireEvent.change(hoursInput, { target: { value: "16" } });

    // Switch to Simulator tab
    fireEvent.click(screen.getByRole("tab", { name: "Simulate Change" }));
    fireEvent.change(screen.getByLabelText("Proposed Requirement Title"), {
      target: { value: "Multi-currency Stripe Checkout" },
    });
    fireEvent.change(screen.getByLabelText("Scope Change Summary / Reason"), {
      target: { value: "Added EUR and GBP checkout" },
    });

    // Preview Impact
    fireEvent.click(screen.getByTestId("simulate-scope-change-btn"));
    expect(screen.getByTestId("scope-impact-preview")).toBeInTheDocument();
    expect(screen.getByTestId("impact-effort-summary")).toHaveTextContent("24 est. hrs");
    expect(screen.getByTestId("impact-deliverables-count")).toHaveTextContent("2");

    // Apply button disabled until explicit confirmation checkbox is ticked
    const applyBtn = screen.getByTestId("confirm-apply-scope-change-btn");
    expect(applyBtn).toBeDisabled();

    // Canceling leaves requirement untouched
    fireEvent.click(screen.getByRole("button", { name: "Cancel Proposal" }));
    expect(screen.queryByTestId("scope-impact-preview")).not.toBeInTheDocument();

    // Preview again and explicitly apply
    fireEvent.change(screen.getByLabelText("Proposed Requirement Title"), {
      target: { value: "Multi-currency Stripe Checkout" },
    });
    fireEvent.change(screen.getByLabelText("Scope Change Summary / Reason"), {
      target: { value: "Added EUR and GBP checkout" },
    });
    fireEvent.click(screen.getByTestId("simulate-scope-change-btn"));
    fireEvent.click(
      screen.getByLabelText(/I confirm applying this scope change/i)
    );
    expect(screen.getByTestId("confirm-apply-scope-change-btn")).toBeEnabled();
    fireEvent.click(screen.getByTestId("confirm-apply-scope-change-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("scope-change-applied-notice")).toBeInTheDocument();
    });

    // Confirmed DEC-001 retains Confirmed status + client answer, flagged Re-approval Needed
    expect(screen.getByTestId("decision-reapproval-banner")).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Explicit Client Confirmation Response/i)
    ).toHaveValue("24-hour refund window approved by clinic lead.");

    // Verify localStorage persistence & backup export/import round-trip cleanly
    unmount();
    const reloaded = loadPersistedProject(analysis.analysis_id)!;
    expect(reloaded.scopeChangeHistory).toHaveLength(1);
    expect(reloaded.scopeChangeHistory?.[0].proposedTitle).toBe(
      "Multi-currency Stripe Checkout"
    );
    expect(reloaded.decisionLedger[0].needsReapproval).toBe(true);
    expect(reloaded.decisionLedger[0].status).toBe("Confirmed");

    const backup = buildProjectBackupPayload({
      projectName: "Clinic Portal",
      state: reloaded,
    });
    const validated = validateProjectBackupText(JSON.stringify(backup));
    expect(validated.ok).toBe(true);
    expect(validated.normalizedState?.scopeChangeHistory).toHaveLength(1);
    expect(validated.normalizedState?.checklist[0].estimated_hours).toBe(16);

    // Malformed backup duplicate scopeChangeHistory ID rejected safely
    const badBackup = structuredClone(backup);
    badBackup.state.scopeChangeHistory!.push({
      ...badBackup.state.scopeChangeHistory![0],
    });
    const badRes = validateProjectBackupText(JSON.stringify(badBackup));
    expect(badRes.ok).toBe(false);
    expect(badRes.errors.join(" ")).toMatch(/Duplicate scopeChangeHistory ID/i);
  });

  it("enforces internal re-approval vs explicit client re-approval separation, multi-hop ripple paths, 0 vs missing hours, and strict validation", async () => {
    // 1. Numeric bounds and 0 vs missing hours distinction
    expect(normalizeEstimatedHours(0)).toBe(0);
    expect(normalizeEstimatedHours(-1)).toBeNull();
    expect(normalizeEstimatedHours(10001)).toBeNull();
    expect(normalizeEstimatedHours(Number.NaN)).toBeNull();

    const zeroHoursSummary = calculateEffortImpact({
      impactedDeliverables: [
        {
          id: "DEL-ZERO",
          title: "No-code toggle",
          confirmed: true,
          status_label: "Confirmed",
          source_requirement_id: "REQ-001",
          completed: false,
          estimated_hours: 0,
        },
      ],
    });
    expect(zeroHoursSummary.status).toBe("quantified");
    expect(zeroHoursSummary.totalEstimatedHours).toBe(0);

    const partialWithZero = calculateEffortImpact({
      impactedDeliverables: [
        {
          id: "DEL-ZERO",
          title: "No-code toggle",
          confirmed: true,
          status_label: "Confirmed",
          source_requirement_id: "REQ-001",
          completed: false,
          estimated_hours: 0,
        },
        {
          id: "DEL-NULL",
          title: "Unestimated task",
          confirmed: false,
          status_label: "To be confirmed",
          source_requirement_id: "REQ-001",
          completed: false,
          estimated_hours: null,
        },
      ],
    });
    expect(partialWithZero.status).toBe("partial");
    expect(partialWithZero.totalEstimatedHours).toBe(0);
    expect(partialWithZero.estimatedDeliverablesCount).toBe(1);
    expect(partialWithZero.unestimatedDeliverablesCount).toBe(1);

    // 2. Wording similarity does NOT invent relationships; multi-hop ripple paths format every edge consistently
    const analysis = buildRichAnalysis();
    analysis.requirements.push({
      id: "REQ-SIMILAR",
      title: "Stripe Deposit Checkout Helper",
      description: "Similar Stripe deposit wording but completely unlinked.",
      category: "functional",
      status: "CONFIRMED",
      proposed_status: "CONFIRMED",
      evidence_quote: "Stripe deposit payments",
      evidence_matches: [],
      evidence_verified: true,
      verification_note: null,
      explanation: "Separate requirement.",
      priority: "LOW",
      manually_reviewed: false,
    });
    const decisions = buildDecisions();

    const preview = simulateScopeChange({
      requirementId: "REQ-001",
      proposedTitle: "Multi-currency Stripe Checkout",
      proposedDescription: "Support USD and EUR deposits.",
      proposedStatus: "UNCLEAR",
      changeSummary: "Expanded currencies",
      analysis,
      decisions,
      checklist: analysis.deliverables_checklist,
      brief: analysis.generated_brief,
    })!;
    expect(preview.impactedRequirementIds).not.toContain("REQ-SIMILAR");
    expect(
      preview.ripplePaths.some((p) =>
        p.includes(
          "REQ-001 -[payment_receipt_triggers_sync]-> REQ-002 -[delivers]-> DEL-002"
        )
      )
    ).toBe(true);
    expect(preview.ripplePaths.every((p) => !p.includes("→"))).toBe(true);

    // 3. Programmatic guardrail refuses internal clearing of needsReapproval
    const flaggedDecision: DecisionLedgerEntry = {
      ...decisions[0],
      needsReapproval: true,
      reapprovalReason: "Scope changed on REQ-001",
    };
    const internalClearAttempt = applyDecisionEntryUpdate(
      flaggedDecision,
      { needsReapproval: false },
      "user"
    );
    expect(internalClearAttempt.error).toMatch(/explicit non-empty client/i);
    expect(internalClearAttempt.updated.needsReapproval).toBe(true);

    // 4. UI lifecycle: out-of-range hour error, internal acknowledgement keeps needsReapproval=true,
    //    only explicit client re-confirmation clears banner while archiving prior client answer in history.
    savePersistedProject({
      version: 1,
      projectTitle: "Clinic Portal",
      analysis,
      clarificationResponses: {},
      decisionLedger: [flaggedDecision],
      editableBrief: analysis.generated_brief,
      checklist: analysis.deliverables_checklist,
      editedBriefFields: {},
      removedChecklistIds: [],
      briefMergeConflicts: [],
      scopeChangeHistory: [
        {
          id: "CHG-LOCKED-1",
          requirementId: "REQ-001",
          previousTitle: "Stripe Deposit Checkout",
          previousDescription: "Accept booking deposits via Stripe.",
          previousStatus: "CONFIRMED",
          proposedTitle: "Multi-currency Stripe Checkout",
          proposedDescription: "Support USD and EUR deposits.",
          proposedStatus: "UNCLEAR",
          changeSummary: "Expanded currencies",
          affectedRequirementIds: ["REQ-002"],
          affectedDecisionIds: ["DEC-001"],
          affectedClarificationIds: ["CLQ-001"],
          affectedRiskIds: [],
          affectedDeliverableIds: ["DEL-001", "DEL-002"],
          reapprovalDecisionIds: ["DEC-001"],
          ripplePaths: ["REQ-001 -[delivers]-> DEL-001"],
          effortImpact: {
            status: "quantified",
            affectedDeliverablesCount: 2,
            estimatedDeliverablesCount: 2,
            unestimatedDeliverablesCount: 0,
            totalEstimatedHours: 20,
            note: "20 est. hrs",
          },
          readinessScoreBefore: 70,
          readinessScoreAfter: 55,
          createdAt: "2026-04-05T10:00:00Z",
          appliedAt: "2026-04-05T10:00:00Z",
          status: "applied",
        },
      ],
      updatedAt: "2026-04-05T10:00:00Z",
    });

    const { unmount } = render(
      <AnalysisProvider>
        <RiskReadinessView />
        <DecisionLedgerView />
        <EditableBriefView />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("decision-reapproval-banner")).toBeInTheDocument();
    });

    // Reject negative / over-10000 checklist hours loudly
    fireEvent.change(screen.getByLabelText("Estimated hours for Stripe Deposit Flow"), {
      target: { value: "15000" },
    });
    expect(screen.getByTestId("checklist-effort-error")).toHaveTextContent(
      /between 0 and 10000/i
    );

    // Internal acknowledgement MUST NOT clear needsReapproval or alter Confirmed response
    fireEvent.click(screen.getByTestId("acknowledge-reapproval-review-btn"));
    expect(screen.getByTestId("decision-reapproval-banner")).toBeInTheDocument();
    expect(screen.getByTestId("internal-review-ack-badge")).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Explicit Client Confirmation Response/i)
    ).toHaveValue("24-hour refund window approved by clinic lead.");

    // Re-approval button disabled while client text is empty
    const reapproveBtn = screen.getByTestId("record-client-reapproval-btn");
    expect(reapproveBtn).toBeDisabled();

    // Recording explicit non-empty client re-confirmation satisfies re-approval and archives old answer
    fireEvent.change(screen.getByLabelText("Revised Client Re-approval Response"), {
      target: { value: "Client confirmed 24-hour refund applies to EUR & USD." },
    });
    expect(reapproveBtn).toBeEnabled();
    fireEvent.click(reapproveBtn);

    await waitFor(() => {
      expect(
        screen.queryByTestId("decision-reapproval-banner")
      ).not.toBeInTheDocument();
    });

    unmount();
    const afterReapproval = loadPersistedProject(analysis.analysis_id)!;
    expect(afterReapproval.decisionLedger[0].needsReapproval).toBe(false);
    expect(afterReapproval.decisionLedger[0].status).toBe("Confirmed");
    expect(afterReapproval.decisionLedger[0].clientResponse).toBe(
      "Client confirmed 24-hour refund applies to EUR & USD."
    );
    expect(
      afterReapproval.decisionLedger[0].history.some((h) =>
        h.note.includes("24-hour refund window approved by clinic lead.")
      )
    ).toBe(true);

    // Malformed backup negative hours or out-of-range readiness rejected strictly
    const backup = buildProjectBackupPayload({
      projectName: "Clinic Portal",
      state: afterReapproval,
    });
    const negEffort = structuredClone(backup);
    negEffort.state.scopeChangeHistory![0].effortImpact.totalEstimatedHours = -5;
    expect(validateProjectBackupText(JSON.stringify(negEffort)).ok).toBe(false);

    const badScore = structuredClone(backup);
    badScore.state.scopeChangeHistory![0].readinessScoreAfter = 150;
    expect(validateProjectBackupText(JSON.stringify(badScore)).ok).toBe(false);

    const unapprovedLink = structuredClone(backup);
    unapprovedLink.state.traceabilityLinks = [
      {
        id: "TRL-BAD",
        requirementId: "REQ-001",
        targetType: "deliverable",
        targetId: "DEL-001",
        relationship: "user_linked",
        rationale: "test",
        approvedByUser: false as unknown as true,
        createdAt: "2026-04-05T10:00:00Z",
      },
    ];
    expect(validateProjectBackupText(JSON.stringify(unapprovedLink)).ok).toBe(
      false
    );
  });
});
