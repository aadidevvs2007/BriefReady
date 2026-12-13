import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { AnalysisProvider } from "@/contexts/AnalysisContext";
import { LandingView } from "@/components/landing/LandingView";
import { RequestWorkspace } from "@/components/intake/RequestWorkspace";
import { ClarificationWorkspace } from "@/components/clarification/ClarificationWorkspace";
import { IntelligenceDashboard } from "@/components/analysis/IntelligenceDashboard";
import { DecisionLedgerView } from "@/components/ledger/DecisionLedgerView";
import { useBackendWakeup } from "@/hooks/useBackendWakeup";
import { savePersistedProject, clearAllPersistedProjects } from "@/lib/persistence";
import type { AnalysisResponse } from "@/types/analysis";

function healthOkResponse(appEnv = "production") {
  return new Response(
    JSON.stringify({
      status: "ok",
      service: "BriefReady API",
      version: "0.2.0",
      app_env: appEnv,
      gemini_configured: true,
      gemini_model: "gemini-3.5-flash-lite",
      config_message: null,
    }),
    { status: 200 }
  );
}

function readyOkResponse(ready = true, appEnv = "production") {
  return new Response(
    JSON.stringify({
      ready,
      app_env: appEnv,
      checks: { gemini_configured: true, redis_reachable: ready },
      issues: ready ? [] : ["Starting Redis store..."],
    }),
    { status: ready ? 200 : 503 }
  );
}

function HookHarness({
  pollIntervalMs = 3000,
  maxWaitMs = 90000,
  requestTimeoutMs = 8000,
}: {
  pollIntervalMs?: number;
  maxWaitMs?: number;
  requestTimeoutMs?: number;
}) {
  const { connectionState, attemptCount, retryConnection } = useBackendWakeup({
    pollIntervalMs,
    maxWaitMs,
    requestTimeoutMs,
  });
  return (
    <div>
      <span data-testid="hook-state">{connectionState}</span>
      <span data-testid="hook-attempts">{attemptCount}</span>
      <button type="button" onClick={retryConnection}>
        Hook Retry
      </button>
    </div>
  );
}

