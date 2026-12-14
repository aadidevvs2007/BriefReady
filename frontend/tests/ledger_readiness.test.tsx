import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AnalysisProvider } from "@/contexts/AnalysisContext";
import { RequestWorkspace } from "@/components/intake/RequestWorkspace";
import { IntelligenceDashboard } from "@/components/analysis/IntelligenceDashboard";
import { DecisionLedgerView } from "@/components/ledger/DecisionLedgerView";
import { RiskReadinessView } from "@/components/readiness/RiskReadinessView";
import { EditableBriefView } from "@/components/brief/EditableBriefView";
import {
  clearAllPersistedProjects,
  loadPersistedProject,
} from "@/lib/persistence";
import {
  getChecklistDeletionKey,
  mergeChecklistPreservingState,
  migrateRemovedChecklistKeys,
} from "@/lib/briefMerge";
import {
  classifyReadinessScore,
  computeReadinessAssessment,
  roundReadinessScore,
} from "@/lib/readiness";
import type { AnalysisResponse } from "@/types/analysis";

function makeProjectAnalysis(
  analysisId: string,
  projectType: string,
  requestText: string
): AnalysisResponse {
  return {
    analysis_id: analysisId,
    mode: "sample_demo",
    model_used: null,
    original_request: requestText,
    project_type: projectType,
    project_summary: `${projectType} build with payment and timeline gaps.`,
    counts: {
      confirmed_requirements: 1,
      unclear_requirements: 1,
      missing_decisions: 2,
      potential_contradictions: 0,
    },
    requirements: [
      {
        id: "REQ-001",
        title: `${projectType} Core Deliverable`,
        description: "Primary scoped deliverable.",
        category: "deliverable",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        evidence_quote: "checkout flow",
        evidence_matches: [
          { start: 10, end: 23, matched_text: "checkout flow" },
        ],
        evidence_verified: true,
        verification_note: null,
        explanation: "Explicit deliverable.",
        priority: "HIGH",
        manually_reviewed: false,
      },
      {
        id: "REQ-002",
        title: "Fast Launch Expectation",
        description: "Delivery expectations not quantified.",
        category: "deadline",
        status: "UNCLEAR",
        proposed_status: "UNCLEAR",
        evidence_quote: "soon",
        evidence_matches: [{ start: 30, end: 34, matched_text: "soon" }],
        evidence_verified: true,
        verification_note: null,
        explanation: "Missing concrete launch milestone date.",
        priority: "MEDIUM",
        manually_reviewed: false,
      },
    ],
    missing_decisions: [
      {
        id: "MD-001",
        title: "Payment Provider Integration",
        category: "scope",
        reason: "Payment gateway vendor is not chosen.",
        priority: "HIGH",
        priority_reason: "High architectural and compliance dependency.",
        suggested_question: "Which payment provider should be integrated?",
        related_requirement_ids: ["REQ-001"],
      },
      {
        id: "MD-002",
        title: "Target Release Date",
        category: "deadline",
        reason: "No target launch window provided.",
        priority: "MEDIUM",
        priority_reason: "Needed for milestone planning.",
        suggested_question: "What target launch date should we schedule?",
        related_requirement_ids: ["REQ-002"],
      },
    ],
    vague_terms: [
      {
        id: "VAG-001",
        term: "soon",
        evidence_quote: "soon",
        evidence_matches: [{ start: 30, end: 34, matched_text: "soon" }],
        needs_clarification: true,
        reason: "Unclear timeline expression.",
        suggested_clarification: "Provide calendar target date.",
        related_requirement_ids: ["REQ-002"],
      },
    ],
    contradictions: [],
    dependencies: [
      {
        id: "DEP-001",
        source_id: "MD-001",
        source_label: "Payment Provider Integration",
        target_id: "REQ-001",
        target_label: "Core Deliverable",
        relationship: "Blocks checkout build",
        impact_explanation: "Checkout API depends on chosen gateway.",
      },
    ],
    clarification_questions: [
      {
        id: "CLQ-001",
        question: "Which payment provider should be integrated?",
        reason: "High architectural impact.",
        priority: "HIGH",
        related_decision_id: "MD-001",
        related_requirement_ids: ["REQ-001"],
        suggested_options: ["Stripe", "PayPal"],
      },
    ],
    deliverables_checklist: [
      {
        id: "DEL-001",
        title: `${projectType} Core Deliverable`,
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-001",
        completed: false,
      },
      {
        id: "DEL-002",
        title: "Payment Provider Integration (To be confirmed)",
        confirmed: false,
        status_label: "To be confirmed",
        source_requirement_id: null,
        completed: false,
      },
    ],
    generated_brief: {
      project_overview: `${projectType} build with payment and timeline gaps.`,
      project_objectives: ["Launch core portal."],
      confirmed_requirements: ["[REQ-001] Core Deliverable"],
      confirmed_deliverables: ["[REQ-001] Core Deliverable"],
      functional_features: ["Checkout"],
      constraints_and_deadlines: ["[REQ-002] Fast Launch Expectation: To be confirmed"],
      responsibilities: ["Client provides merchant credentials"],
      outstanding_decisions: [
        "[MD-001 - HIGH] Payment Provider Integration: To be confirmed",
        "[MD-002 - MEDIUM] Target Release Date: To be confirmed",
      ],
      draft_acceptance_criteria_suggestions: ["Checkout passes sandbox test."],
      optional_ai_suggestions: ["Consider Stripe Elements."],
      traceability_notes: ['REQ-001 (CONFIRMED): "checkout flow"'],
    },
    analysis_warnings: [],
    disclosure: "Processed during active session.",
  };
}

