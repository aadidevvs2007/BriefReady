import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { AnalysisProvider, useAnalysis } from "@/contexts/AnalysisContext";
import { RequestWorkspace } from "@/components/intake/RequestWorkspace";
import { EditableBriefView } from "@/components/brief/EditableBriefView";
import { ClientReviewSharePanel } from "@/components/brief/ClientReviewSharePanel";
import { ClientReviewPortal } from "@/components/review/ClientReviewPortal";

function CloudProjectLoader({ projectId }: { projectId: string }) {
  const { openCloudProject } = useAnalysis();
  return (
    <button
      type="button"
      data-testid="load-cloud-proj-btn"
      onClick={() => void openCloudProject(projectId)}
    >
      Load Cloud Project
    </button>
  );
}
import { savePersistedProject } from "@/lib/persistence";
import type {
  AnalysisResponse,
  OwnerReviewLinkRecord,
  PersistedProjectState,
  PublicReviewInspectResponse,
} from "@/types/analysis";

const mockAuthState = {
  isSupabaseEnabled: true,
  passwordRecoveryEnabled: false,
  isLoadingSession: false,
  user: { id: "user-alice", email: "alice@example.com", displayName: "Alice" },
  accessToken: "jwt-alice-token",
  sessionExpiredNotice: null,
  clearSessionExpiredNotice: vi.fn(),
  signInWithPassword: vi.fn(),
  signUpWithPassword: vi.fn(),
  requestPasswordReset: vi.fn(),
  updatePassword: vi.fn(),
  signOut: vi.fn(),
};

let currentAuthMock: typeof mockAuthState | null = mockAuthState;

vi.mock("@/contexts/AuthContext", () => ({
  useOptionalAuth: () => currentAuthMock,
  useAuth: () => currentAuthMock ?? mockAuthState,
}));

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

function makeProjectState(id = "anl_review_1"): PersistedProjectState {
  const analysis: AnalysisResponse = {
    analysis_id: id,
    mode: "sample_demo",
    model_used: "sample-demo-deterministic",
    original_request: "Build client booking portal with Stripe deposit checkout.",
    project_type: "Web Portal",
    project_summary: "Client booking portal with deposits.",
    counts: {
      confirmed_requirements: 1,
      unclear_requirements: 0,
      missing_decisions: 1,
      potential_contradictions: 0,
    },
    requirements: [
      {
        id: "REQ-001",
        title: "Stripe Deposit Checkout",
        description: "Accept deposits online.",
        category: "functional",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        evidence_quote: "Stripe deposit checkout",
        evidence_matches: [
          { start: 33, end: 56, matched_text: "Stripe deposit checkout" },
        ],
        evidence_verified: true,
        verification_note: null,
        explanation: "Explicitly requested.",
        priority: "HIGH",
        manually_reviewed: false,
      },
    ],
    missing_decisions: [],
    vague_terms: [],
    contradictions: [],
    dependencies: [],
    clarification_questions: [],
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
    ],
    generated_brief: {
      project_overview: "Booking portal with Stripe deposits.",
      project_objectives: ["Launch booking flow"],
      confirmed_requirements: ["REQ-001: Stripe Deposit Checkout"],
      confirmed_deliverables: ["Stripe Deposit Flow"],
      functional_features: [],
      constraints_and_deadlines: [],
      responsibilities: [],
      outstanding_decisions: [],
      draft_acceptance_criteria_suggestions: [],
      optional_ai_suggestions: [],
      traceability_notes: [],
    },
    analysis_warnings: [],
    disclosure: "Fixture",
  };

  return {
    version: 1,
    projectTitle: "Clinic Booking Portal",
    analysis,
    clarificationResponses: {},
    decisionLedger: [
      {
        id: "DEC-001",
        projectId: id,
        title: "Cancellation Refund Window",
        category: "Payments",
        impact: "HIGH",
        status: "Confirmed",
        whyItMatters: "Defines automated refund cutoff.",
        evidenceQuote: "Stripe deposit checkout",
        evidenceVerified: true,
        linkedRequirementIds: ["REQ-001"],
        linkedQuestionId: null,
        linkedMissingDecisionId: null,
        linkedContradictionId: null,
        clarificationQuestion: "Confirm refund window after scope revision?",
        clientResponse: "Original 24h refund window",
        decisionSummary: "Confirmed: Original 24h refund window",
        owner: "Client PO",
        notes: "PRIVATE_INTERNAL_NOTE",
        aiSuggestedOptions: ["AI_SUGGESTION"],
        createdAt: "2026-04-02T10:00:00Z",
        updatedAt: "2026-04-02T10:00:00Z",
        confirmedAt: "2026-04-02T10:00:00Z",
        needsReapproval: true,
        reapprovalReason: "REQ-001 revised.",
        history: [],
      },
    ],
    editableBrief: analysis.generated_brief,
    checklist: analysis.deliverables_checklist,
    editedBriefFields: {},
    removedChecklistIds: [],
    briefMergeConflicts: [],
    updatedAt: "2026-04-02T10:00:00Z",
  };
}

