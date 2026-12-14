import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const mockPush = vi.fn();
const mockReplace = vi.fn();
let mockPathname = "/projects";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    refresh: vi.fn(),
  }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(),
}));

let mockAuthState: any = null;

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
import { ProjectsOverview } from "@/components/projects/ProjectsOverview";
import type {
  AnalysisResponse,
  CloudProjectRecord,
  CloudProjectSummary,
} from "@/types/analysis";

function healthOk() {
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

function readyOk() {
  return new Response(
    JSON.stringify({
      ready: true,
      app_env: "development",
      checks: { gemini_configured: true, redis_reachable: true },
      issues: [],
    }),
    { status: 200 }
  );
}

function makeSampleAnalysis(id: string): AnalysisResponse {
  return {
    analysis_id: id,
    mode: "sample_demo",
    model_used: "sample-demo-deterministic",
    project_type: "Web Portal",
    project_summary: `Summary for ${id}`,
    original_request: `Original request for ${id}`,
    counts: {
      confirmed_requirements: 1,
      unclear_requirements: 0,
      missing_decisions: 0,
      potential_contradictions: 0,
    },
    requirements: [
      {
        id: "REQ-001",
        title: "Portal access",
        description: "Authenticated portal access.",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        category: "deliverable",
        evidence_quote: "portal",
        evidence_verified: true,
        evidence_matches: [],
        verification_note: null,
        explanation: "Explicit.",
        priority: "HIGH",
        manually_reviewed: false,
      },
    ],
    missing_decisions: [],
    vague_terms: [],
    contradictions: [],
    dependencies: [],
    clarification_questions: [],
    generated_brief: {
      project_overview: `Overview for ${id}`,
      project_objectives: ["Deliver portal"],
      confirmed_requirements: ["REQ-001"],
      confirmed_deliverables: ["Portal"],
      functional_features: [],
      constraints_and_deadlines: [],
      responsibilities: [],
      outstanding_decisions: [],
      draft_acceptance_criteria_suggestions: [],
      optional_ai_suggestions: [],
      traceability_notes: [],
    },
    deliverables_checklist: [
      {
        id: "DEL-001",
        title: "Portal",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-001",
        completed: false,
      },
    ],
    analysis_warnings: [],
    disclosure: "Disclosure",
  };
}

function makeCloudRecord(
  id: string,
  name: string,
  version = 1
): CloudProjectRecord {
  const analysis = makeSampleAnalysis(id);
  return {
    id,
    owner_id: "user-a",
    project_name: name,
    project_type: "Web Portal",
    snippet: "Build portal...",
    schema_version: 1,
    version,
    readiness_score: 85,
    readiness_classification: "Ready for Agreement",
    unresolved_decisions: 0,
    total_decisions: 0,
    is_example: false,
    created_at: "2026-04-01T10:00:00Z",
    updated_at: "2026-04-01T10:05:00Z",
    state: {
      version: 1,
      projectTitle: name,
      analysis,
      clarificationResponses: {},
      decisionLedger: [],
      editableBrief: { ...analysis.generated_brief },
      checklist: [...analysis.deliverables_checklist],
      editedBriefFields: {},
      removedChecklistIds: [],
      briefMergeConflicts: [],
      updatedAt: "2026-04-01T10:05:00Z",
    },
  };
}

function TestWorkspaceControls() {
  const {
    analysis,
    editableBrief,
    cloudSyncStatus,
    activeCloudVersion,
    updateBriefField,
    openCloudProject,
    saveCurrentProjectToCloud,
  } = useAnalysis();
  return (
    <div>
      <span data-testid="active-project-id">{analysis?.analysis_id ?? "none"}</span>
      <span data-testid="active-project-ver">
        {activeCloudVersion ?? "null"}
      </span>
      <span data-testid="active-sync-status">{cloudSyncStatus}</span>
      <span data-testid="active-overview">
        {editableBrief?.project_overview ?? ""}
      </span>
      <button
        type="button"
        data-testid="edit-overview-btn"
        onClick={() =>
          updateBriefField("project_overview", "Edited unsaved overview")
        }
      >
        Edit Overview
      </button>
      <button
        type="button"
        data-testid="edit-overview-second-btn"
        onClick={() =>
          updateBriefField("project_overview", "Second rapid edit")
        }
      >
        Edit Overview 2
      </button>
      <button
        type="button"
        data-testid="trigger-save-now-btn"
        onClick={() => void saveCurrentProjectToCloud()}
      >
        Trigger Save Now
      </button>
      <button
        type="button"
        data-testid="open-slow-b-btn"
        onClick={() => void openCloudProject("proj-b")}
      >
        Direct Open B
      </button>
      <button
        type="button"
        data-testid="open-fast-c-btn"
        onClick={() => void openCloudProject("proj-c")}
      >
        Direct Open C
      </button>
    </div>
  );
}

describe("Unsaved Changes & Project Switching Protection", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockPush.mockReset();
    mockReplace.mockReset();
    mockPathname = "/projects";
    mockAuthState = {
      isSupabaseEnabled: true,
      passwordRecoveryEnabled: false,
      isLoadingSession: false,
      user: { id: "user-a", email: "alice@example.com", displayName: "Alice" },
      accessToken: "token-a",
      sessionExpiredNotice: null,
      clearSessionExpiredNotice: vi.fn(),
      signInWithPassword: vi.fn(),
      signUpWithPassword: vi.fn(),
      requestPasswordReset: vi.fn(),
      updatePassword: vi.fn(),
      signOut: vi.fn().mockResolvedValue({ ok: true, error: null }),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("prompts Save/Discard/Stay on project switch with unsaved edits, supports Stay, keeps project on Save failure, and switches after Save succeeds", async () => {
    const recA = makeCloudRecord("proj-a", "Alpha Project", 1);
    const recB = makeCloudRecord("proj-b", "Beta Project", 1);
    const summaryA: CloudProjectSummary = { ...recA };
    const summaryB: CloudProjectSummary = { ...recB };

    let failPutOnce = true;
    const savedOverviews: string[] = [];
    const openedTargets: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.endsWith("/health")) return healthOk();
        if (url.endsWith("/ready")) return readyOk();
        if (url.endsWith("/api/samples")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.endsWith("/api/projects") && method === "GET") {
          return new Response(
            JSON.stringify({ projects: [summaryA, summaryB] }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/projects/proj-a") && method === "GET") {
          return new Response(JSON.stringify(recA), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-b") && method === "GET") {
          openedTargets.push("proj-b");
          return new Response(JSON.stringify(recB), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-a/revisions")) {
          return new Response(
            JSON.stringify({
              project_id: "proj-a",
              current_revision_id: "rev_1",
              current_project_version: recA.version,
              revisions: [],
            }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/projects/proj-b/revisions")) {
          return new Response(
            JSON.stringify({
              project_id: "proj-b",
              current_revision_id: "rev_b1",
              current_project_version: 1,
              revisions: [],
            }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/projects/proj-a") && method === "PUT") {
          if (failPutOnce) {
            failPutOnce = false;
            return new Response(
              JSON.stringify({
                detail: {
                  code: "CLOUD_STORAGE_UNAVAILABLE",
                  message: "Transient cloud error.",
                },
              }),
              { status: 503 }
            );
          }
          const body = JSON.parse(String(init?.body || "{}"));
          savedOverviews.push(body.state?.editableBrief?.project_overview ?? "");
          recA.version = 2;
          recA.state = body.state;
          return new Response(JSON.stringify(recA), { status: 200 });
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <TestWorkspaceControls />
        <ProjectsOverview />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Alpha Project")).toBeInTheDocument();
      expect(screen.getByText("Beta Project")).toBeInTheDocument();
    });

    // Open Alpha initially (saved, zero unsaved prompt)
    const openButtons = screen.getAllByRole("button", { name: "Open Project" });
    fireEvent.click(openButtons[0]);
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent(
        "proj-a"
      );
      expect(screen.getByTestId("active-sync-status")).toHaveTextContent(
        "saved"
      );
    });

    // When cleanly saved, beforeunload does NOT block closing/refreshing
    const savedUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(savedUnload);
    expect(savedUnload.defaultPrevented).toBe(false);

    // Edit overview -> pending unsaved changes
    fireEvent.click(screen.getByTestId("edit-overview-btn"));
    expect(screen.getByTestId("active-sync-status")).toHaveTextContent(
      "pending"
    );

    // beforeunload protects against losing pending edits
    const pendingUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(pendingUnload);
    expect(pendingUnload.defaultPrevented).toBe(true);

    // Try opening Beta -> UnsavedProjectSwitchModal opens (does NOT fetch proj-b yet)
    fireEvent.click(
      screen.getAllByRole("button", { name: "Open Project" })[1]
    );
    expect(
      screen.getByTestId("unsaved-project-switch-modal")
    ).toBeInTheDocument();
    expect(openedTargets).toEqual([]);

    // Stay keeps Alpha open and edits intact
    fireEvent.click(screen.getByTestId("unsaved-switch-stay-btn"));
    expect(
      screen.queryByTestId("unsaved-project-switch-modal")
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("active-project-id")).toHaveTextContent(
      "proj-a"
    );
    expect(screen.getByTestId("active-overview")).toHaveTextContent(
      "Edited unsaved overview"
    );

    // Open Beta again -> click Save & Continue while first PUT returns 503
    fireEvent.click(
      screen.getAllByRole("button", { name: "Open Project" })[1]
    );
    fireEvent.click(screen.getByTestId("unsaved-switch-save-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("unsaved-switch-error")).toBeInTheDocument();
    });
    expect(screen.getByTestId("active-project-id")).toHaveTextContent(
      "proj-a"
    );
    expect(screen.getByTestId("active-overview")).toHaveTextContent(
      "Edited unsaved overview"
    );
    expect(openedTargets).toEqual([]);

    // Retry Save & Continue -> succeeds (200 PUT) -> switches cleanly to Beta
    fireEvent.click(screen.getByTestId("unsaved-switch-save-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent(
        "proj-b"
      );
    });
    expect(savedOverviews).toEqual(["Edited unsaved overview"]);
    expect(openedTargets).toEqual(["proj-b"]);

    // Switching back when saved shows zero prompt
    fireEvent.click(
      screen.getAllByRole("button", { name: "Open Project" })[0]
    );
    expect(
      screen.queryByTestId("unsaved-project-switch-modal")
    ).not.toBeInTheDocument();
  });

  it("Scenario 1 & 3: cancels queued unsent edits without PUT, and allows Discard cleanly after definite 422 pre-persistence rejection", async () => {
    const backendDb: Record<string, CloudProjectRecord> = {
      "proj-a": makeCloudRecord("proj-a", "Alpha Project", 1),
      "proj-b": makeCloudRecord("proj-b", "Beta Project", 1),
    };
    const putCalls: string[] = [];
    let rejectNextPut422 = false;
    let resolveRejectedPut: ((res: Response) => void) | null = null;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.endsWith("/health")) return healthOk();
        if (url.endsWith("/ready")) return readyOk();
        if (url.endsWith("/api/samples")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.endsWith("/api/projects") && method === "GET") {
          return new Response(
            JSON.stringify({ projects: Object.values(backendDb) }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/projects/proj-a") && method === "GET") {
          return new Response(JSON.stringify(backendDb["proj-a"]), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-b") && method === "GET") {
          return new Response(JSON.stringify(backendDb["proj-b"]), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-a") && method === "PUT") {
          const body = JSON.parse(String(init?.body || "{}"));
          putCalls.push(body.state?.editableBrief?.project_overview ?? "");
          if (rejectNextPut422) {
            return new Promise<Response>((resolve) => {
              resolveRejectedPut = resolve;
            });
          }
          return new Response(JSON.stringify(backendDb["proj-a"]), { status: 200 });
        }
        if (url.includes("/revisions")) {
          return new Response(
            JSON.stringify({
              project_id: "proj",
              current_revision_id: "rev_1",
              current_project_version: 1,
              revisions: [],
            }),
            { status: 200 }
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <TestWorkspaceControls />
        <ProjectsOverview />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Alpha Project")).toBeInTheDocument();
    });

    // Open Alpha
    fireEvent.click(screen.getAllByRole("button", { name: "Open Project" })[0]);
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-a");
    });

    // Scenario 1: Queued edit (HTTP has NOT started) -> Discard cancels timer -> zero PUTs, backend stays v1
    fireEvent.click(screen.getByTestId("edit-overview-btn"));
    expect(screen.getByTestId("active-sync-status")).toHaveTextContent("pending");
    fireEvent.click(screen.getAllByRole("button", { name: "Open Project" })[1]);
    fireEvent.click(screen.getByTestId("unsaved-switch-discard-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-b");
    });
    expect(putCalls).toEqual([]);
    expect(backendDb["proj-a"].version).toBe(1);
    expect(backendDb["proj-a"].state.editableBrief?.project_overview).toBe("Overview for proj-a");

    // Reopen Alpha & test Scenario 3: In-flight PUT rejected with 422 before persistence
    fireEvent.click(screen.getAllByRole("button", { name: "Open Project" })[0]);
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-a");
    });

    rejectNextPut422 = true;
    fireEvent.click(screen.getByTestId("edit-overview-btn"));
    fireEvent.click(screen.getByTestId("trigger-save-now-btn"));
    await waitFor(() => {
      expect(resolveRejectedPut).not.toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: /New Project/i }));
    fireEvent.click(screen.getByTestId("unsaved-switch-discard-btn"));

    // Must wait while 422 PUT is still settling
    expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-a");

    await act(async () => {
      resolveRejectedPut?.(
        new Response(
          JSON.stringify({
            detail: { code: "VALIDATION_ERROR", message: "Rejected before persistence." },
          }),
          { status: 422 }
        )
      );
    });

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/workspace");
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("none");
    });
    expect(backendDb["proj-a"].version).toBe(1);
  });

  it("Scenario 2: waits for in-flight PUT to settle on Discard, treats persisted v2 as saved without revert, and discards only newer unsent edit", async () => {
    const backendDb: Record<string, CloudProjectRecord> = {
      "proj-a": makeCloudRecord("proj-a", "Alpha Project", 1),
      "proj-b": makeCloudRecord("proj-b", "Beta Project", 1),
    };
    const putOverviews: string[] = [];
    let resolveInFlightPut: ((res: Response) => void) | null = null;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.endsWith("/health")) return healthOk();
        if (url.endsWith("/ready")) return readyOk();
        if (url.endsWith("/api/samples")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.endsWith("/api/projects") && method === "GET") {
          return new Response(
            JSON.stringify({ projects: Object.values(backendDb) }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/projects/proj-a") && method === "GET") {
          return new Response(JSON.stringify(backendDb["proj-a"]), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-b") && method === "GET") {
          return new Response(JSON.stringify(backendDb["proj-b"]), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-a") && method === "PUT") {
          const body = JSON.parse(String(init?.body || "{}"));
          putOverviews.push(body.state?.editableBrief?.project_overview ?? "");
          return new Promise<Response>((resolve) => {
            resolveInFlightPut = (res: Response) => {
              if (res.status === 200) {
                backendDb["proj-a"] = {
                  ...backendDb["proj-a"],
                  version: Number(body.expected_version) + 1,
                  state: body.state,
                };
              }
              resolve(res);
            };
          });
        }
        if (url.includes("/revisions")) {
          return new Response(
            JSON.stringify({
              project_id: "proj",
              current_revision_id: "rev_1",
              current_project_version: 1,
              revisions: [],
            }),
            { status: 200 }
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <TestWorkspaceControls />
        <ProjectsOverview />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Alpha Project")).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Open Project" })[0]);
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-a");
    });

    // Edit 1 starts in-flight PUT #1
    fireEvent.click(screen.getByTestId("edit-overview-btn"));
    await waitFor(() => {
      expect(resolveInFlightPut).not.toBeNull();
    }, { timeout: 2000 });
    expect(screen.getByTestId("active-sync-status")).toHaveTextContent("saving");

    // Newer unsent Edit 2 happens while PUT #1 is still in flight
    fireEvent.click(screen.getByTestId("edit-overview-second-btn"));

    // User triggers switch to Beta -> clicks Discard Unsaved Changes
    fireEvent.click(screen.getAllByRole("button", { name: "Open Project" })[1]);
    fireEvent.click(screen.getByTestId("unsaved-switch-discard-btn"));

    // Navigation MUST NOT happen while PUT #1's outcome is unknown
    expect(screen.getByTestId("unsaved-switch-discard-btn")).toHaveTextContent("Checking Save Status...");
    expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-a");

    // Backend processes PUT #1 and returns 200 (v2 = "Edited unsaved overview")
    await act(async () => {
      const nextRec: CloudProjectRecord = {
        ...backendDb["proj-a"],
        version: 2,
        state: {
          ...backendDb["proj-a"].state,
          editableBrief: {
            ...backendDb["proj-a"].state.editableBrief!,
            project_overview: "Edited unsaved overview",
          },
        },
      };
      resolveInFlightPut?.(new Response(JSON.stringify(nextRec), { status: 200 }));
    });

    // Now Discard completes cleanly -> navigates to Beta; Edit 2 ("Second rapid edit") was NEVER sent!
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-b");
    });
    expect(putOverviews).toEqual(["Edited unsaved overview"]);
    expect(backendDb["proj-a"].version).toBe(2);
    expect(backendDb["proj-a"].state.editableBrief?.project_overview).toBe("Edited unsaved overview");

    // Reopening Alpha reflects persisted v2 accurately (no reverted v1 and no unsent Edit 2)
    fireEvent.click(screen.getAllByRole("button", { name: "Open Project" })[0]);
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-a");
      expect(screen.getByTestId("active-project-ver")).toHaveTextContent("2");
      expect(screen.getByTestId("active-overview")).toHaveTextContent("Edited unsaved overview");
    });
  });

  it("Scenario 4 & 5: reconciles ambiguous in-flight failures against server state, preserves edits if reconcile fails, and keeps late cross-project responses isolated", async () => {
    const recA = makeCloudRecord("proj-a", "Alpha Project", 1);
    const recB = makeCloudRecord("proj-b", "Beta Project", 1);
    const recC = makeCloudRecord("proj-c", "Gamma Project", 3);
    const backendDb: Record<string, CloudProjectRecord> = {
      "proj-a": recA,
      "proj-b": recB,
      "proj-c": recC,
    };

    let rejectPutAsNetworkTimeout: ((err: unknown) => void) | null = null;
    let resolveLatePutA: ((res: Response) => void) | null = null;
    let resolveSlowB: ((res: Response) => void) | null = null;
    let failGetA = true;
    let putMode: "network_timeout" | "late_after_switch" = "network_timeout";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.endsWith("/health")) return healthOk();
        if (url.endsWith("/ready")) return readyOk();
        if (url.endsWith("/api/samples")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.endsWith("/api/projects") && method === "GET") {
          return new Response(
            JSON.stringify({ projects: Object.values(backendDb) }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/projects/proj-a") && method === "GET") {
          if (failGetA) {
            return Promise.reject(new TypeError("Failed to fetch during reconcile"));
          }
          return new Response(JSON.stringify(backendDb["proj-a"]), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-b") && method === "GET") {
          if (putMode === "late_after_switch") {
            return new Promise<Response>((resolve) => {
              resolveSlowB = resolve;
            });
          }
          return new Response(JSON.stringify(backendDb["proj-b"]), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-c") && method === "GET") {
          return new Response(JSON.stringify(backendDb["proj-c"]), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-a") && method === "PUT") {
          const body = JSON.parse(String(init?.body || "{}"));
          if (putMode === "network_timeout") {
            return new Promise<Response>((_resolve, reject) => {
              rejectPutAsNetworkTimeout = () => {
                // Simulate backend actually committing v2 right before connection dropped!
                backendDb["proj-a"] = {
                  ...backendDb["proj-a"],
                  version: 2,
                  state: body.state,
                };
                reject(new TypeError("Network connection lost"));
              };
            });
          }
          return new Promise<Response>((resolve) => {
            resolveLatePutA = resolve;
          });
        }
        if (url.includes("/revisions")) {
          return new Response(
            JSON.stringify({
              project_id: "proj",
              current_revision_id: "rev_1",
              current_project_version: 1,
              revisions: [],
            }),
            { status: 200 }
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <TestWorkspaceControls />
        <ProjectsOverview />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Alpha Project")).toBeInTheDocument();
    });

    // Open Alpha cleanly (allow first GET)
    failGetA = false;
    fireEvent.click(screen.getAllByRole("button", { name: "Open Project" })[0]);
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-a");
    });

    // Scenario 4a: In-flight PUT drops connection (ambiguous), and reconcile GET ALSO fails -> keeps user on Alpha & preserves edits
    failGetA = true;
    fireEvent.click(screen.getByTestId("edit-overview-btn"));
    await waitFor(() => {
      expect(rejectPutAsNetworkTimeout).not.toBeNull();
    }, { timeout: 2000 });

    fireEvent.click(screen.getAllByRole("button", { name: "Open Project" })[1]);
    fireEvent.click(screen.getByTestId("unsaved-switch-discard-btn"));

    await act(async () => {
      rejectPutAsNetworkTimeout?.(new TypeError("Network lost"));
    });

    await waitFor(() => {
      expect(screen.getByTestId("unsaved-switch-error")).toHaveTextContent(
        /Could not verify whether your in-flight save reached cloud storage/i
      );
    });
    expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-a");
    expect(screen.getByTestId("active-overview")).toHaveTextContent("Edited unsaved overview");

    // Scenario 4b: Reconcile GET succeeds -> observes authoritative v2 from backend, clears unsent state, switches cleanly to Beta
    failGetA = false;
    fireEvent.click(screen.getByTestId("unsaved-switch-discard-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-b");
    });
    expect(backendDb["proj-a"].version).toBe(2);

    // Scenario 5: Late response after another project was opened directly & stale openCloudProject race
    putMode = "late_after_switch";
    fireEvent.click(screen.getAllByRole("button", { name: "Open Project" })[0]);
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-a");
    });

    fireEvent.click(screen.getByTestId("edit-overview-btn"));
    fireEvent.click(screen.getByTestId("trigger-save-now-btn"));
    await waitFor(() => {
      expect(resolveLatePutA).not.toBeNull();
    });

    // Stale openCloudProject race: start slow B, then fast C -> C wins even after slow B + late PUT A resolve
    fireEvent.click(screen.getByTestId("open-slow-b-btn"));
    fireEvent.click(screen.getByTestId("open-fast-c-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-c");
      expect(screen.getByTestId("active-project-ver")).toHaveTextContent("3");
    });

    await act(async () => {
      resolveSlowB?.(new Response(JSON.stringify(recB), { status: 200 }));
      resolveLatePutA?.(
        new Response(
          JSON.stringify({ ...backendDb["proj-a"], version: 99 }),
          { status: 200 }
        )
      );
    });

    expect(screen.getByTestId("active-project-id")).toHaveTextContent("proj-c");
    expect(screen.getByTestId("active-project-ver")).toHaveTextContent("3");
    expect(screen.getByTestId("active-sync-status")).toHaveTextContent("saved");
  });

  it("flushes trailing edits queued during an in-flight PUT before switching on Save & Continue", async () => {
    const recA = makeCloudRecord("proj-a", "Alpha Project", 1);
    const recB = makeCloudRecord("proj-b", "Beta Project", 1);

    let putCount = 0;
    let resolveFirstPut: ((res: Response) => void) | null = null;
    const savedPayloads: string[] = [];
    const openedTargets: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.endsWith("/health")) return healthOk();
        if (url.endsWith("/ready")) return readyOk();
        if (url.endsWith("/api/samples")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.endsWith("/api/projects") && method === "GET") {
          return new Response(
            JSON.stringify({ projects: [{ ...recA }, { ...recB }] }),
            { status: 200 }
          );
        }
        if (url.endsWith("/api/projects/proj-a") && method === "GET") {
          return new Response(JSON.stringify(recA), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-b") && method === "GET") {
          openedTargets.push("proj-b");
          return new Response(JSON.stringify(recB), { status: 200 });
        }
        if (url.endsWith("/api/projects/proj-a") && method === "PUT") {
          putCount += 1;
          const body = JSON.parse(String(init?.body || "{}"));
          savedPayloads.push(body.state?.editableBrief?.project_overview ?? "");
          recA.version += 1;
          recA.state = body.state;
          if (putCount === 1) {
            return new Promise<Response>((resolve) => {
              resolveFirstPut = resolve;
            });
          }
          return new Response(JSON.stringify(recA), { status: 200 });
        }
        if (url.includes("/revisions")) {
          return new Response(
            JSON.stringify({
              project_id: "proj",
              current_revision_id: "rev_1",
              current_project_version: 1,
              revisions: [],
            }),
            { status: 200 }
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <TestWorkspaceControls />
        <ProjectsOverview />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Alpha Project")).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getAllByRole("button", { name: "Open Project" })[0]
    );
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent(
        "proj-a"
      );
    });

    // First edit starts debounced in-flight PUT #1
    fireEvent.click(screen.getByTestId("edit-overview-btn"));
    await waitFor(
      () => {
        expect(resolveFirstPut).not.toBeNull();
      },
      { timeout: 2000 }
    );

    // Second edit arrives WHILE PUT #1 is still in flight
    fireEvent.click(screen.getByTestId("edit-overview-second-btn"));

    // User clicks Open Beta -> Save & Continue
    fireEvent.click(
      screen.getAllByRole("button", { name: "Open Project" })[1]
    );
    fireEvent.click(screen.getByTestId("unsaved-switch-save-btn"));

    // Target project must NOT open yet while PUT #1 + queued PUT #2 remain unconfirmed
    expect(openedTargets).toEqual([]);

    await act(async () => {
      resolveFirstPut?.(new Response(JSON.stringify(recA), { status: 200 }));
    });

    // Both edits flush sequentially, and ONLY after confirmed save does Beta open
    await waitFor(() => {
      expect(screen.getByTestId("active-project-id")).toHaveTextContent(
        "proj-b"
      );
    });
    expect(savedPayloads).toEqual([
      "Edited unsaved overview",
      "Second rapid edit",
    ]);
    expect(openedTargets).toEqual(["proj-b"]);
  });
});