describe("API Cold-Start Wake-Up Lifecycle", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows 'You're connected!' immediately when API is already awake and makes zero Gemini calls", async () => {
    const calledUrls: string[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.endsWith("/health")) return Promise.resolve(healthOkResponse());
      if (url.endsWith("/ready")) return Promise.resolve(readyOkResponse(true));
      if (url.endsWith("/api/samples")) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AnalysisProvider>
        <LandingView />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("You're connected!")).toBeInTheDocument();
    });
    expect(
      screen.getByText(
        "BriefReady is ready. You can start creating your project brief."
      )
    ).toBeInTheDocument();
    // Homepage hero remains fully visible
    expect(
      screen.getByText("Understand the request before building the project.")
    ).toBeInTheDocument();
    // Strictly lightweight GET endpoints — zero /api/analyze calls
    expect(calledUrls.some((u) => u.includes("/api/analyze"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/brief/rebuild"))).toBe(false);
  });

  it("wakes sleeping API across multiple network errors, 503 responses, and malformed payloads, then connects automatically", async () => {
    vi.useFakeTimers();

    let healthCalls = 0;
    let readyCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        healthCalls += 1;
        if (healthCalls === 1) {
          return Promise.reject(new TypeError("Failed to fetch"));
        }
        if (healthCalls === 2) {
          return Promise.resolve(new Response("Service Waking", { status: 503 }));
        }
        if (healthCalls === 3) {
          return Promise.resolve(new Response("<html>Bad Gateway</html>", { status: 200 }));
        }
        return Promise.resolve(healthOkResponse());
      }
      if (url.endsWith("/ready")) {
        readyCalls += 1;
        if (readyCalls === 1) {
          return Promise.resolve(readyOkResponse(false, "production"));
        }
        if (readyCalls === 2) {
          return Promise.resolve(new Response("{not-json", { status: 200 }));
        }
        return Promise.resolve(readyOkResponse(true, "production"));
      }
      if (url.endsWith("/api/samples")) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AnalysisProvider>
        <LandingView />
      </AnalysisProvider>
    );

    // Attempt 1: Network error -> stays connecting
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("Waking up BriefReady")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Our demo server is starting up. This can take up to a minute on the first visit. Please keep this page open. We'll connect automatically."
      )
    ).toBeInTheDocument();

    // Attempt 2: HTTP 503 on /health -> stays connecting
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText("Waking up BriefReady")).toBeInTheDocument();

    // Attempt 3: Malformed HTML on /health 200 -> stays connecting
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText("Waking up BriefReady")).toBeInTheDocument();

    // Attempt 4: /health 200 ok, /ready 503 -> transitions cleanly to degraded
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(
      screen.getByText(/Server is responding, finishing startup/i)
    ).toBeInTheDocument();

    // Attempt 5: /ready returns malformed JSON -> stays degraded
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId("backend-connection-status")).toHaveAttribute(
      "data-state",
      "degraded"
    );

    // Attempt 6: /ready returns 200 { ready: true } -> transitions automatically to Ready
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText("You're connected!")).toBeInTheDocument();
    expect(healthCalls).toBe(6);
    expect(readyCalls).toBe(3);

    // Polling stops permanently after ready
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(healthCalls).toBe(6);
  });

  it("disables analysis and brief-rebuild POST actions while connecting, degraded, or error without auto-submitting on recovery", async () => {
    vi.useFakeTimers();

    const postCalls: string[] = [];
    let serverReady = false;
    let ready503 = false;

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") {
        postCalls.push(url);
      }
      if (url.endsWith("/health")) {
        if (!serverReady) {
          return Promise.reject(new TypeError("Sleeping"));
        }
        return Promise.resolve(healthOkResponse("production"));
      }
      if (url.endsWith("/ready")) {
        if (ready503) {
          return Promise.resolve(readyOkResponse(false, "production"));
        }
        return Promise.resolve(readyOkResponse(true, "production"));
      }
      if (url.endsWith("/api/samples")) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    // Seed persisted project so ClarificationWorkspace, Dashboard, and DecisionLedgerView also render
    clearAllPersistedProjects();
    const seededAnalysis: AnalysisResponse = {
      analysis_id: "anl_gate_001",
      mode: "sample_demo",
      model_used: null,
      original_request: "Build an e-commerce store with payment gateway.",
      project_type: "E-Commerce",
      project_summary: "E-commerce build.",
      counts: {
        confirmed_requirements: 1,
        unclear_requirements: 1,
        missing_decisions: 1,
        potential_contradictions: 0,
      },
      requirements: [
        {
          id: "REQ-001",
          title: "Online Storefront",
          description: "Build storefront",
          category: "deliverable",
          status: "UNCLEAR",
          proposed_status: "UNCLEAR",
          evidence_quote: "e-commerce store",
          evidence_matches: [{ start: 9, end: 25, matched_text: "e-commerce store" }],
          evidence_verified: true,
          verification_note: null,
          explanation: "Clarify scope",
          priority: "MEDIUM",
          manually_reviewed: false,
        },
      ],
      missing_decisions: [
        {
          id: "MD-001",
          title: "Payment Provider",
          category: "scope",
          reason: "Provider missing",
          priority: "HIGH",
          priority_reason: "Core dependency",
          suggested_question: "Which gateway?",
          related_requirement_ids: ["REQ-001"],
        },
      ],
      vague_terms: [],
      contradictions: [],
      dependencies: [],
      clarification_questions: [
        {
          id: "CLQ-001",
          question: "Which payment gateway?",
          reason: "Required",
          priority: "HIGH",
          related_decision_id: "MD-001",
          related_requirement_ids: ["REQ-001"],
          suggested_options: ["Stripe"],
        },
      ],
      deliverables_checklist: [],
      generated_brief: {
        project_overview: "E-commerce build.",
        project_objectives: ["Launch"],
        confirmed_requirements: ["None yet"],
        confirmed_deliverables: ["To be confirmed"],
        functional_features: ["Checkout"],
        constraints_and_deadlines: ["To be confirmed"],
        responsibilities: ["To be confirmed"],
        outstanding_decisions: ["[MD-001] Payment Provider"],
        draft_acceptance_criteria_suggestions: ["Pass checkout"],
        optional_ai_suggestions: [],
        traceability_notes: [],
      },
      analysis_warnings: [],
      disclosure: "Session disclosure.",
    };
    savePersistedProject({
      version: 1,
      analysis: seededAnalysis,
      clarificationResponses: {},
      decisionLedger: [],
      editableBrief: seededAnalysis.generated_brief,
      checklist: [],
      updatedAt: new Date().toISOString(),
    });

    render(
      <AnalysisProvider>
        <RequestWorkspace />
        <ClarificationWorkspace />
        <IntelligenceDashboard />
        <DecisionLedgerView />
      </AnalysisProvider>
    );

    // State 1: CONNECTING (/health fails)
    await act(async () => {
      await Promise.resolve();
    });

    const textarea = screen.getByLabelText(/Original Client Message/i);
    fireEvent.change(textarea, {
      target: { value: "Custom user request typed while waking." },
    });
    fireEvent.click(
      screen.getByLabelText(
        /Your project request will be processed using the Google Gemini API/i
      )
    );
    const analyzeBtn = screen.getByRole("button", { name: /Analyse Request/i });
    const confirmClarBtn = screen.getByRole("button", {
      name: /Mark Confirmed by Client & Update Brief/i,
    });
    const ledgerConfirmedBtn = screen.getByTestId("status-action-Confirmed");

    expect(analyzeBtn).toBeDisabled();
    expect(confirmClarBtn).toBeDisabled();
    expect(ledgerConfirmedBtn).toBeDisabled();
    expect(screen.getByTestId("backend-not-ready-hint")).toBeInTheDocument();
    expect(screen.getByTestId("ledger-backend-not-ready-hint")).toBeInTheDocument();

    // User can still type drafts in Clarification & Decision Ledger while connecting
    fireEvent.change(screen.getByLabelText(/Client Response \(Requires/i), {
      target: { value: "Stripe" },
    });
    expect((textarea as HTMLTextAreaElement).value).toBe(
      "Custom user request typed while waking."
    );

    // Attempting clicks cannot trigger any POST requests
    fireEvent.click(analyzeBtn);
    fireEvent.click(confirmClarBtn);
    fireEvent.click(ledgerConfirmedBtn);
    expect(postCalls).toEqual([]);

    // State 2: DEGRADED (/health 200 ok, /ready 503) -> actions STILL disabled & zero POSTs
    serverReady = true;
    ready503 = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId("backend-connection-status")).toHaveAttribute(
      "data-state",
      "degraded"
    );
    expect(analyzeBtn).toBeDisabled();
    expect(confirmClarBtn).toBeDisabled();
    expect(ledgerConfirmedBtn).toBeDisabled();
    expect(postCalls).toEqual([]);

    // State 3: READY (/ready 200 ready: true) -> actions re-enable automatically, ZERO automatic POSTs!
    ready503 = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId("backend-connection-status")).toHaveAttribute(
      "data-state",
      "ready"
    );
    expect(analyzeBtn).toBeEnabled();
    expect(confirmClarBtn).toBeEnabled();
    expect(ledgerConfirmedBtn).toBeEnabled();
    expect((textarea as HTMLTextAreaElement).value).toBe(
      "Custom user request typed while waking."
    );
    expect(postCalls).toEqual([]);
  });

  it("times out after 90 seconds, shows fallback UI, preserves user input, and recovers on manual Retry", async () => {
    vi.useFakeTimers();

    let shouldSucceed = false;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        if (!shouldSucceed) {
          return Promise.reject(new TypeError("Failed to fetch"));
        }
        return Promise.resolve(healthOkResponse());
      }
      if (url.endsWith("/ready")) {
        return Promise.resolve(readyOkResponse(true));
      }
      if (url.endsWith("/api/samples")) {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AnalysisProvider>
        <RequestWorkspace />
      </AnalysisProvider>
    );

    // Enter user message while API is waking up
    const textarea = screen.getByLabelText(/Original Client Message/i);
    fireEvent.change(textarea, {
      target: { value: "Build a custom B2B portal with SSO and billing." },
    });

    // Advance past 90 seconds cleanly
    for (let i = 0; i < 32; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
    }

    expect(
      screen.getByText("We're having trouble connecting to the demo server.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Please try again in a moment.")
    ).toBeInTheDocument();
    // User input preserved untouched across timeout
    expect((textarea as HTMLTextAreaElement).value).toBe(
      "Build a custom B2B portal with SSO and billing."
    );

    const callsAtTimeout = fetchMock.mock.calls.length;
    // Confirm polling stopped after 90s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12000);
    });
    expect(fetchMock.mock.calls.length).toBe(callsAtTimeout);

    // Now backend wakes up and user clicks Retry
    shouldSucceed = true;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("You're connected!")).toBeInTheDocument();
    expect((textarea as HTMLTextAreaElement).value).toBe(
      "Build a custom B2B portal with SSO and billing."
    );
  });

  it("prevents overlapping polling requests, aborts on unmount, and avoids duplicate loops under StrictMode re-renders", async () => {
    vi.useFakeTimers();

    let concurrent = 0;
    let maxConcurrent = 0;
    let totalHealthCalls = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        totalHealthCalls += 1;
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        return new Promise<Response>((resolve, reject) => {
          const onAbort = () => {
            concurrent -= 1;
            reject(new DOMException("Aborted", "AbortError"));
          };
          init?.signal?.addEventListener("abort", onAbort, { once: true });
          // Slow response taking 5000ms (> 3000ms poll interval) to prove no overlap occurs
          setTimeout(() => {
            init?.signal?.removeEventListener("abort", onAbort);
            concurrent -= 1;
            resolve(new Response("Starting", { status: 503 }));
          }, 5000);
        });
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender, unmount } = render(
      <React.StrictMode>
        <HookHarness pollIntervalMs={3000} maxWaitMs={90000} requestTimeoutMs={8000} />
      </React.StrictMode>
    );

    // Force multiple re-renders while initial slow probe is in flight
    rerender(
      <React.StrictMode>
        <HookHarness pollIntervalMs={3000} maxWaitMs={90000} requestTimeoutMs={8000} />
      </React.StrictMode>
    );

    // Advance 4000ms (< 5000ms response latency): must NOT overlap with a 2nd concurrent probe
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(maxConcurrent).toBe(1);

    // Advance past 5000ms + 3000ms cooldown = 4100ms more -> 2nd cycle begins sequentially
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    expect(maxConcurrent).toBe(1);
    const callsBeforeUnmount = totalHealthCalls;

    // Unmount aborts cleanly and schedules zero future polls
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20000);
    });
    expect(totalHealthCalls).toBe(callsBeforeUnmount);
  });

  it("allows non-Gemini cloud and decision operations when /ready is degraded solely due to missing Gemini configuration", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/health")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                status: "ok",
                service: "BriefReady API",
                version: "0.2.0",
                app_env: "production",
                gemini_configured: false,
                gemini_model: null,
                config_message: "GEMINI_API_KEY missing",
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/ready")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ready: false,
                app_env: "production",
                checks: {
                  gemini_configured: false,
                  turnstile_ready: true,
                  redis_configured: true,
                  redis_reachable: true,
                  hmac_secret_configured: true,
                  admin_usage_configured: true,
                  cors_configured: true,
                  allowed_hosts_configured: true,
                  supabase_auth_configured: true,
                  supabase_cloud_configured: true,
                },
                issues: ["GEMINI_API_KEY is not configured on the server."],
              }),
              { status: 503 }
            )
          );
        }
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      })
    );

    const sampleAnalysis: AnalysisResponse = {
      analysis_id: "anl_missing_gemini",
      mode: "sample_demo",
      model_used: "sample_demo",
      original_request: "Build a booking site with Stripe deposits.",
      project_type: "website",
      project_summary: "Booking site.",
      counts: {
        confirmed_requirements: 0,
        unclear_requirements: 1,
        missing_decisions: 1,
        potential_contradictions: 0,
      },
      requirements: [
        {
          id: "REQ-001",
          title: "Booking Flow",
          description: "Online scheduling",
          category: "functional",
          status: "UNCLEAR",
          proposed_status: "UNCLEAR",
          evidence_quote: "booking site",
          evidence_matches: [{ start: 8, end: 20, matched_text: "booking site" }],
          evidence_verified: true,
          verification_note: "Verified",
          explanation: "Missing timeline details.",
          priority: "HIGH",
          manually_reviewed: false,
        },
      ],
      missing_decisions: [],
      vague_terms: [],
      contradictions: [],
      dependencies: [],
      clarification_questions: [],
      deliverables_checklist: [],
      generated_brief: {
        project_overview: "Booking site.",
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
      disclosure: "Sample.",
    };
    savePersistedProject({
      version: 1,
      analysis: sampleAnalysis,
      clarificationResponses: {},
      decisionLedger: [
        {
          id: "DEC-001",
          projectId: "anl_missing_gemini",
          title: "Confirm launch deadline",
          category: "Timeline",
          impact: "HIGH",
          status: "Unresolved",
          whyItMatters: "Required for milestone plan.",
          evidenceQuote: "booking site",
          evidenceVerified: true,
          linkedRequirementIds: ["REQ-001"],
          linkedQuestionId: null,
          linkedMissingDecisionId: null,
          linkedContradictionId: null,
          clarificationQuestion: "What is the launch date?",
          clientResponse: "",
          decisionSummary: "",
          owner: "",
          notes: "",
          aiSuggestedOptions: [],
          createdAt: "2026-12-12T10:00:00Z",
          updatedAt: "2026-12-12T10:00:00Z",
          confirmedAt: null,
          history: [],
        },
      ],
      editableBrief: sampleAnalysis.generated_brief,
      checklist: [],
      editedBriefFields: {},
      removedChecklistIds: [],
      updatedAt: "2026-12-12T10:00:00Z",
    });

    render(
      <AnalysisProvider wakeupOptions={{ maxWaitMs: 0 }}>
        <DecisionLedgerView />
      </AnalysisProvider>
    );

    // Non-Gemini Decision Ledger controls unlock despite gemini_configured=false
    await waitFor(() => {
      expect(screen.getByTestId("status-action-Question Prepared")).not.toBeDisabled();
    });
  });
});
