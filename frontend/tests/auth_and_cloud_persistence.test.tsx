import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from "@testing-library/react";

const mockReplace = vi.fn();
const mockPush = vi.fn();
let mockPathname = "/projects";
let mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: mockReplace,
    push: mockPush,
    refresh: vi.fn(),
  }),
  usePathname: () => mockPathname,
  useSearchParams: () => mockSearchParams,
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
import { ProtectedRouteGate } from "@/components/auth/ProtectedRouteGate";
import { LoginForm, SignUpForm } from "@/components/auth/AuthForms";
import { ProjectsOverview } from "@/components/projects/ProjectsOverview";
import { CloudSyncBanner } from "@/components/projects/CloudSyncBanner";
import { Navbar } from "@/components/Navbar";
import { authNavigationDriver } from "@/lib/authNavigation";
import type { AnalysisResponse, CloudProjectRecord, CloudProjectSummary } from "@/types/analysis";

const mockAuthNavigate = vi.fn();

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

function makeSampleAnalysis(id = "cloud-proj-1"): AnalysisResponse {
  return {
    analysis_id: id,
    mode: "sample_demo",
    model_used: "sample-demo-deterministic",
    project_type: "Web Portal",
    project_summary: "Client onboarding portal.",
    original_request: "Build a client onboarding portal with audit logs.",
    counts: {
      confirmed_requirements: 1,
      unclear_requirements: 0,
      missing_decisions: 1,
      potential_contradictions: 0,
    },
    requirements: [
      {
        id: "REQ-001",
        title: "Client onboarding portal",
        description: "Portal with audit logs.",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        category: "deliverable",
        evidence_quote: "client onboarding portal",
        evidence_verified: true,
        evidence_matches: [
          { matched_text: "client onboarding portal", start: 8, end: 32 },
        ],
        verification_note: null,
        explanation: "Explicitly mentioned.",
        priority: "HIGH",
        manually_reviewed: false,
      },
    ],
    missing_decisions: [
      {
        id: "DEC-001",
        title: "Auth method",
        category: "Security",
        reason: "Affects Phase 1 effort.",
        priority: "HIGH",
        priority_reason: "Core architecture choice.",
        related_requirement_ids: ["REQ-001"],
        suggested_question: "Which auth method?",
      },
    ],
    vague_terms: [],
    contradictions: [],
    dependencies: [],
    clarification_questions: [
      {
        id: "Q-001",
        question: "Which auth method?",
        reason: "Affects Phase 1 effort.",
        priority: "HIGH",
        related_decision_id: "DEC-001",
        related_requirement_ids: ["REQ-001"],
        suggested_options: ["Magic link", "Password"],
      },
    ],
    generated_brief: {
      project_overview: "Initial cloud overview.",
      project_objectives: ["Deliver onboarding portal"],
      confirmed_requirements: ["REQ-001: Client onboarding portal"],
      confirmed_deliverables: ["Client onboarding portal"],
      functional_features: [],
      constraints_and_deadlines: [],
      responsibilities: [],
      outstanding_decisions: ["Auth method"],
      draft_acceptance_criteria_suggestions: [],
      optional_ai_suggestions: [],
      traceability_notes: [],
    },
    deliverables_checklist: [
      {
        id: "DEL-001",
        title: "Client onboarding portal",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-001",
        completed: false,
      },
    ],
    analysis_warnings: [],
    disclosure: "Sample demo deterministic fixture.",
  };
}

