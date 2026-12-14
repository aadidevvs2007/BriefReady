import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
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

import { AnalysisProvider } from "@/contexts/AnalysisContext";
import { EditableBriefView } from "@/components/brief/EditableBriefView";
import type {
  AnalysisResponse,
  CloudProjectRecord,
  ProjectRevisionSummary,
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

function makeSampleState(
  overview: string,
  version: number,
  revisionId: string
): CloudProjectRecord {
  const analysis: AnalysisResponse = {
    analysis_id: "proj-rev-ui-1",
    mode: "sample_demo",
    model_used: "sample-demo-deterministic",
    project_type: "Web Portal",
    project_summary: overview,
    original_request: "Build a client onboarding portal.",
    counts: {
      confirmed_requirements: 1,
      unclear_requirements: 0,
      missing_decisions: 0,
      potential_contradictions: 0,
    },
    requirements: [
      {
        id: "REQ-001",
        title: "Client login",
        description: "Support secure client login.",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        category: "deliverable",
        evidence_quote: "client onboarding portal",
        evidence_verified: true,
        evidence_matches: [
          { matched_text: "client onboarding portal", start: 8, end: 32 },
        ],
        verification_note: null,
        explanation: "Explicitly stated.",
        priority: "HIGH",
        manually_reviewed: false,
      },
    ],
    vague_terms: [],
    missing_decisions: [],
    contradictions: [],
    dependencies: [],
    clarification_questions: [],
    generated_brief: {
      project_overview: overview,
      project_objectives: ["Deliver portal"],
      confirmed_requirements: ["Client login"],
      confirmed_deliverables: ["Auth setup"],
      functional_features: [],
      constraints_and_deadlines: [],
      responsibilities: [],
      outstanding_decisions: [],
      draft_acceptance_criteria_suggestions: ["Client signs in cleanly"],
      optional_ai_suggestions: [],
      traceability_notes: [],
    },
    deliverables_checklist: [
      {
        id: "DEL-001",
        source_requirement_id: "REQ-001",
        title: "Auth setup",
        status_label: "Confirmed",
        confirmed: true,
        completed: false,
        estimated_hours: 4,
      },
    ],
    analysis_warnings: [],
    disclosure: "Sample demo deterministic fixture.",
  };
  return {
    id: "proj-rev-ui-1",
    owner_id: "11111111-1111-4111-8111-111111111111",
    project_name: "Portal Brief",
    project_type: "Web Portal",
    snippet: "Build a client onboarding portal.",
    schema_version: 1,
    version,
    state_hash: "a".repeat(64),
    current_revision_id: revisionId,
    readiness_score: 85,
    readiness_classification: "Ready for Agreement",
    unresolved_decisions: 0,
    total_decisions: 1,
    is_example: false,
    archived: false,
    archived_at: null,
    last_opened_at: "2026-12-13T10:00:00Z",
    created_at: "2026-12-13T10:00:00Z",
    updated_at: "2026-12-13T10:00:00Z",
    state: {
      version: 1,
      projectTitle: "Portal Brief",
      archived: false,
      archivedAt: null,
      lastOpenedAt: "2026-12-13T10:00:00Z",
      analysis,
      clarificationResponses: {},
      decisionLedger: [],
      editableBrief: analysis.generated_brief,
      checklist: analysis.deliverables_checklist,
      updatedAt: "2026-12-13T10:00:00Z",
    },
  };
}

describe("RevisionHistoryPanel & EditableBriefView integration", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    mockAuthState = {
      isSupabaseEnabled: true,
      passwordRecoveryEnabled: true,
      isLoadingSession: false,
      user: { id: "11111111-1111-4111-8111-111111111111", email: "alice@example.com" },
      session: { access_token: "alice-jwt" },
      accessToken: "alice-jwt",
      sessionExpiredNotice: null,
      clearSessionExpiredNotice: vi.fn(),
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads revision history, saves a manual checkpoint, enforces open-draft confirmation on restore, and hydrates restored state", async () => {
    let revList: ProjectRevisionSummary[] = [
      {
        id: "rev_1",
        project_id: "proj-rev-ui-1",
        owner_id: "11111111-1111-4111-8111-111111111111",
        revision_number: 1,
        revision_kind: "initial",
        status: "approved",
        label: "Initial Approved Revision",
        parent_revision_id: null,
        restored_from_revision_id: null,
        base_project_version: 1,
        base_state_hash: "a".repeat(64),
        snapshot_schema_version: 1,
        snapshot_hash: "a".repeat(64),
        created_at: "2026-12-13T10:00:00Z",
        approved_at: "2026-12-13T10:00:00Z",
        approved_by: "11111111-1111-4111-8111-111111111111",
        discarded_at: null,
        discarded_by: null,
      },
    ];
    let currentProj = makeSampleState("Original Brief v1", 1, "rev_1");
    let firstRestoreAttempt = true;

    const fetchMock = vi.mocked(global.fetch);
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || "GET";
      if (url.endsWith("/health")) return healthOk();
      if (url.endsWith("/ready")) return readyOk();
      if (url.endsWith("/api/samples")) {
        return new Response(
          JSON.stringify([{ id: "web", title: "Web", project_type: "Web", request_text: "Build web" }]),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/projects")) {
        return new Response(JSON.stringify({ projects: [currentProj] }), { status: 200 });
      }
      if (url.endsWith("/api/projects/proj-rev-ui-1") && method === "GET") {
        return new Response(JSON.stringify(currentProj), { status: 200 });
      }
      if (url.endsWith("/api/projects/proj-rev-ui-1") && method === "PUT") {
        const body = JSON.parse(String(init?.body || "{}"));
        currentProj = makeSampleState(
          body.state.editableBrief.project_overview,
          currentProj.version + 1,
          currentProj.current_revision_id || "rev_1"
        );
        return new Response(JSON.stringify(currentProj), { status: 200 });
      }
      if (url.endsWith("/api/projects/proj-rev-ui-1/revisions") && method === "GET") {
        return new Response(
          JSON.stringify({
            project_id: "proj-rev-ui-1",
            current_revision_id: currentProj.current_revision_id,
            current_project_version: currentProj.version,
            revisions: revList,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/projects/proj-rev-ui-1/revisions/checkpoint")) {
        const body = JSON.parse(String(init?.body || "{}"));
        const rev2: ProjectRevisionSummary = {
          ...revList[0],
          id: "rev_2",
          revision_number: 2,
          revision_kind: "manual_checkpoint",
          label: body.label || "Saved Milestone #2",
          parent_revision_id: "rev_1",
          snapshot_hash: "b".repeat(64),
        };
        currentProj = makeSampleState("Updated Overview v2", currentProj.version + 1, "rev_2");
        revList = [rev2, ...revList];
        return new Response(JSON.stringify({ project: currentProj, revision: rev2 }), {
          status: 201,
        });
      }
      if (url.endsWith("/api/projects/proj-rev-ui-1/revisions/rev_1/restore")) {
        const body = JSON.parse(String(init?.body || "{}"));
        if (firstRestoreAttempt && !body.replace_open_draft) {
          firstRestoreAttempt = false;
          return new Response(
            JSON.stringify({
              detail: {
                code: "OPEN_DRAFT_EXISTS",
                message: "Open draft must be confirmed before restore.",
              },
            }),
            { status: 409 }
          );
        }
        const rev3: ProjectRevisionSummary = {
          ...revList[revList.length - 1],
          id: "rev_3",
          revision_number: 3,
          revision_kind: "restore",
          restored_from_revision_id: "rev_1",
          parent_revision_id: "rev_2",
          label: "Restored from Revision #1",
        };
        currentProj = makeSampleState("Original Brief v1", currentProj.version + 1, "rev_3");
        revList = [rev3, ...revList];
        return new Response(JSON.stringify({ project: currentProj, revision: rev3 }), {
          status: 201,
        });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    // Harness simulates clicking Open Project after AnalysisProvider auth effect finishes
    const { useAnalysis } = await import("@/contexts/AnalysisContext");
    function LoaderHarness() {
      const ctx = useAnalysis();
      return (
        <>
          <button
            type="button"
            data-testid="load-proj-btn"
            onClick={() => void ctx.openCloudProject("proj-rev-ui-1")}
          >
            Open Cloud
          </button>
          <EditableBriefView />
        </>
      );
    }

    render(
      <AnalysisProvider wakeupOptions={{ pollIntervalMs: 50, maxWaitMs: 5000, requestTimeoutMs: 2000 }}>
        <LoaderHarness />
      </AnalysisProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("load-proj-btn"));
    });

    await waitFor(() => {
      expect(screen.getByLabelText("1. Project Overview")).toHaveValue("Original Brief v1");
    });

    // Open Revisions panel
    fireEvent.click(screen.getByTestId("toggle-revisions-panel-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("revision-row-1")).toBeInTheDocument();
    });

    // Save a manual milestone checkpoint
    fireEvent.change(screen.getByLabelText("Milestone checkpoint label"), {
      target: { value: "After Kickoff Call" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("save-revision-checkpoint-btn"));
    });
    await waitFor(() => {
      expect(screen.getByTestId("revision-row-2")).toBeInTheDocument();
    });
    expect(screen.getByText("After Kickoff Call")).toBeInTheDocument();

    // Attempt Restore of Rev #1 -> backend returns OPEN_DRAFT_EXISTS -> shows explicit prompt
    await act(async () => {
      fireEvent.click(screen.getByTestId("restore-revision-1-btn"));
    });
    await waitFor(() => {
      expect(screen.getByTestId("confirm-replace-draft-banner")).toBeInTheDocument();
    });

    // Confirm Discard Open Draft & Restore -> creates Rev #3 and restores overview text
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Discard Open Draft & Restore/i }));
    });
    await waitFor(() => {
      expect(screen.getByTestId("revision-row-3")).toBeInTheDocument();
    });
    expect(screen.getByTestId("revision-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("revision-row-2")).toBeInTheDocument();
    expect(screen.getByLabelText("1. Project Overview")).toHaveValue("Original Brief v1");
  });
});