describe("Improvement 3: Client Review Portal & Owner Sharing UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.location.hash = "";
    delete window.turnstile;
    currentAuthMock = mockAuthState;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    delete window.turnstile;
  });

  it("blocks local-only projects from generating fake cloud review links", async () => {
    currentAuthMock = null;
    const state = makeProjectState();
    savePersistedProject(state);

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <EditableBriefView />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("share-for-review-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("share-for-review-btn"));
    expect(screen.getByTestId("review-share-auth-required")).toBeInTheDocument();
    expect(screen.queryByTestId("create-review-link-btn")).not.toBeInTheDocument();
  });

  it("issues one-time review links, reveals outdated status, and applies attributable decision confirmation cleanly", async () => {
    const state = makeProjectState();
    let cloudVersion = 2; // Newer than review snapshot v1 so owner sees Outdated badge
    let appliedOnServer = false;
    let issuedCount = 0;

    const ownerLink: OwnerReviewLinkRecord = {
      id: "rev_001",
      project_id: state.analysis.analysis_id,
      snapshot_version: 1,
      snapshot_hash: "a".repeat(64),
      snapshot_is_latest: false,
      status: "commented",
      effective_status: "commented",
      expires_at: "2026-12-30T00:00:00Z",
      revoked_at: null,
      replaced_by_id: null,
      latest_response_at: "2026-12-12T10:00:00Z",
      created_at: "2026-12-12T09:00:00Z",
      updated_at: "2026-12-12T10:00:00Z",
      snapshot_payload: {
        project_title: "Clinic Booking Portal",
        project_type: "Web Portal",
        review_instructions: "",
        project_overview: state.analysis.generated_brief.project_overview,
        project_objectives: state.analysis.generated_brief.project_objectives,
        requirements: [
          {
            id: "REQ-001",
            title: "Stripe Deposit Checkout",
            description: "Accept deposits online.",
            category: "functional",
            status: "CONFIRMED",
            evidence_quote: "Stripe deposit checkout",
          },
        ],
        deliverables: [],
        decisions_for_review: [],
        constraints_and_deadlines: [],
        responsibilities: [],
      },
      responses: [
        {
          id: "resp_dec_1",
          review_link_id: "rev_001",
          snapshot_hash: "a".repeat(64),
          response_type: "comment",
          client_display_name: "Dr. Priya",
          comment: "Confirmed 48h cancellation window for revised scope.",
          target_item_type: "decision",
          target_item_id: "DEC-001",
          applied_to_ledger: false,
          applied_at: null,
          created_at: "2026-12-12T10:00:00Z",
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        if (url.endsWith("/api/projects")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                projects: [
                  {
                    id: state.analysis.analysis_id,
                    owner_id: "user-alice",
                    project_name: "Clinic Booking Portal",
                    project_type: "Web Portal",
                    snippet: "Build client booking portal",
                    schema_version: 1,
                    version: cloudVersion,
                    readiness_score: 70,
                    readiness_classification: "Ready for Estimation",
                    unresolved_decisions: 0,
                    total_decisions: 1,
                    is_example: false,
                    created_at: "2026-12-12T08:00:00Z",
                    updated_at: "2026-12-12T08:00:00Z",
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}`) && method === "GET") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: state.analysis.analysis_id,
                owner_id: "user-alice",
                project_name: "Clinic Booking Portal",
                project_type: "Web Portal",
                snippet: "Build client booking portal",
                schema_version: 1,
                version: cloudVersion,
                readiness_score: 70,
                readiness_classification: "Ready for Estimation",
                unresolved_decisions: 0,
                total_decisions: 1,
                is_example: false,
                created_at: "2026-12-12T08:00:00Z",
                updated_at: "2026-12-12T08:00:00Z",
                state,
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}`) && method === "PUT") {
          cloudVersion += 1;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: state.analysis.analysis_id,
                owner_id: "user-alice",
                project_name: "Clinic Booking Portal",
                project_type: "Web Portal",
                snippet: "Build client booking portal",
                schema_version: 1,
                version: cloudVersion,
                readiness_score: 70,
                readiness_classification: "Ready for Estimation",
                unresolved_decisions: 0,
                total_decisions: 1,
                is_example: false,
                created_at: "2026-12-12T08:00:00Z",
                updated_at: "2026-12-12T08:00:00Z",
                state,
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/review-links") && method === "GET") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                project_id: state.analysis.analysis_id,
                current_project_version: cloudVersion,
                review_links: [
                  {
                    ...ownerLink,
                    responses: ownerLink.responses.map((r) => ({
                      ...r,
                      applied_to_ledger: appliedOnServer,
                    })),
                  },
                ],
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/review-links") && method === "POST") {
          issuedCount += 1;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                review_link: { ...ownerLink, id: `rev_new_${issuedCount}` },
                raw_token: "raw_256bit_secret_token_once_only_12345",
                share_fragment_path: "/review#token=raw_256bit_secret_token_once_only_12345",
              }),
              { status: 201 }
            )
          );
        }
        if (url.endsWith("/applied") && method === "POST") {
          appliedOnServer = true;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ...ownerLink.responses[0],
                applied_to_ledger: true,
                applied_at: "2026-12-12T10:05:00Z",
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/api/brief/rebuild")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                counts: state.analysis.counts,
                generated_brief: state.analysis.generated_brief,
                deliverables_checklist: state.checklist,
              }),
              { status: 200 }
            )
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <CloudProjectLoader projectId={state.analysis.analysis_id} />
        <EditableBriefView />
      </AnalysisProvider>
    );

    fireEvent.click(screen.getByTestId("load-cloud-proj-btn"));

    // Wait for cloud project hydration and open Share panel
    await waitFor(() => {
      expect(screen.getByTestId("share-for-review-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("share-for-review-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("outdated-snapshot-badge-rev_001")).toBeInTheDocument();
    });

    // Issue replacement link & reveal fragment link
    fireEvent.click(screen.getByTestId("create-review-link-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("newly-issued-review-link-box")).toHaveTextContent(
        "/review#token=raw_256bit_secret_token_once_only_12345"
      );
    });

    // Apply attributable DEC-001 client feedback explicitly to Decision Ledger
    const applyDecisionBtn = screen.getByRole("button", {
      name: /Record into Decision Ledger \(DEC-001\)/i,
    });
    fireEvent.click(applyDecisionBtn);

    await waitFor(() => {
      expect(screen.getByTestId("review-share-notice")).toHaveTextContent(
        /Recorded client confirmation into Decision Ledger \(DEC-001\)/i
      );
    });
    expect(appliedOnServer).toBe(true);
  });

  it("renders public client portal via #token hash, blocks forged empty change requests, and submits idempotent feedback", async () => {
    window.location.hash = "#token=public_capability_token_value_987654";

    const reviewPayload: PublicReviewInspectResponse = {
      review_id: "rev_pub_1",
      status: "pending",
      snapshot_version: 1,
      snapshot_hash: "b".repeat(64),
      snapshot_is_latest: false,
      expires_at: "2026-12-30T00:00:00Z",
      created_at: "2026-12-12T09:00:00Z",
      latest_response_at: null,
      snapshot_payload: {
        project_title: "Acme Patient Booking",
        project_type: "Web Portal",
        review_instructions: "Confirm scope before sprint 1.",
        project_overview: "Patient booking scope overview.",
        project_objectives: ["Online scheduling"],
        requirements: [
          {
            id: "REQ-001",
            title: "Appointment Calendar",
            description: "Patients book available slots.",
            category: "functional",
            status: "CONFIRMED",
            evidence_quote: "Book available slots",
          },
        ],
        deliverables: [
          {
            id: "DEL-001",
            title: "Booking UI",
            status_label: "Confirmed",
            confirmed: true,
            estimated_hours: null,
          },
        ],
        decisions_for_review: [
          {
            id: "DEC-001",
            title: "SMS Provider",
            category: "Integrations",
            status: "Awaiting Client",
            clarification_question: "Approve Twilio SMS?",
            decision_summary: "SMS alerts",
            client_response: "",
          },
        ],
        constraints_and_deadlines: [],
        responsibilities: [],
      },
      responses: [],
    };

    const capturedBodies: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/public/reviews/inspect")) {
          return Promise.resolve(
            new Response(JSON.stringify(reviewPayload), { status: 200 })
          );
        }
        if (url.endsWith("/api/public/reviews/respond")) {
          capturedBodies.push(JSON.parse(String(init?.body || "{}")));
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                duplicate: false,
                review_status: "approved",
                response: {
                  id: "resp_sub_1",
                  review_link_id: "rev_pub_1",
                  snapshot_hash: "b".repeat(64),
                  response_type: "approve_scope",
                  client_display_name: "Priya",
                  comment: "Approved v1 scope.",
                  target_item_type: "overall",
                  target_item_id: null,
                  created_at: "2026-12-12T10:15:00Z",
                },
              }),
              { status: 200 }
            )
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      })
    );

    render(<ClientReviewPortal />);

    await waitFor(() => {
      expect(screen.getByTestId("public-client-review-portal")).toBeInTheDocument();
    });

    // Shows outdated notice cleanly without exposing private owner fields
    expect(screen.getByTestId("client-outdated-snapshot-alert")).toBeInTheDocument();

    // Request Changes requires explanation (>= 3 chars)
    fireEvent.click(screen.getByTestId("review-choice-request_changes"));
    fireEvent.click(screen.getByTestId("submit-client-review-btn"));
    expect(screen.getByTestId("client-submit-error")).toHaveTextContent(
      /explain what changes are needed/i
    );

    // Switch back to Approve Scope and submit cleanly
    fireEvent.click(screen.getByTestId("review-choice-approve_scope"));
    fireEvent.change(screen.getByLabelText(/Your Name or Role/i), {
      target: { value: "Priya" },
    });
    fireEvent.change(screen.getByLabelText(/Optional Approval Note/i), {
      target: { value: "Approved v1 scope." },
    });
    fireEvent.click(screen.getByTestId("submit-client-review-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("client-submit-receipt")).toBeInTheDocument();
    });
    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0].submission_key).toMatch(/^sub_/);
    expect(screen.getByTestId("public-review-response-history")).toHaveTextContent(
      "Approved v1 scope."
    );
    // Token scrubbed from address bar and never stored in localStorage
    expect(window.location.hash).toBe("");
    expect(JSON.stringify(window.localStorage)).not.toContain(
      "public_capability_token_value_987654"
    );
  });

  it("scrubs stale session token on mid-session revocation (404) and escapes HTML/script payloads safely", async () => {
    window.location.hash = "#token=revoked_mid_session_token_567890";
    let inspectCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/public/reviews/inspect")) {
          inspectCalls += 1;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                review_id: "rev_xss",
                status: "pending",
                snapshot_version: 1,
                snapshot_hash: "e".repeat(64),
                snapshot_is_latest: true,
                expires_at: "2026-12-30T00:00:00Z",
                created_at: "2026-12-12T09:00:00Z",
                latest_response_at: null,
                snapshot_payload: {
                  project_title: "XSS Test <script>alert(1)</script>",
                  project_type: "Web Portal",
                  review_instructions: "<img src=x onerror=alert(2)>",
                  project_overview: "Safe text rendering check.",
                  project_objectives: [],
                  requirements: [],
                  deliverables: [],
                  decisions_for_review: [],
                  constraints_and_deadlines: [],
                  responsibilities: [],
                },
                responses: [],
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/api/public/reviews/respond")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                detail: {
                  code: "REVIEW_UNAVAILABLE",
                  message: "This client review link is invalid, expired, or has been revoked.",
                },
              }),
              { status: 404 }
            )
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      })
    );

    const { container } = render(<ClientReviewPortal />);
    await waitFor(() => {
      expect(screen.getByTestId("public-client-review-portal")).toBeInTheDocument();
    });
    expect(inspectCalls).toBe(1);
    expect(window.location.hash).toBe("");
    // Untrusted script/img tags must render strictly as escaped text, zero DOM execution tags
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "XSS Test <script>alert(1)</script>"
    );

    // Owner revokes link while client portal is open -> 404 clears sessionStorage token and surfaces error cleanly
    fireEvent.click(screen.getByTestId("submit-client-review-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("client-submit-error")).toHaveTextContent(
        /invalid, expired, or has been revoked/i
      );
    });
    expect(window.sessionStorage.getItem("briefready:review_session_token")).toBeNull();
  });

  it("refuses to mark client review feedback applied when persisting updated Decision Ledger to cloud storage fails (409 conflict)", async () => {
    currentAuthMock = mockAuthState;
    const state = makeProjectState();
    let markedAppliedCalls = 0;

    const ownerLink: OwnerReviewLinkRecord = {
      id: "rev_conflict",
      project_id: state.analysis.analysis_id,
      snapshot_version: 2,
      snapshot_hash: "f".repeat(64),
      snapshot_is_latest: true,
      status: "commented",
      effective_status: "commented",
      expires_at: "2026-12-30T00:00:00Z",
      revoked_at: null,
      replaced_by_id: null,
      latest_response_at: "2026-12-12T10:00:00Z",
      created_at: "2026-12-12T09:00:00Z",
      updated_at: "2026-12-12T10:00:00Z",
      snapshot_payload: {
        project_title: "Clinic Booking Portal",
        project_type: "Web Portal",
        review_instructions: "",
        project_overview: state.analysis.generated_brief.project_overview,
        project_objectives: state.analysis.generated_brief.project_objectives,
        requirements: [],
        deliverables: [],
        decisions_for_review: [],
        constraints_and_deadlines: [],
        responsibilities: [],
      },
      responses: [
        {
          id: "resp_conflict_1",
          review_link_id: "rev_conflict",
          snapshot_hash: "f".repeat(64),
          response_type: "comment",
          client_display_name: "Dr. Priya",
          comment: "Confirmed 48h cancellation window for revised scope.",
          target_item_type: "decision",
          target_item_id: "DEC-001",
          applied_to_ledger: false,
          applied_at: null,
          created_at: "2026-12-12T10:00:00Z",
        },
      ],
    };

    const serverProject = {
      id: state.analysis.analysis_id,
      owner_id: "user-alice",
      project_name: "Clinic Booking Portal",
      project_type: "Web Portal",
      snippet: "Build client booking portal",
      schema_version: 1,
      version: 3,
      readiness_score: 70,
      readiness_classification: "Ready for Estimation",
      unresolved_decisions: 0,
      total_decisions: 1,
      is_example: false,
      created_at: "2026-12-12T08:00:00Z",
      updated_at: "2026-12-12T08:00:00Z",
      state,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        if (url.endsWith("/api/projects")) {
          return Promise.resolve(
            new Response(JSON.stringify({ projects: [serverProject] }), { status: 200 })
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}`) && method === "GET") {
          return Promise.resolve(new Response(JSON.stringify(serverProject), { status: 200 }));
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}`) && method === "PUT") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                detail: {
                  code: "VERSION_CONFLICT",
                  message: "Stale project version.",
                  server_project: serverProject,
                },
              }),
              { status: 409 }
            )
          );
        }
        if (url.endsWith("/api/brief/rebuild")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                counts: state.analysis.counts,
                generated_brief: state.analysis.generated_brief,
                deliverables_checklist: state.checklist,
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}/review-links`)) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                project_id: state.analysis.analysis_id,
                current_project_version: 3,
                review_links: [ownerLink],
              }),
              { status: 200 }
            )
          );
        }
        if (url.includes("/applied")) {
          markedAppliedCalls += 1;
          return Promise.resolve(
            new Response(JSON.stringify(ownerLink.responses[0]), { status: 200 })
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <CloudProjectLoader projectId={state.analysis.analysis_id} />
        <EditableBriefView />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("load-cloud-proj-btn")).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId("load-cloud-proj-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("share-for-review-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("share-for-review-btn"));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Record into Decision Ledger \(DEC-001\)/i })
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Record into Decision Ledger \(DEC-001\)/i })
    );

    await waitFor(() => {
      expect(screen.getByText(/cloud storage sync did not complete/i)).toBeInTheDocument();
    });
    expect(markedAppliedCalls).toBe(0);
  });

  it("enforces distinct Turnstile actions (briefready_analyze vs briefready_review), resets on failure, and preserves submission_key across retries", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "1x00000000000000000000AA");

    const renderedActions: string[] = [];
    const callbacks = new Map<string, (tok: string) => void>();
    const resetCalls: string[] = [];
    window.turnstile = {
      render: (_el, options) => {
        const id = `widget_${renderedActions.length + 1}`;
        renderedActions.push(options.action || "");
        if (options.callback) callbacks.set(id, options.callback);
        return id;
      },
      reset: (id) => {
        if (id) resetCalls.push(id);
      },
      remove: () => {},
    };

    const healthWithTurnstile = () =>
      new Response(
        JSON.stringify({
          status: "ok",
          service: "BriefReady API",
          version: "0.2.0",
          gemini_configured: true,
          gemini_model: "gemini-3.5-flash-lite",
          turnstile_enabled: true,
          turnstile_ready: true,
        }),
        { status: 200 }
      );

    // 1. Analysis workspace widget still uses briefready_analyze
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(healthWithTurnstile());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/samples")) return Promise.resolve(new Response("[]", { status: 200 }));
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <RequestWorkspace />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("turnstile-container")).toHaveAttribute(
        "data-turnstile-action",
        "briefready_analyze"
      );
    });
    expect(renderedActions).toContain("briefready_analyze");
    cleanup();

    // 2. Public ClientReviewPortal inspects WITHOUT Turnstile and submits with briefready_review
    window.location.hash = "#token=public_turnstile_test_token_123456";
    const respondBodies: Array<Record<string, unknown>> = [];
    let attemptNum = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(healthWithTurnstile());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/public/reviews/inspect")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                review_id: "rev_ts_1",
                status: "pending",
                snapshot_version: 2,
                snapshot_hash: "a".repeat(64),
                snapshot_is_latest: true,
                expires_at: "2026-12-30T00:00:00Z",
                created_at: "2026-12-12T09:00:00Z",
                latest_response_at: null,
                snapshot_payload: {
                  project_title: "Turnstile Review Scope",
                  project_type: "SaaS",
                  review_instructions: "Review items carefully.",
                  project_overview: "Scope overview.",
                  project_objectives: ["Ship v1"],
                  requirements: [
                    {
                      id: "REQ-001",
                      title: "SAML Login",
                      description: "Enterprise SSO",
                      category: "security",
                      status: "CONFIRMED",
                      evidence_quote: "Enterprise SSO login",
                    },
                  ],
                  deliverables: [],
                  decisions_for_review: [],
                  constraints_and_deadlines: [],
                  responsibilities: [],
                },
                responses: [],
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/api/public/reviews/respond")) {
          attemptNum += 1;
          const body = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
          respondBodies.push(body);
          if (attemptNum === 1) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  detail: {
                    code: "TURNSTILE_TOKEN_EXPIRED",
                    message: "Verification token expired. Please complete the challenge again.",
                  },
                }),
                { status: 403 }
              )
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                duplicate: false,
                review_status: "approved",
                response: {
                  id: "resp_ts_1",
                  review_link_id: "rev_ts_1",
                  snapshot_hash: "a".repeat(64),
                  response_type: "approve_scope",
                  client_display_name: "Priya",
                  comment: "Confirmed v2 scope.",
                  target_item_type: "overall",
                  target_item_id: null,
                  created_at: "2026-12-12T10:30:00Z",
                },
              }),
              { status: 200 }
            )
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <ClientReviewPortal />
      </AnalysisProvider>
    );

    // Inspect succeeded and scope rendered without needing Turnstile first
    await waitFor(() => {
      expect(screen.getByTestId("public-client-review-portal")).toBeInTheDocument();
    });
    expect(screen.getByTestId("turnstile-container")).toHaveAttribute(
      "data-turnstile-action",
      "briefready_review"
    );
    expect(renderedActions).toContain("briefready_review");

    // Submit blocked while challenge token is missing
    const submitBtn = screen.getByTestId("submit-client-review-btn");
    expect(submitBtn).toBeDisabled();

    // Complete first Turnstile token & submit -> simulated Turnstile rejection resets widget
    const reviewWidgetId = `widget_${renderedActions.length}`;
    callbacks.get(reviewWidgetId)?.("cf_review_tok_1");
    await waitFor(() => expect(submitBtn).not.toBeDisabled());

    fireEvent.change(screen.getByLabelText(/Optional Approval Note/i), {
      target: { value: "Confirmed v2 scope." },
    });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId("client-submit-error")).toHaveTextContent(
        /Verification token expired/i
      );
    });
    expect(resetCalls).toContain(reviewWidgetId);
    expect(submitBtn).toBeDisabled();

    // Complete refreshed Turnstile token & retry -> SAME submission_key + NEW turnstile_token
    callbacks.get(reviewWidgetId)?.("cf_review_tok_2");
    await waitFor(() => expect(submitBtn).not.toBeDisabled());
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId("client-submit-receipt")).toBeInTheDocument();
    });
    expect(respondBodies).toHaveLength(2);
    expect(respondBodies[0].turnstile_token).toBe("cf_review_tok_1");
    expect(respondBodies[1].turnstile_token).toBe("cf_review_tok_2");
    expect(respondBodies[0].submission_key).toMatch(/^sub_/);
    expect(respondBodies[1].submission_key).toBe(respondBodies[0].submission_key);
  });

  it("shows missing-site-key warning, keeps scope readable, and blocks submit when turnstile_enabled=true without NEXT_PUBLIC_TURNSTILE_SITE_KEY", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    window.location.hash = "#token=public_missing_sitekey_token_1234";
    let respondCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/health")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                status: "ok",
                gemini_configured: false,
                turnstile_enabled: true,
                turnstile_ready: true,
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/public/reviews/inspect")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                review_id: "rev_miss_key",
                status: "pending",
                snapshot_version: 1,
                snapshot_hash: "c".repeat(64),
                snapshot_is_latest: true,
                expires_at: "2026-12-30T00:00:00Z",
                created_at: "2026-12-12T09:00:00Z",
                latest_response_at: null,
                snapshot_payload: {
                  project_title: "Readable Scope Despite Missing SiteKey",
                  project_type: "Web App",
                  review_instructions: "",
                  project_overview: "Clients can still read the full frozen scope.",
                  project_objectives: [],
                  requirements: [],
                  deliverables: [],
                  decisions_for_review: [],
                  constraints_and_deadlines: [],
                  responsibilities: [],
                },
                responses: [],
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith("/api/public/reviews/respond")) {
          respondCalls += 1;
          return Promise.reject(new Error("Should never submit without site key"));
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <ClientReviewPortal />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("public-client-review-portal")).toBeInTheDocument();
    });
    expect(screen.getByText("Readable Scope Despite Missing SiteKey")).toBeInTheDocument();
    expect(screen.getByText("Clients can still read the full frozen scope.")).toBeInTheDocument();
    expect(screen.getByTestId("review-turnstile-config-warning")).toBeInTheDocument();
    expect(screen.getByTestId("review-turnstile-config-warning")).not.toHaveTextContent(/expired/i);
    expect(screen.getByTestId("submit-client-review-btn")).toBeDisabled();
    expect(respondCalls).toBe(0);
  });

  it("renders strictly from server inspect payload without leaking local internal project state, and owner preview uses server preview API", async () => {
    // Seed private local state that must NEVER bleed into ClientReviewPortal
    const secretState = makeProjectState("anl_local_secret");
    savePersistedProject(secretState);

    window.location.hash = "#token=public_strict_isolation_token_1234";
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/public/reviews/inspect")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                review_id: "rev_iso_1",
                status: "pending",
                snapshot_version: 1,
                snapshot_hash: "d".repeat(64),
                snapshot_is_latest: true,
                expires_at: "2026-12-30T00:00:00Z",
                created_at: "2026-12-12T09:00:00Z",
                latest_response_at: null,
                snapshot_payload: {
                  project_title: "Isolated Server Snapshot Only",
                  project_type: "Mobile App",
                  review_instructions: "",
                  project_overview: "Rendered strictly from server snapshot.",
                  project_objectives: [],
                  requirements: [],
                  deliverables: [],
                  decisions_for_review: [],
                  constraints_and_deadlines: [],
                  responsibilities: [],
                },
                responses: [],
              }),
              { status: 200 }
            )
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <ClientReviewPortal />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("public-client-review-portal")).toBeInTheDocument();
    });
    expect(screen.getByText("Isolated Server Snapshot Only")).toBeInTheDocument();
    expect(screen.queryByText(/PRIVATE_INTERNAL_NOTE/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/AI_SUGGESTION/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/REQ-001 revised/i)).not.toBeInTheDocument();
    cleanup();

    // Now test Owner ClientReviewSharePanel preview endpoint
    window.location.hash = "";
    const state = makeProjectState("anl_owner_preview");
    const serverProject = {
      id: state.analysis.analysis_id,
      owner_id: "user-alice",
      project_name: "Clinic Booking Portal",
      project_type: "Web Portal",
      snippet: "Build client booking portal",
      schema_version: 1,
      version: 2,
      readiness_score: 70,
      readiness_classification: "Ready for Estimation",
      unresolved_decisions: 0,
      total_decisions: 1,
      is_example: false,
      created_at: "2026-12-12T08:00:00Z",
      updated_at: "2026-12-12T08:00:00Z",
      state,
    };
    let previewCalled = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/samples")) return Promise.resolve(new Response("[]", { status: 200 }));
        if (url.endsWith("/api/projects")) {
          return Promise.resolve(
            new Response(JSON.stringify({ projects: [serverProject] }), { status: 200 })
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}`) && method === "GET") {
          return Promise.resolve(new Response(JSON.stringify(serverProject), { status: 200 }));
        }
        if (url.endsWith("/api/brief/rebuild")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                counts: state.analysis.counts,
                generated_brief: state.analysis.generated_brief,
                deliverables_checklist: state.checklist,
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}/review-links`)) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                project_id: state.analysis.analysis_id,
                current_project_version: 2,
                review_links: [],
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}/review-links/preview`)) {
          previewCalled += 1;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                project_id: state.analysis.analysis_id,
                snapshot_version: 2,
                snapshot_hash: "e".repeat(64),
                snapshot_payload: {
                  project_title: "Clinic Booking Portal",
                  project_type: "Web Portal",
                  review_instructions: "",
                  project_overview: "Server allowlisted preview overview.",
                  project_objectives: ["Online scheduling"],
                  requirements: [],
                  deliverables: [],
                  decisions_for_review: [],
                  constraints_and_deadlines: [],
                  responsibilities: [],
                },
              }),
              { status: 200 }
            )
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <CloudProjectLoader projectId={state.analysis.analysis_id} />
        <EditableBriefView />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("load-cloud-proj-btn")).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId("load-cloud-proj-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("share-for-review-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("share-for-review-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("preview-client-snapshot-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("preview-client-snapshot-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("owner-client-snapshot-preview")).toBeInTheDocument();
    });
    expect(previewCalled).toBe(1);
    expect(screen.getByTestId("owner-client-snapshot-preview")).toHaveTextContent(
      /Server allowlisted preview overview/i
    );
  });

  it("calls all hooks cleanly when ClientReviewSharePanel transitions from analysis=null to a loaded analysis", async () => {
    const state = makeProjectState("anl_hooks_transition");
    const serverProject = {
      id: state.analysis.analysis_id,
      owner_id: "user-alice",
      project_name: "Clinic Booking Portal",
      project_type: "Web Portal",
      snippet: "Build client booking portal",
      schema_version: 1,
      version: 1,
      readiness_score: 70,
      readiness_classification: "Ready for Estimation",
      unresolved_decisions: 0,
      total_decisions: 1,
      is_example: false,
      created_at: "2026-12-12T08:00:00Z",
      updated_at: "2026-12-12T08:00:00Z",
      state,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/samples")) return Promise.resolve(new Response("[]", { status: 200 }));
        if (url.endsWith("/api/projects")) {
          return Promise.resolve(
            new Response(JSON.stringify({ projects: [serverProject] }), { status: 200 })
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}`) && method === "GET") {
          return Promise.resolve(new Response(JSON.stringify(serverProject), { status: 200 }));
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}/review-links`)) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                project_id: state.analysis.analysis_id,
                current_project_version: 1,
                review_links: [],
              }),
              { status: 200 }
            )
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    const consoleErrors: string[] = [];
    const errSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
      consoleErrors.push(args.map(String).join(" "));
    });

    try {
      // Initial mount has analysis = null (early return), then transitions to non-null analysis
      render(
        <AnalysisProvider>
          <CloudProjectLoader projectId={state.analysis.analysis_id} />
          <ClientReviewSharePanel />
        </AnalysisProvider>
      );

      expect(screen.queryByTestId("client-review-share-panel")).not.toBeInTheDocument();

      await waitFor(() => {
        expect(screen.getByTestId("load-cloud-proj-btn")).not.toBeDisabled();
      });
      fireEvent.click(screen.getByTestId("load-cloud-proj-btn"));

      await waitFor(() => {
        expect(screen.getByTestId("client-review-share-panel")).toBeInTheDocument();
      });

      expect(
        consoleErrors.filter((m) => /change in the order of Hooks|rendered more hooks/i.test(m))
      ).toEqual([]);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("aborts preview and link creation when required cloud sync fails, and succeeds cleanly on retry", async () => {
    const state = makeProjectState("anl_sync_guard");
    let serverVersion = 1;
    let putShouldFail = true;
    let previewCalls = 0;
    let createCalls = 0;

    const makeServerProject = (ver: number) => ({
      id: state.analysis.analysis_id,
      owner_id: "user-alice",
      project_name: "Clinic Booking Portal",
      project_type: "Web Portal",
      snippet: "Build client booking portal",
      schema_version: 1,
      version: ver,
      readiness_score: 70,
      readiness_classification: "Ready for Estimation",
      unresolved_decisions: 0,
      total_decisions: 1,
      is_example: false,
      created_at: "2026-12-12T08:00:00Z",
      updated_at: "2026-12-12T08:00:00Z",
      state,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/health")) return Promise.resolve(makeHealthOk());
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyOk());
        if (url.endsWith("/api/samples")) return Promise.resolve(new Response("[]", { status: 200 }));
        if (url.endsWith("/api/projects")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ projects: [makeServerProject(serverVersion)] }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}`) && method === "GET") {
          return Promise.resolve(
            new Response(JSON.stringify(makeServerProject(serverVersion)), { status: 200 })
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}`) && method === "PUT") {
          if (putShouldFail) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  detail: { code: "CLOUD_STORAGE_UNAVAILABLE", message: "Temporary save failure." },
                }),
                { status: 503 }
              )
            );
          }
          serverVersion += 1;
          return Promise.resolve(
            new Response(JSON.stringify(makeServerProject(serverVersion)), { status: 200 })
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}/review-links`) && method === "GET") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                project_id: state.analysis.analysis_id,
                current_project_version: serverVersion,
                review_links: [],
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}/review-links/preview`)) {
          previewCalls += 1;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                project_id: state.analysis.analysis_id,
                snapshot_version: serverVersion,
                snapshot_hash: "f".repeat(64),
                snapshot_payload: {
                  project_title: "Clinic Booking Portal",
                  project_type: "Web Portal",
                  review_instructions: "",
                  project_overview: "Freshly synced preview overview.",
                  project_objectives: ["Online scheduling"],
                  requirements: [],
                  deliverables: [],
                  decisions_for_review: [],
                  constraints_and_deadlines: [],
                  responsibilities: [],
                },
              }),
              { status: 200 }
            )
          );
        }
        if (url.endsWith(`/api/projects/${state.analysis.analysis_id}/review-links`) && method === "POST") {
          createCalls += 1;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                raw_token: "fresh_synced_token_1234567890abcdef",
                share_fragment_path: "/review#token=fresh_synced_token_1234567890abcdef",
                review_link: {
                  id: "rev_synced_1",
                  project_id: state.analysis.analysis_id,
                  snapshot_version: serverVersion,
                  snapshot_hash: "f".repeat(64),
                  snapshot_is_latest: true,
                  status: "pending",
                  effective_status: "pending",
                  expires_at: "2026-12-30T00:00:00Z",
                  revoked_at: null,
                  replaced_by_id: null,
                  latest_response_at: null,
                  created_at: "2026-12-12T10:00:00Z",
                  updated_at: "2026-12-12T10:00:00Z",
                  snapshot_payload: {
                    project_title: "Clinic Booking Portal",
                    project_type: "Web Portal",
                    review_instructions: "",
                    project_overview: "Freshly synced preview overview.",
                    project_objectives: ["Online scheduling"],
                    requirements: [],
                    deliverables: [],
                    decisions_for_review: [],
                    constraints_and_deadlines: [],
                    responsibilities: [],
                  },
                  responses: [],
                },
              }),
              { status: 201 }
            )
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <CloudProjectLoader projectId={state.analysis.analysis_id} />
        <EditableBriefView />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("load-cloud-proj-btn")).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId("load-cloud-proj-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("share-for-review-btn")).toBeInTheDocument();
    });

    // Make a local brief edit -> sets cloudSyncStatus to "pending"
    fireEvent.change(screen.getByLabelText("1. Project Overview"), {
      target: { value: "Edited unsaved overview text." },
    });

    fireEvent.click(screen.getByTestId("share-for-review-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("preview-client-snapshot-btn")).toBeInTheDocument();
    });

    // Failed save must abort preview AND link issuance cleanly without hitting /preview or /review-links
    fireEvent.click(screen.getByTestId("preview-client-snapshot-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("client-review-share-panel")).toHaveTextContent(
        /could not be synchronized/i
      );
    });
    expect(previewCalls).toBe(0);

    fireEvent.click(screen.getByTestId("create-review-link-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("client-review-share-panel")).toHaveTextContent(
        /could not be synchronized/i
      );
    });
    expect(createCalls).toBe(0);

    // Retry succeeds cleanly once cloud save recovers
    putShouldFail = false;
    fireEvent.click(screen.getByTestId("preview-client-snapshot-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("owner-client-snapshot-preview")).toBeInTheDocument();
    });
    expect(previewCalls).toBe(1);

    fireEvent.click(screen.getByTestId("create-review-link-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("newly-issued-review-link-box")).toBeInTheDocument();
    });
    expect(createCalls).toBe(1);
  });
});