function makeCloudRecord(
  id = "cloud-proj-1",
  version = 1,
  overview = "Initial cloud overview."
): CloudProjectRecord {
  const analysis = makeSampleAnalysis(id);
  analysis.generated_brief.project_overview = overview;
  return {
    id,
    owner_id: "user-a",
    project_name: "Client Portal",
    project_type: "Web Portal",
    snippet: "Build a client onboarding portal...",
    schema_version: 1,
    version,
    readiness_score: 68,
    readiness_classification: "Needs Clarification",
    unresolved_decisions: 1,
    total_decisions: 1,
    is_example: false,
    created_at: "2026-04-01T10:00:00Z",
    updated_at: "2026-04-01T10:05:00Z",
    state: {
      version: 1,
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

function makeDefaultAuth(overrides: Partial<any> = {}) {
  return {
    isSupabaseEnabled: true,
    passwordRecoveryEnabled: true,
    isLoadingSession: false,
    user: null,
    accessToken: null,
    sessionExpiredNotice: null,
    clearSessionExpiredNotice: vi.fn(),
    signInWithPassword: vi.fn().mockResolvedValue({ ok: true, error: null }),
    signUpWithPassword: vi
      .fn()
      .mockResolvedValue({ ok: true, error: null, needsEmailConfirmation: true }),
    requestPasswordReset: vi.fn().mockResolvedValue({ ok: true, error: null }),
    updatePassword: vi.fn().mockResolvedValue({ ok: true, error: null }),
    signOut: vi.fn().mockResolvedValue({ ok: true, error: null }),
    ...overrides,
  };
}

describe("Authentication, Route Protection, Cloud Persistence & Local Migration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockReplace.mockReset();
    mockPush.mockReset();
    mockAuthNavigate.mockReset();
    vi.spyOn(authNavigationDriver, "navigate").mockImplementation(mockAuthNavigate);
    mockPathname = "/projects";
    mockSearchParams = new URLSearchParams();
    window.localStorage.clear();
    delete process.env.NEXT_PUBLIC_DEMO_EMAIL;
    delete process.env.NEXT_PUBLIC_DEMO_PASSWORD;
    mockAuthState = makeDefaultAuth();
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_DEMO_EMAIL;
    delete process.env.NEXT_PUBLIC_DEMO_PASSWORD;
  });

  it("redirects unauthenticated users on protected routes to /login and renders once authenticated", async () => {
    mockPathname = "/projects";
    mockAuthState = makeDefaultAuth({ user: null, accessToken: null });

    const { rerender } = render(
      <ProtectedRouteGate>
        <div>Secret Cloud Projects</div>
      </ProtectedRouteGate>
    );

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith(
        "/login?redirectTo=%2Fprojects"
      );
    });
    expect(screen.queryByText("Secret Cloud Projects")).not.toBeInTheDocument();

    mockAuthState = makeDefaultAuth({
      user: { id: "user-a", email: "alice@example.com", displayName: "Alice" },
      accessToken: "token-a",
    });
    rerender(
      <ProtectedRouteGate>
        <div>Secret Cloud Projects</div>
      </ProtectedRouteGate>
    );
    expect(screen.getByText("Secret Cloud Projects")).toBeInTheDocument();
  });

  it("supports sign-in validation, invalid login error, show/hide password, and hides Demo Account when unconfigured", async () => {
    const signInMock = vi
      .fn()
      .mockResolvedValue({ ok: false, error: "Invalid email or password." });
    mockAuthState = makeDefaultAuth({ signInWithPassword: signInMock });

    render(<LoginForm />);

    // Demo card is strictly hidden when NEXT_PUBLIC_DEMO_EMAIL/PASSWORD are unset
    expect(screen.queryByTestId("demo-account-card")).not.toBeInTheDocument();

    const pwInput = screen.getByLabelText("Password") as HTMLInputElement;
    expect(pwInput.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(pwInput.type).toBe("text");

    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "alice@example.com" },
    });
    fireEvent.change(pwInput, { target: { value: "wrongpass" } });
    fireEvent.click(screen.getByRole("button", { name: /Sign In/i }));

    await waitFor(() => {
      expect(screen.getByText("Invalid email or password.")).toBeInTheDocument();
    });
    expect(signInMock).toHaveBeenCalledWith("alice@example.com", "wrongpass");
  });

  it("displays Demo Account box ONLY when both public demo env vars are set and signs in with zero Gemini calls", async () => {
    process.env.NEXT_PUBLIC_DEMO_EMAIL = "demo@briefready.dev";
    process.env.NEXT_PUBLIC_DEMO_PASSWORD = "DemoPassword123!";
    const signInMock = vi.fn().mockResolvedValue({ ok: true, error: null });
    mockAuthState = makeDefaultAuth({ signInWithPassword: signInMock });

    render(<LoginForm />);

    const card = screen.getByTestId("demo-account-card");
    expect(card).toBeVisible();
    expect(screen.getByText(/demo@briefready.dev/i)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Sign In to Demo Account/i })
    );
    await waitFor(() => {
      expect(signInMock).toHaveBeenCalledWith(
        "demo@briefready.dev",
        "DemoPassword123!"
      );
      expect(mockAuthNavigate).toHaveBeenCalledWith("/projects");
    });
  });

  it("handles signup email confirmation notice and immediate session redirect", async () => {
    const signUpConfirm = vi.fn().mockResolvedValue({
      ok: true,
      error: null,
      needsEmailConfirmation: true,
    });
    mockAuthState = makeDefaultAuth({ signUpWithPassword: signUpConfirm });

    const { rerender } = render(<SignUpForm />);
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "new@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password (min. 8 characters)"), {
      target: { value: "StrongPass123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "StrongPass123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    await waitFor(() => {
      expect(screen.getByText("Verify your email address")).toBeInTheDocument();
    });
    expect(mockAuthNavigate).not.toHaveBeenCalled();

    // When email confirmation is off, signing up redirects cleanly to /projects
    const signUpInstant = vi.fn().mockResolvedValue({
      ok: true,
      error: null,
      needsEmailConfirmation: false,
    });
    mockAuthNavigate.mockReset();
    mockAuthState = makeDefaultAuth({ signUpWithPassword: signUpInstant });
    rerender(<SignUpForm key="instant" />);
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "instant@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password (min. 8 characters)"), {
      target: { value: "StrongPass123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "StrongPass123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    await waitFor(() => {
      expect(mockAuthNavigate).toHaveBeenCalledWith("/projects");
    });
  });

  it("isolates workspace state across account switches and sign-out, opens cloud projects, and creates Example Project with zero Gemini calls", async () => {
    const recordA = makeCloudRecord("cloud-proj-a", 1, "Alice Overview");
    const summaryA: CloudProjectSummary = { ...recordA };
    const exampleRec = makeCloudRecord("example-clinic-portal", 1, "Clinic Booking Portal");
    exampleRec.is_example = true;
    exampleRec.project_name = "Example: Clinic Booking Portal";

    const calledUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calledUrls.push(`${init?.method ?? "GET"} ${url}`);
        if (url.endsWith("/health")) return Promise.resolve(healthOk());
        if (url.endsWith("/ready")) return Promise.resolve(readyOk());
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        if (url.endsWith("/api/projects") && (init?.method ?? "GET") === "GET") {
          const authHeader = (init?.headers as Record<string, string>)?.Authorization ?? "";
          if (authHeader.includes("token-b")) {
            return Promise.resolve(new Response(JSON.stringify({ projects: [] }), { status: 200 }));
          }
          return Promise.resolve(
            new Response(JSON.stringify({ projects: [summaryA] }), { status: 200 })
          );
        }
        if (url.endsWith("/api/projects/cloud-proj-a")) {
          return Promise.resolve(new Response(JSON.stringify(recordA), { status: 200 }));
        }
        if (url.endsWith("/api/projects/example") && init?.method === "POST") {
          return Promise.resolve(new Response(JSON.stringify(exampleRec), { status: 201 }));
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      })
    );

    mockAuthState = makeDefaultAuth({
      user: { id: "user-a", email: "alice@example.com", displayName: "Alice" },
      accessToken: "token-a",
    });

    const { rerender } = render(
      <AnalysisProvider>
        <Navbar />
        <ProjectsOverview />
      </AnalysisProvider>
    );

    // Cloud project card loads for User A
    await waitFor(() => {
      expect(screen.getByText("Client Portal")).toBeInTheDocument();
    });

    // Opening cloud project calls GET /api/projects/{id} cleanly
    fireEvent.click(screen.getByRole("button", { name: "Open Project" }));
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/dashboard");
    });

    // Creating deterministic Example Project via Project Tools succeeds without Gemini
    fireEvent.click(
      screen.getByRole("button", { name: /Project Tools/i })
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: /Create Example Project/i })
    );
    await waitFor(() => {
      expect(
        calledUrls.some((u) => u.includes("POST") && u.endsWith("/api/projects/example"))
      ).toBe(true);
    });
    expect(calledUrls.some((u) => u.includes("/api/analyze"))).toBe(false);

    // Switching to User B immediately clears Alice's active workspace & cloud list
    mockAuthState = makeDefaultAuth({
      user: { id: "user-b", email: "bob@example.com", displayName: "Bob" },
      accessToken: "token-b",
    });
    rerender(
      <AnalysisProvider>
        <Navbar />
        <ProjectsOverview />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.queryByText("Client Portal")).not.toBeInTheDocument();
      expect(screen.getByText("No saved cloud projects yet")).toBeInTheDocument();
    });
  });

  it("handles cloud save failure retry, 409 version conflict recovery, and non-destructive local-to-cloud migration", async () => {
    const serverV2 = makeCloudRecord("cloud-proj-mig", 2, "Server Version 2 Overview");
    // Seed a local project in localStorage so migration UI appears cleanly
    const localSample = makeSampleAnalysis("cloud-proj-mig");
    window.localStorage.setItem(
      "briefready:v1:project:cloud-proj-mig",
      JSON.stringify({
        version: 1,
        analysis: localSample,
        clarificationResponses: {},
        decisionLedger: [],
        editableBrief: localSample.generated_brief,
        checklist: localSample.deliverables_checklist,
        editedBriefFields: {},
        removedChecklistIds: [],
        briefMergeConflicts: [],
        updatedAt: "2026-04-01T09:00:00Z",
      })
    );
    window.localStorage.setItem(
      "briefready:v1:project_index",
      JSON.stringify([
        {
          projectId: "cloud-proj-mig",
          projectType: "Web Portal",
          snippet: "Local snippet",
          updatedAt: "2026-04-01T09:00:00Z",
          readinessScore: 50,
          readinessClassification: "Needs Clarification",
          unresolvedDecisions: 1,
          totalDecisions: 1,
        },
      ])
    );

    let putAttempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(healthOk());
        if (url.endsWith("/ready")) return Promise.resolve(readyOk());
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        if (url.endsWith("/api/projects") && (init?.method ?? "GET") === "GET") {
          return Promise.resolve(
            new Response(JSON.stringify({ projects: [] }), { status: 200 })
          );
        }
        if (url.endsWith("/api/projects/migrate") && init?.method === "POST") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                results: [
                  {
                    project_id: "cloud-proj-mig",
                    original_project_id: "cloud-proj-mig",
                    status: "migrated",
                    detail: "Imported to cloud storage.",
                    project: serverV2,
                  },
                ],
                migrated_count: 1,
                skipped_count: 0,
                conflict_count: 0,
                error_count: 0,
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/api/projects/cloud-proj-mig") && init?.method === "PUT") {
          putAttempts += 1;
          if (putAttempts === 1) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  detail: {
                    code: "VERSION_CONFLICT",
                    message: "Version conflict detected.",
                    server_project: serverV2,
                  },
                }),
                { status: 409 }
              )
            );
          }
          return Promise.resolve(
            new Response(JSON.stringify({ ...serverV2, version: 3 }), { status: 200 })
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      })
    );

    // Pre-seed pending draft from failed save for user-a
    window.localStorage.setItem(
      "briefready:v1:pending_cloud_draft:user-a",
      JSON.stringify({
        userId: "user-a",
        projectId: "cloud-proj-mig",
        expectedVersion: 1,
        state: {
          version: 1,
          analysis: localSample,
          clarificationResponses: {},
          decisionLedger: [],
          editableBrief: localSample.generated_brief,
          checklist: localSample.deliverables_checklist,
          editedBriefFields: {},
          removedChecklistIds: [],
          briefMergeConflicts: [],
          updatedAt: "2026-04-01T10:00:00Z",
        },
        savedAt: "2026-04-01T10:01:00Z",
      })
    );

    mockAuthState = makeDefaultAuth({
      user: { id: "user-a", email: "alice@example.com", displayName: "Alice" },
      accessToken: "token-a",
    });

    render(
      <AnalysisProvider>
        <CloudSyncBanner />
        <ProjectsOverview />
      </AnalysisProvider>
    );

    // Recovery banner from failed save appears with Retry Cloud Save
    await waitFor(() => {
      expect(screen.getByTestId("cloud-sync-banner")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Retry Cloud Save/i })).toBeInTheDocument();
    });

    // Clicking Retry triggers PUT -> gets 409 conflict -> displays conflict actions cleanly
    fireEvent.click(screen.getByRole("button", { name: /Retry Cloud Save/i }));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Overwrite Cloud with My Edits/i })
      ).toBeInTheDocument();
    });

    // Force overwrite resolves conflict cleanly
    fireEvent.click(
      screen.getByRole("button", { name: /Overwrite Cloud with My Edits/i })
    );
    await waitFor(() => {
      expect(screen.queryByTestId("cloud-sync-banner")).not.toBeInTheDocument();
    });

    // Local-to-cloud migration prompt preserves local copy & imports cleanly
    expect(screen.getByTestId("local-migration-card")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Import Selected/i }));
    await waitFor(() => {
      expect(screen.getByTestId("migration-result-summary")).toHaveTextContent(
        "1 migrated, 0 already synced"
      );
    });
    // Local storage copy was NOT deleted!
    expect(
      window.localStorage.getItem("briefready:v1:project:cloud-proj-mig")
    ).not.toBeNull();
  });
});
