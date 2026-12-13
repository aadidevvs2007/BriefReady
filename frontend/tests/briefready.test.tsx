import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AnalysisProvider } from "@/contexts/AnalysisContext";
import { LandingView } from "@/components/landing/LandingView";
import { RequestWorkspace } from "@/components/intake/RequestWorkspace";
import { IntelligenceDashboard } from "@/components/analysis/IntelligenceDashboard";
import { ClarificationWorkspace } from "@/components/clarification/ClarificationWorkspace";
import { EditableBriefView } from "@/components/brief/EditableBriefView";
import { formatBriefDocument } from "@/lib/exportBrief";
import type { AnalysisResponse } from "@/types/analysis";

const MOCK_ANALYSIS: AnalysisResponse = {
  analysis_id: "anl_test_001",
  mode: "live_gemini",
  model_used: "gemini-3.5-flash-lite",
  original_request:
    "Build a modern e-commerce website with fast search and fast checkout. Complete it ASAP.",
  project_type: "E-Commerce Website",
  project_summary: "E-commerce storefront with search and checkout requested ASAP.",
  counts: {
    confirmed_requirements: 1,
    unclear_requirements: 2,
    missing_decisions: 1,
    potential_contradictions: 1,
  },
  requirements: [
    {
      id: "REQ-001",
      title: "E-Commerce Website Deliverable",
      description: "Build an e-commerce website.",
      category: "deliverable",
      status: "CONFIRMED",
      proposed_status: "CONFIRMED",
      evidence_quote: "e-commerce website",
      evidence_matches: [
        { start: 15, end: 33, matched_text: "e-commerce website" },
      ],
      evidence_verified: true,
      verification_note: null,
      explanation: "Explicitly stated deliverable.",
      priority: "HIGH",
      manually_reviewed: false,
    },
    {
      id: "REQ-002",
      title: "Fast Performance",
      description: "Site should be fast across search and checkout.",
      category: "quality",
      status: "UNCLEAR",
      proposed_status: "UNCLEAR",
      evidence_quote: "fast",
      evidence_matches: [
        { start: 39, end: 43, matched_text: "fast" },
        { start: 55, end: 59, matched_text: "fast" },
      ],
      evidence_verified: true,
      verification_note: "Verified verbatim across 2 occurrences.",
      explanation: "Performance metric not quantified.",
      priority: "MEDIUM",
      manually_reviewed: false,
    },
    {
      id: "REQ-003",
      title: "ASAP Timeline",
      description: "Complete ASAP.",
      category: "deadline",
      status: "UNCLEAR",
      proposed_status: "UNCLEAR",
      evidence_quote: "ASAP",
      evidence_matches: [{ start: 81, end: 85, matched_text: "ASAP" }],
      evidence_verified: true,
      verification_note: null,
      explanation: "No calendar deadline supplied.",
      priority: "HIGH",
      manually_reviewed: false,
    },
  ],
  missing_decisions: [
    {
      id: "MIS-001",
      title: "Payment Gateway Provider",
      category: "technical",
      reason: "No payment provider selected.",
      priority: "HIGH",
      priority_reason: "Governs checkout architecture.",
      suggested_question: "Which payment gateway should be integrated?",
      related_requirement_ids: [],
    },
  ],
  vague_terms: [
    {
      id: "VAG-001",
      term: "modern",
      evidence_quote: "modern",
      evidence_matches: [{ start: 8, end: 14, matched_text: "modern" }],
      needs_clarification: true,
      reason: "Visual style unspecified.",
      suggested_clarification: "Share 2-3 reference websites.",
      related_requirement_ids: [],
    },
  ],
  contradictions: [
    {
      id: "CON-001",
      description: "Sample potential conflict for testing review UI.",
      requirement_ids: ["REQ-001", "REQ-003"],
      supporting_evidence: [
        {
          requirement_id: "REQ-001",
          quote: "e-commerce website",
          evidence_matches: [
            { start: 15, end: 33, matched_text: "e-commerce website" },
          ],
        },
        {
          requirement_id: "REQ-003",
          quote: "ASAP",
          evidence_matches: [{ start: 81, end: 85, matched_text: "ASAP" }],
        },
      ],
      suggested_resolution_question: "Can scope be phased for an urgent launch?",
      needs_human_review: true,
      status_label: "Potential contradiction — needs review",
    },
  ],
  dependencies: [
    {
      id: "DEP-001",
      source_id: "REQ-001",
      source_label: "E-Commerce Website Deliverable",
      target_id: "MIS-001",
      target_label: "Payment Gateway Provider",
      relationship: "Payment functionality -> Payment gateway -> Payment methods",
      impact_explanation: "Checkout depends on gateway choice.",
    },
  ],
  clarification_questions: [
    {
      id: "CLQ-001",
      question: "Which payment gateway should be integrated?",
      reason: "Governs checkout architecture.",
      priority: "HIGH",
      related_decision_id: "MIS-001",
      related_requirement_ids: [],
      suggested_options: ["Stripe", "PayPal"],
    },
  ],
  deliverables_checklist: [
    {
      id: "DEL-001",
      title: "E-Commerce Website Deliverable",
      confirmed: true,
      status_label: "Confirmed",
      source_requirement_id: "REQ-001",
      completed: false,
    },
  ],
  generated_brief: {
    project_overview: "E-commerce storefront requested ASAP.",
    project_objectives: ["Deliver online storefront"],
    confirmed_requirements: ["[REQ-001] E-Commerce Website Deliverable"],
    confirmed_deliverables: ["[REQ-001] E-Commerce Website Deliverable"],
    functional_features: ["Search & Checkout — To be confirmed"],
    constraints_and_deadlines: ["[REQ-003] ASAP Timeline: To be confirmed"],
    responsibilities: ["To be confirmed"],
    outstanding_decisions: ["[MIS-001 - HIGH] Payment Gateway Provider: To be confirmed"],
    draft_acceptance_criteria_suggestions: [
      "[Draft AI Suggestion — Requires Client Review] Sandbox checkout succeeds.",
    ],
    optional_ai_suggestions: ["Consider Stripe for fastest integration."],
    traceability_notes: ['REQ-001 (CONFIRMED): "e-commerce website"'],
  },
  analysis_warnings: [],
  disclosure: "Processed by Google Gemini during active session.",
};