function stubApiForProjects(projectMap: Record<string, AnalysisResponse>) {
  return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/health")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            status: "ok",
            service: "BriefReady API",
            version: "0.2.0",
            gemini_configured: true,
            gemini_model: "gemini-3.5-flash-lite",
            config_message: null,
          }),
          { status: 200 }
        )
      );
    }
    if (url.endsWith("/ready")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            ready: true,
            app_env: "test",
            checks: { gemini_configured: true },
            issues: [],
          }),
          { status: 200 }
        )
      );
    }
    if (url.endsWith("/api/samples")) {
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
    }
    if (url.endsWith("/api/analyze") || url.endsWith("/api/analyze/demo")) {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const match =
        projectMap[body.original_request] ??
        projectMap[body.optional_project_type] ??
        Object.values(projectMap)[0];
      return Promise.resolve(new Response(JSON.stringify(match), { status: 200 }));
    }
    if (url.endsWith("/api/brief/rebuild")) {
      return Promise.reject(new Error("Offline deterministic fallback test"));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${url}`));
  });
}

describe("Decision Ledger & Scope Risk Readiness Integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearAllPersistedProjects();
    window.localStorage.clear();
  });

  it("enforces explicit client confirmation before marking Confirmed, logs history, and syncs risks/readiness/brief", async () => {
    const projA = makeProjectAnalysis(
      "anl_proj_alpha",
      "Store Alpha",
      "Build the checkout flow and release soon."
    );
    vi.stubGlobal("fetch", stubApiForProjects({ ecommerce: projA }));

    render(
      <AnalysisProvider>
        <RequestWorkspace />
        <DecisionLedgerView />
        <RiskReadinessView />
        <EditableBriefView />
      </AnalysisProvider>
    );

    const textarea = screen.getByLabelText(/Original Client Message/i);
    fireEvent.change(textarea, {
      target: { value: "Build the checkout flow and release soon." },
    });
    fireEvent.change(screen.getByLabelText(/Project Type \(Optional\)/i), {
      target: { value: "ecommerce" },
    });
    fireEvent.click(
      screen.getByLabelText(
        /Your project request will be processed using the Google Gemini API/i
      )
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Analyse Request/i })
      ).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /Analyse Request/i }));

    await waitFor(() => {
      expect(screen.getByTestId("ledger-total-count")).toHaveTextContent("2");
    });

    const initialScore = Number(
      screen.getByTestId("readiness-score-value").textContent
    );
    expect(initialScore).toBeLessThanOrEqual(64);
    expect(screen.getByTestId("readiness-blocker-notice")).toBeInTheDocument();
    expect(screen.getByTestId("risk-card-RSK-DEC-DEC-001")).toHaveTextContent(
      "OPEN"
    );
    expect(screen.getByTestId("risk-card-RSK-DEC-DEC-002")).toHaveTextContent(
      "OPEN"
    );

    // 1. Guardrail: clicking "Confirmed" without client response text is blocked
    fireEvent.click(screen.getByRole("button", { name: "Confirmed" }));
    await waitFor(
      () => {
        expect(
          screen.getByText(/Explicit non-empty client confirmation response/i)
        ).toBeInTheDocument();
      },
      { timeout: 3000 }
    );
    expect(screen.getByTestId("ledger-confirmed-count")).toHaveTextContent("0");

    // 2. Intermediate workflow states: transition to Awaiting Client + record owner
    fireEvent.change(screen.getByLabelText("Owner"), {
      target: { value: "Client Finance Lead" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Awaiting Client" }));
    await waitFor(() => {
      expect(
        screen.getByText(/Status changed: Question Prepared -> Awaiting Client/i)
      ).toBeInTheDocument();
    });

    // 3. Record explicit client confirmation for DEC-001 (Payment Provider)
    fireEvent.change(
      screen.getByLabelText(/Explicit Client Confirmation Response/i),
      { target: { value: "Stripe Checkout approved for launch" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirmed" }));

    await waitFor(() => {
      expect(screen.getByTestId("ledger-confirmed-count")).toHaveTextContent("1");
    });

    // Verify ONLY RSK-DEC-DEC-001 transitioned to RESOLVED while unrelated DEC-002 risk stays OPEN
    expect(screen.getByTestId("risk-card-RSK-DEC-DEC-001")).toHaveTextContent(
      "RESOLVED"
    );
    expect(screen.getByTestId("risk-card-RSK-DEC-DEC-002")).toHaveTextContent(
      "OPEN"
    );

    // Readiness score strictly improves after closing critical blocker DEC-001
    const updatedScore = Number(
      screen.getByTestId("readiness-score-value").textContent
    );
    expect(updatedScore).toBeGreaterThan(initialScore);

    // Traceable history includes confirmation entry & brief reflects confirmed decision
    expect(
      screen.getByText(/Status changed: Awaiting Client -> Confirmed/i)
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        (
          screen.getByLabelText(
            "3. Confirmed Requirements"
          ) as HTMLTextAreaElement
        ).value
      ).toContain("Stripe Checkout approved for launch");
    });
  });

  it("isolates Decision Ledgers per analysed project and persists across reloads", async () => {
    const projA = makeProjectAnalysis(
      "anl_proj_iso_a",
      "Project Alpha",
      "Build the checkout flow for Project Alpha."
    );
    const projB = makeProjectAnalysis(
      "anl_proj_iso_b",
      "Project Beta",
      "Build the checkout flow for Project Beta."
    );
    vi.stubGlobal(
      "fetch",
      stubApiForProjects({
        [projA.original_request]: projA,
        [projB.original_request]: projB,
      })
    );

    const view = render(
      <AnalysisProvider>
        <RequestWorkspace />
        <DecisionLedgerView />
      </AnalysisProvider>
    );

    // Run Project Alpha and confirm DEC-001
    fireEvent.change(screen.getByLabelText(/Original Client Message/i), {
      target: { value: projA.original_request },
    });
    fireEvent.change(screen.getByLabelText(/Project Type \(Optional\)/i), {
      target: { value: "ecommerce" },
    });
    fireEvent.click(
      screen.getByLabelText(
        /Your project request will be processed using the Google Gemini API/i
      )
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Analyse Request/i })
      ).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /Analyse Request/i }));
    await waitFor(() => {
      expect(screen.getByText("anl_proj_iso_a")).toBeInTheDocument();
    });

    fireEvent.change(
      screen.getByLabelText(/Explicit Client Confirmation Response/i),
      { target: { value: "Stripe only" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirmed" }));
    await waitFor(() => {
      expect(screen.getByTestId("ledger-confirmed-count")).toHaveTextContent("1");
    });

    // Switch by analysing Project Beta -> Beta's ledger must start fresh (0 confirmed)
    fireEvent.change(screen.getByLabelText(/Original Client Message/i), {
      target: { value: projB.original_request },
    });
    fireEvent.change(screen.getByLabelText(/Project Type \(Optional\)/i), {
      target: { value: "software_platform" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Analyse Request/i }));
    await waitFor(() => {
      expect(screen.getByText("anl_proj_iso_b")).toBeInTheDocument();
    });
    expect(screen.getByTestId("ledger-confirmed-count")).toHaveTextContent("0");

    // Simulate reload: unmounting and re-mounting AnalysisProvider restores Beta cleanly
    view.unmount();
    render(
      <AnalysisProvider>
        <DecisionLedgerView />
      </AnalysisProvider>
    );
    await waitFor(() => {
      expect(screen.getByText("anl_proj_iso_b")).toBeInTheDocument();
    });

    // Switch back to Project Alpha via persisted project switcher -> Alpha retains its 1 confirmed decision
    fireEvent.click(screen.getByRole("button", { name: /Project Alpha/i }));
    await waitFor(() => {
      expect(screen.getByText("anl_proj_iso_a")).toBeInTheDocument();
    });
    expect(screen.getByTestId("ledger-confirmed-count")).toHaveTextContent("1");
  });

  it("handles Insufficiently Assessed dimensions cleanly when data is missing", () => {
    const emptyAnalysis: AnalysisResponse = {
      ...makeProjectAnalysis("anl_empty", "Empty Scope", "Minimal request."),
      requirements: [],
      vague_terms: [],
      contradictions: [],
      dependencies: [],
      missing_decisions: [],
      clarification_questions: [],
      deliverables_checklist: [],
    };
    const assessment = computeReadinessAssessment({
      analysis: emptyAnalysis,
      decisions: [],
      checklist: [],
      brief: null,
    });
    expect(assessment.insufficiently_assessed).toBe(true);
    expect(assessment.overall_score).toBe(0);
    expect(
      assessment.dimensions.every(
        (d) => d.status === "Insufficiently Assessed" && d.score === null
      )
    ).toBe(true);
  });

  it("applies exact .5 half-up rounding parity matching Python", () => {
    expect(roundReadinessScore(0.5)).toBe(1);
    expect(roundReadinessScore(39.5)).toBe(40);
    expect(classifyReadinessScore(roundReadinessScore(39.5))).toBe(
      "Needs Clarification"
    );
    expect(roundReadinessScore(69.5)).toBe(70);
    expect(classifyReadinessScore(roundReadinessScore(69.5))).toBe(
      "Ready for Estimation"
    );
    expect(roundReadinessScore(84.5)).toBe(85);
    expect(classifyReadinessScore(roundReadinessScore(84.5))).toBe(
      "Ready for Agreement"
    );
    expect(roundReadinessScore(99.5)).toBe(100);
  });

  it("preserves manual brief edits, custom checklist items, checked states, and conflict review across online rebuild and reload", async () => {
    const proj = makeProjectAnalysis(
      "anl_preserve_edits",
      "Preserve Store",
      "Build the checkout flow and release soon."
    );
    const rebuildFetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: "ok",
              service: "BriefReady API",
              version: "0.2.0",
              gemini_configured: true,
              gemini_model: "gemini-3.5-flash-lite",
              config_message: null,
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith("/ready")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ready: true,
              app_env: "test",
              checks: { gemini_configured: true },
              issues: [],
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith("/api/samples")) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
      if (url.endsWith("/api/analyze")) {
        return Promise.resolve(new Response(JSON.stringify(proj), { status: 200 }));
      }
      if (url.endsWith("/api/brief/rebuild")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              counts: {
                confirmed_requirements: 1,
                unclear_requirements: 1,
                missing_decisions: 1,
                potential_contradictions: 0,
              },
              generated_brief: {
                ...proj.generated_brief,
                project_overview: "SERVER OVERWRITTEN OVERVIEW SHOULD NOT WIN",
                confirmed_requirements: [
                  "[REQ-001] Preserve Store Core Deliverable",
                  "[Confirmed Decision DEC-001] Payment Provider Integration -> Client response: Stripe Checkout",
                ],
              },
              deliverables_checklist: [
                {
                  id: "DEL-001",
                  title: "Preserve Store Core Deliverable",
                  confirmed: true,
                  status_label: "Confirmed",
                  source_requirement_id: "REQ-001",
                  completed: false,
                },
                {
                  id: "DEL-002",
                  title: "Payment Provider Integration: Stripe Checkout",
                  confirmed: true,
                  status_label: "Confirmed",
                  source_requirement_id: null,
                  completed: false,
                },
              ],
            }),
            { status: 200 }
          )
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal("fetch", rebuildFetch);

    const view = render(
      <AnalysisProvider>
        <RequestWorkspace />
        <DecisionLedgerView />
        <EditableBriefView />
      </AnalysisProvider>
    );

    fireEvent.change(screen.getByLabelText(/Original Client Message/i), {
      target: { value: proj.original_request },
    });
    fireEvent.click(
      screen.getByLabelText(
        /Your project request will be processed using the Google Gemini API/i
      )
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Analyse Request/i })
      ).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /Analyse Request/i }));
    await waitFor(() => {
      expect(screen.getByLabelText("1. Project Overview")).toBeInTheDocument();
    });

    // 1. User manually edits project_overview & adds custom checklist item & checks DEL-001
    fireEvent.change(screen.getByLabelText("1. Project Overview"), {
      target: { value: "User custom executive summary stays intact." },
    });
    const addInput = screen.getByPlaceholderText(/Add deliverable checklist item/i);
    fireEvent.change(addInput, { target: { value: "Manual Security Runbook" } });
    fireEvent.click(screen.getByRole("button", { name: /Add Item/i }));
    const existingCheckbox = screen
      .getByText("Preserve Store Core Deliverable")
      .closest("label")
      ?.querySelector("input[type='checkbox']") as HTMLInputElement;
    fireEvent.click(existingCheckbox);
    expect(existingCheckbox.checked).toBe(true);

    // 2. Also manually edit 3. Confirmed Requirements to trigger conflict review preservation
    fireEvent.change(screen.getByLabelText("3. Confirmed Requirements"), {
      target: { value: "[USER-EDIT] Keep manual scope clause" },
    });

    // 3. Confirm DEC-001 -> triggers /api/brief/rebuild HTTP 200
    fireEvent.change(
      screen.getByLabelText(/Explicit Client Confirmation Response/i),
      { target: { value: "Stripe Checkout" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirmed" }));

    await waitFor(() => {
      expect(screen.getByTestId("brief-merge-conflicts")).toBeInTheDocument();
    });

    // Manual overview, custom checklist item, and checked box all survived server rebuild
    expect(
      (screen.getByLabelText("1. Project Overview") as HTMLTextAreaElement).value
    ).toBe("User custom executive summary stays intact.");
    expect(screen.getByText("Manual Security Runbook")).toBeInTheDocument();
    const rebuiltExistingCheckbox = screen
      .getByText("Preserve Store Core Deliverable")
      .closest("label")
      ?.querySelector("input[type='checkbox']") as HTMLInputElement;
    expect(rebuiltExistingCheckbox.checked).toBe(true);
    expect(
      screen.getByText("Payment Provider Integration: Stripe Checkout")
    ).toBeInTheDocument();

    // Conflict alert preserved user's confirmed requirements text and allows clean merge
    expect(
      (
        screen.getByLabelText(
          "3. Confirmed Requirements"
        ) as HTMLTextAreaElement
      ).value
    ).toBe("[USER-EDIT] Keep manual scope clause");
    fireEvent.click(
      screen.getByRole("button", { name: /Merge Newly Confirmed Items/i })
    );
    await waitFor(() => {
      expect(
        (
          screen.getByLabelText(
            "3. Confirmed Requirements"
          ) as HTMLTextAreaElement
        ).value
      ).toContain("Stripe Checkout");
    });

    // Reload persistence retains merged edits and checklist states
    view.unmount();
    render(
      <AnalysisProvider>
        <EditableBriefView />
      </AnalysisProvider>
    );
    await waitFor(() => {
      expect(
        (screen.getByLabelText("1. Project Overview") as HTMLTextAreaElement)
          .value
      ).toBe("User custom executive summary stays intact.");
    });
    expect(screen.getByText("Manual Security Runbook")).toBeInTheDocument();
  });

  it("makes unlinked requirement risks actionable and separates rejected scope from confirmed requirements", async () => {
    const base = makeProjectAnalysis(
      "anl_unlinked_risk_and_reject",
      "Risk Test Portal",
      "Build the checkout flow and release soon."
    );
    // Remove MD-002 so REQ-002 produces an unlinked RSK-REQ-REQ-002 card
    const projWithUnlinkedReq: AnalysisResponse = {
      ...base,
      missing_decisions: [base.missing_decisions[0]],
    };
    vi.stubGlobal(
      "fetch",
      stubApiForProjects({ [projWithUnlinkedReq.original_request]: projWithUnlinkedReq })
    );

    render(
      <AnalysisProvider>
        <RequestWorkspace />
        <RiskReadinessView />
        <IntelligenceDashboard />
        <DecisionLedgerView />
      </AnalysisProvider>
    );

    fireEvent.change(screen.getByLabelText(/Original Client Message/i), {
      target: { value: projWithUnlinkedReq.original_request },
    });
    fireEvent.click(
      screen.getByLabelText(
        /Your project request will be processed using the Google Gemini API/i
      )
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Analyse Request/i })
      ).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /Analyse Request/i }));
    await waitFor(() => {
      expect(
        screen.getByTestId("risk-card-RSK-REQ-REQ-002")
      ).toBeInTheDocument();
    });

    // Click Inspect REQ-002 -> switches Dashboard to Requirements tab and highlights REQ-002
    fireEvent.click(
      screen.getByRole("link", { name: /Inspect REQ-002 in Requirements/i })
    );
    await waitFor(() => {
      expect(screen.getByTestId("req-card-REQ-002")).toBeInTheDocument();
    });

    // Reject DEC-001 (linked to REQ-001) -> REQ-001 moves to excluded, NEVER confirmed
    fireEvent.click(screen.getByTestId("status-action-Rejected"));
    await waitFor(() => {
      expect(screen.getByTestId("dimension-scope_clarity")).toHaveTextContent(
        "0/2 confirmed, 1 excluded"
      );
    });
    expect(
      screen.getByTestId("dimension-decision_completeness")
    ).toHaveTextContent("0 confirmed, 1 excluded");

    // Click Create Decision Entry on unlinked RSK-REQ-REQ-002 -> creates ledger entry preserving quote
    fireEvent.click(
      screen.getByRole("link", { name: /Create Decision Entry/i })
    );
    await waitFor(() => {
      expect(screen.getByTestId("ledger-item-DEC-002")).toBeInTheDocument();
    });
  });

  it("uses stable non-positional deletion identity across DEL-xxx ID shifts and migrates legacy localStorage keys", () => {
    const originalChecklist = [
      {
        id: "DEL-001",
        title: "Core Storefront",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-001",
        completed: true,
      },
      {
        id: "DEL-002",
        title: "Payment Provider Integration (To be confirmed)",
        confirmed: false,
        status_label: "To be confirmed",
        source_requirement_id: null,
        completed: false,
      },
      {
        id: "DEL-003",
        title: "Analytics Dashboard (To be confirmed)",
        confirmed: false,
        status_label: "To be confirmed",
        source_requirement_id: "REQ-003",
        completed: false,
      },
    ];

    // Simulate legacy localStorage entry that recorded bare "DEL-002"
    const migrated = migrateRemovedChecklistKeys({
      rawRemovedKeys: ["DEL-002"],
      originalChecklist,
      currentChecklist: [originalChecklist[0], originalChecklist[2]],
    });
    expect(migrated).toEqual(["stem:payment provider integration"]);

    // Upstream requirement change shifts DEL-002 to the unrelated Analytics Dashboard item!
    const rebuiltWithShiftedIds = [
      {
        id: "DEL-001",
        title: "Core Storefront",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-001",
        completed: false,
      },
      {
        id: "DEL-002",
        title: "Analytics Dashboard",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-003",
        completed: false,
      },
      {
        id: "DEL-003",
        title: "Payment Provider Integration: Stripe Checkout",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: null,
        completed: false,
      },
    ];

    const customItem = {
      id: "DEL-CUSTOM-abc123",
      title: "Custom Deployment Gate",
      confirmed: true,
      status_label: "User-added",
      source_requirement_id: null,
      completed: true,
    };

    const mergedOnce = mergeChecklistPreservingState({
      currentChecklist: [originalChecklist[0], originalChecklist[2], customItem],
      rebuiltChecklist: rebuiltWithShiftedIds,
      removedChecklistIds: migrated,
    });

    // Repeat rebuild must stay idempotent with zero duplicates
    const mergedTwice = mergeChecklistPreservingState({
      currentChecklist: mergedOnce,
      rebuiltChecklist: rebuiltWithShiftedIds,
      removedChecklistIds: migrated,
    });

    expect(mergedTwice.map((i) => i.title)).toEqual([
      "Core Storefront",
      "Analytics Dashboard",
      "Custom Deployment Gate",
    ]);
    expect(mergedTwice[0].completed).toBe(true);
    expect(mergedTwice[2].completed).toBe(true);

    // Verify loadPersistedProject migrates legacy storage safely without losing edits
    const legacyProject = makeProjectAnalysis(
      "anl_legacy_migration",
      "Legacy Store",
      "Build checkout flow and release soon."
    );
    legacyProject.deliverables_checklist = originalChecklist;
    window.localStorage.setItem(
      "briefready:v1:project:anl_legacy_migration",
      JSON.stringify({
        version: 1,
        analysis: legacyProject,
        clarificationResponses: {},
        decisionLedger: [],
        editableBrief: {
          ...legacyProject.generated_brief,
          project_overview: "Saved user overview preserved",
        },
        checklist: [originalChecklist[0], originalChecklist[2], customItem],
        removedChecklistIds: ["DEL-002"],
        updatedAt: new Date().toISOString(),
      })
    );
    const loaded = loadPersistedProject("anl_legacy_migration");
    expect(loaded).not.toBeNull();
    expect(loaded!.editableBrief?.project_overview).toBe(
      "Saved user overview preserved"
    );
    expect(loaded!.removedChecklistIds).toEqual([
      getChecklistDeletionKey(originalChecklist[1]),
    ]);
  });

  it("preserves deleted checklist items and unrelated DEL-xxx items end-to-end across shifted rebuilds and reload", async () => {
    const base = makeProjectAnalysis(
      "anl_del_shift_ui",
      "Shift UI Store",
      "Build checkout flow and release soon."
    );
    const proj: AnalysisResponse = {
      ...base,
      deliverables_checklist: [
        {
          id: "DEL-001",
          title: "Shift UI Store Core Deliverable",
          confirmed: true,
          status_label: "Confirmed",
          source_requirement_id: "REQ-001",
          completed: false,
        },
        {
          id: "DEL-002",
          title: "Fast Launch Expectation (To be confirmed)",
          confirmed: false,
          status_label: "To be confirmed",
          source_requirement_id: "REQ-002",
          completed: false,
        },
        {
          id: "DEL-003",
          title: "Payment Provider Integration (To be confirmed)",
          confirmed: false,
          status_label: "To be confirmed",
          source_requirement_id: null,
          completed: false,
        },
      ],
    };

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: "ok",
              service: "BriefReady API",
              version: "0.2.0",
              gemini_configured: true,
              gemini_model: "gemini-3.5-flash-lite",
              config_message: null,
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith("/ready")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ready: true,
              app_env: "test",
              checks: { gemini_configured: true },
              issues: [],
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith("/api/samples")) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
      if (url.endsWith("/api/analyze")) {
        return Promise.resolve(new Response(JSON.stringify(proj), { status: 200 }));
      }
      if (url.endsWith("/api/brief/rebuild")) {
        // Server rebuild shifts DEL-002 to the newly confirmed Payment Provider item,
        // and reassigns Fast Launch Expectation (REQ-002) to DEL-003!
        return Promise.resolve(
          new Response(
            JSON.stringify({
              counts: {
                confirmed_requirements: 1,
                unclear_requirements: 1,
                missing_decisions: 1,
                potential_contradictions: 0,
              },
              generated_brief: {
                ...proj.generated_brief,
                project_overview: "Server text that must not overwrite manual edit",
                confirmed_requirements: [
                  "[REQ-001] Shift UI Store Core Deliverable",
                  "[Confirmed Decision DEC-001] Payment Provider Integration -> Client response: Stripe",
                ],
              },
              deliverables_checklist: [
                {
                  id: "DEL-001",
                  title: "Shift UI Store Core Deliverable",
                  confirmed: true,
                  status_label: "Confirmed",
                  source_requirement_id: "REQ-001",
                  completed: false,
                },
                {
                  id: "DEL-002",
                  title: "Payment Provider Integration: Stripe",
                  confirmed: true,
                  status_label: "Confirmed",
                  source_requirement_id: null,
                  completed: false,
                },
                {
                  id: "DEL-003",
                  title: "Fast Launch Expectation (To be confirmed)",
                  confirmed: false,
                  status_label: "To be confirmed",
                  source_requirement_id: "REQ-002",
                  completed: false,
                },
              ],
            }),
            { status: 200 }
          )
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const view = render(
      <AnalysisProvider>
        <RequestWorkspace />
        <DecisionLedgerView />
        <EditableBriefView />
      </AnalysisProvider>
    );

    fireEvent.change(screen.getByLabelText(/Original Client Message/i), {
      target: { value: proj.original_request },
    });
    fireEvent.click(
      screen.getByLabelText(
        /Your project request will be processed using the Google Gemini API/i
      )
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Analyse Request/i })
      ).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /Analyse Request/i }));
    await waitFor(() => {
      expect(
        screen.getByText("Fast Launch Expectation (To be confirmed)")
      ).toBeInTheDocument();
    });

    // 1. Edit overview, add custom item, check DEL-001, and delete server item DEL-002 (REQ-002)
    fireEvent.change(screen.getByLabelText("1. Project Overview"), {
      target: { value: "Preserved manual brief overview." },
    });
    fireEvent.change(
      screen.getByPlaceholderText(/Add deliverable checklist item/i),
      { target: { value: "User Custom Gate" } }
    );
    fireEvent.click(screen.getByRole("button", { name: /Add Item/i }));
    const del1Checkbox = screen
      .getByText("Shift UI Store Core Deliverable")
      .closest("label")
      ?.querySelector("input[type='checkbox']") as HTMLInputElement;
    fireEvent.click(del1Checkbox);
    expect(del1Checkbox.checked).toBe(true);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove Fast Launch Expectation (To be confirmed)",
      })
    );
    expect(
      screen.queryByText("Fast Launch Expectation (To be confirmed)")
    ).not.toBeInTheDocument();

    // 2. Confirm DEC-001 -> rebuild assigns DEL-002 to unrelated Payment Provider Integration: Stripe!
    fireEvent.change(
      screen.getByLabelText(/Explicit Client Confirmation Response/i),
      { target: { value: "Stripe" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirmed" }));

    await waitFor(() => {
      expect(
        screen.getByText("Payment Provider Integration: Stripe")
      ).toBeInTheDocument();
    });

    // Originally deleted REQ-002 item stays deleted even though server sent it as DEL-003!
    expect(
      screen.queryByText("Fast Launch Expectation (To be confirmed)")
    ).not.toBeInTheDocument();
    // Custom item, checked box, and manual brief overview all survived
    expect(screen.getByText("User Custom Gate")).toBeInTheDocument();
    expect(
      (
        screen
          .getByText("Shift UI Store Core Deliverable")
          .closest("label")
          ?.querySelector("input[type='checkbox']") as HTMLInputElement
      ).checked
    ).toBe(true);
    expect(
      (screen.getByLabelText("1. Project Overview") as HTMLTextAreaElement).value
    ).toBe("Preserved manual brief overview.");

    // Trigger a second transition (Deferred -> Confirmed) to confirm repeated rebuild produces zero duplicates
    fireEvent.click(screen.getByRole("button", { name: "Deferred" }));
    await waitFor(() => {
      expect(
        screen.getAllByText("Shift UI Store Core Deliverable")
      ).toHaveLength(1);
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmed" }));
    await waitFor(() => {
      expect(
        screen.getAllByText("Payment Provider Integration: Stripe")
      ).toHaveLength(1);
    });

    // 3. Reload persistence retains exact state
    view.unmount();
    render(
      <AnalysisProvider>
        <EditableBriefView />
      </AnalysisProvider>
    );
    await waitFor(() => {
      expect(
        screen.getByText("Payment Provider Integration: Stripe")
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByText("Fast Launch Expectation (To be confirmed)")
    ).not.toBeInTheDocument();
    expect(screen.getByText("User Custom Gate")).toBeInTheDocument();
    expect(
      (screen.getByLabelText("1. Project Overview") as HTMLTextAreaElement).value
    ).toBe("Preserved manual brief overview.");
  });
});