describe("BriefReady Frontend Workflows", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders landing page with CTA links to workspace, 5-stage overview, and disclosure", () => {
    render(<LandingView />);
    expect(
      screen.getByText("Understand the request before building the project.")
    ).toBeInTheDocument();
    const primaryCtas = screen.getAllByRole("link", {
      name: /Start a Project/i,
    });
    expect(primaryCtas.length).toBeGreaterThanOrEqual(1);
    expect(primaryCtas[0]).toHaveAttribute("href", "/workspace");
    const exampleCtas = screen.getAllByRole("link", {
      name: /Try an Example/i,
    });
    expect(exampleCtas.length).toBeGreaterThanOrEqual(1);
    expect(exampleCtas[0]).toHaveAttribute(
      "href",
      "/workspace?sample=sample-vague-ecommerce"
    );
    expect(screen.getByText("BriefReady Intelligence")).toBeInTheDocument();
    expect(screen.getAllByText("Decision Ledger").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText("Scope Risk & Readiness Meter")
    ).toBeInTheDocument();
    expect(screen.getByText(/Google Gemini API/i)).toBeInTheDocument();
  });

  it("preserves user input on API failure and shows loading indicator", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: "ok",
              service: "BriefReady API",
              version: "0.1.0",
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
        return new Promise<Response>((resolve) =>
          setTimeout(
            () =>
              resolve(
                new Response(
                  JSON.stringify({
                    detail: {
                      code: "GEMINI_PROVIDER_ERROR",
                      message: "Gemini API unavailable.",
                      preserve_input: true,
                    },
                  }),
                  { status: 502 }
                )
              ),
            30
          )
        );
      }
      return Promise.reject(new Error("Unexpected fetch"));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AnalysisProvider>
        <RequestWorkspace />
      </AnalysisProvider>
    );

    const textarea = screen.getByLabelText(/Original Client Message/i);
    fireEvent.change(textarea, {
      target: { value: "Build a custom booking portal for 50 therapists." },
    });

    const submitBtn = screen.getByRole("button", { name: /Analyse Request/i });
    expect(submitBtn).toBeDisabled();

    const privacyCheckbox = screen.getByLabelText(
      /Your project request will be processed using the Google Gemini API/i
    );
    fireEvent.click(privacyCheckbox);
    await waitFor(() => {
      expect(submitBtn).toBeEnabled();
    });
    fireEvent.click(submitBtn);

    expect(screen.getByText(/Analysing Request/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/Gemini API unavailable\./i)).toBeInTheDocument();
    });
    expect((textarea as HTMLTextAreaElement).value).toBe(
      "Build a custom booking portal for 50 therapists."
    );
  });

  it("renders dashboard counts, tabs, evidence highlighting, manual review, clarification & brief export", async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText: writeTextMock },
    });

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: "ok",
              service: "BriefReady API",
              version: "0.1.0",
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
        return Promise.resolve(
          new Response(JSON.stringify(MOCK_ANALYSIS), { status: 200 })
        );
      }
      if (url.endsWith("/api/brief/rebuild")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              counts: {
                confirmed_requirements: 2,
                unclear_requirements: 1,
                missing_decisions: 1,
                potential_contradictions: 1,
              },
              generated_brief: {
                ...MOCK_ANALYSIS.generated_brief,
                confirmed_requirements: [
                  "[REQ-001] E-Commerce Website Deliverable",
                  "[Confirmed via CLQ-001] Which payment gateway should be integrated? -> Client response: Stripe",
                ],
              },
              deliverables_checklist: MOCK_ANALYSIS.deliverables_checklist,
            }),
            { status: 200 }
          )
        );
      }
      return Promise.reject(new Error("Unexpected fetch"));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AnalysisProvider>
        <RequestWorkspace />
        <IntelligenceDashboard />
        <ClarificationWorkspace />
        <EditableBriefView />
      </AnalysisProvider>
    );

    const textarea = screen.getByLabelText(/Original Client Message/i);
    fireEvent.change(textarea, {
      target: { value: MOCK_ANALYSIS.original_request },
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
      expect(screen.getByTestId("count-confirmed")).toHaveTextContent("1");
    });
    expect(screen.getByTestId("count-unclear")).toHaveTextContent("2");
    expect(screen.getByTestId("count-missing")).toHaveTextContent("1");
    expect(screen.getByTestId("count-contradictions")).toHaveTextContent("1");

    // Switch to Requirements tab and click REQ-002 ("fast", 2 occurrences)
    fireEvent.click(screen.getByRole("tab", { name: "Requirements" }));
    fireEvent.click(screen.getByText("Fast Performance"));
    const highlights = screen.getAllByTestId("evidence-highlight");
    expect(highlights).toHaveLength(2);
    expect(highlights[0]).toHaveTextContent("fast");

    // Manual classification review on REQ-002
    const confirmButtons = screen.getAllByRole("button", {
      name: "Mark Confirmed",
    });
    fireEvent.click(confirmButtons[1]);
    await waitFor(() => {
      expect(screen.getByTestId("count-confirmed")).toHaveTextContent("2");
    });

    // Switch through Evidence, Decisions, Contradictions tabs
    fireEvent.click(screen.getByRole("tab", { name: "Evidence" }));
    expect(screen.getByText("Evidence Verification Audit Table")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Decisions" }));
    expect(
      screen.getByRole("heading", {
        name: "Payment Gateway Provider",
      })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Contradictions" }));
    expect(screen.getByText(/Potential contradiction — needs review/i)).toBeInTheDocument();

    // Clarification workspace: developer note vs client confirmation
    const devNoteInput = screen.getByLabelText(/Developer Personal Notes/i);
    fireEvent.change(devNoteInput, { target: { value: "Internal estimate: 3 days" } });
    fireEvent.click(screen.getByRole("button", { name: "Stripe" }));
    fireEvent.click(
      screen.getByRole("button", { name: /Mark Confirmed by Client/i })
    );
    await waitFor(() => {
      expect(screen.getByText("Recorded in brief")).toBeInTheDocument();
    });

    // Editable brief: edit overview, checklist add/toggle, copy brief
    const overviewInput = screen.getByLabelText("1. Project Overview");
    fireEvent.change(overviewInput, {
      target: { value: "Updated overview for client sign-off." },
    });
    expect((overviewInput as HTMLTextAreaElement).value).toBe(
      "Updated overview for client sign-off."
    );

    const objectivesInput = screen.getByLabelText("2. Project Objectives");
    fireEvent.change(objectivesInput, {
      target: { value: "Deliver online storefront\nSupport mobile browsers" },
    });
    expect((objectivesInput as HTMLTextAreaElement).value).toBe(
      "Deliver online storefront\nSupport mobile browsers"
    );
    fireEvent.change(objectivesInput, {
      target: { value: "Deliver online storefront\n" },
    });
    expect((objectivesInput as HTMLTextAreaElement).value).toBe(
      "Deliver online storefront\n"
    );

    const addInput = screen.getByPlaceholderText(/Add deliverable checklist item/i);
    fireEvent.change(addInput, { target: { value: "Deployment runbook" } });
    fireEvent.click(screen.getByRole("button", { name: /Add Item/i }));
    expect(screen.getByText("Deployment runbook")).toBeInTheDocument();

    const checkbox = screen
      .getByText("Deployment runbook")
      .closest("label")
      ?.querySelector("input[type='checkbox']") as HTMLInputElement;
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Export Brief/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Copy Full Brief/i }));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalled();
    });
  });

  it("formats markdown and plain-text brief exports accurately", () => {
    const md = formatBriefDocument({
      projectType: MOCK_ANALYSIS.project_type,
      mode: "live_gemini",
      brief: MOCK_ANALYSIS.generated_brief,
      checklist: MOCK_ANALYSIS.deliverables_checklist,
      questions: MOCK_ANALYSIS.clarification_questions,
      responses: {},
      format: "markdown",
    });
    expect(md).toContain("# BriefReady Project Brief");
    expect(md).toContain("## 8. Outstanding Decisions (To Be Confirmed)");
    expect(md).toContain("## Draft Acceptance Criteria Suggestions");

    const txt = formatBriefDocument({
      projectType: MOCK_ANALYSIS.project_type,
      mode: "sample_demo",
      brief: MOCK_ANALYSIS.generated_brief,
      checklist: MOCK_ANALYSIS.deliverables_checklist,
      questions: MOCK_ANALYSIS.clarification_questions,
      responses: {},
      format: "text",
    });
    expect(txt).toContain("BRIEFREADY PROJECT BRIEF");
    expect(txt).toContain("Illustrative Sample Demonstration Mode");
  });

  it("displays Retry-After guidance on HTTP 429 rate-limit responses while keeping input intact", async () => {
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
              turnstile_enabled: false,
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
        return Promise.resolve(
          new Response(
            JSON.stringify({
              detail: {
                code: "CLIENT_RATE_LIMIT_EXCEEDED",
                message: "Too many analysis requests from your connection.",
                retry_after: 42,
                preserve_input: true,
              },
            }),
            { status: 429, headers: { "Retry-After": "42" } }
          )
        );
      }
      return Promise.reject(new Error("Unexpected fetch"));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AnalysisProvider>
        <RequestWorkspace />
      </AnalysisProvider>
    );

    const textarea = screen.getByLabelText(/Original Client Message/i);
    fireEvent.change(textarea, {
      target: { value: "Create a 3-page website for our bakery." },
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
      expect(screen.getByText(/42 second\(s\)/i)).toBeInTheDocument();
    });
    expect((textarea as HTMLTextAreaElement).value).toBe(
      "Create a 3-page website for our bakery."
    );
  });
});
