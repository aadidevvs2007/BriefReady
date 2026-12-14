import type {
  AnalysisRequestPayload,
  AnalysisResponse,
  BackendHealth,
  BackendReadiness,
  BriefRebuildRequestPayload,
  BriefRebuildResponsePayload,
  CloudProjectRecord,
  CloudProjectSummary,
  ClientReviewResponseItem,
  CreateReviewLinkRequest,
  CreateReviewLinkResponse,
  DiscardRevisionResponse,
  FeedbackAnalyzeRequest,
  FeedbackAnalyzeResponse,
  FeedbackBatchDetailResponse,
  FeedbackBatchListResponse,
  FeedbackDraftGenerateRequest,
  FeedbackDraftGenerateResponse,
  FeedbackProposalListResponse,
  FeedbackProposalStatus,
  FeedbackProposalTriageRequest,
  FeedbackProposalTriageResponse,
  OwnerReviewLinkRecord,
  PersistedProjectState,
  ProjectCreateOrUpdatePayload,
  ProjectMigrationResponse,
  ProjectReviewLinksListResponse,
  ProjectRevisionListResponse,
  ProjectRevisionMutationResponse,
  ProjectRevisionRecord,
  PublicReviewInspectResponse,
  PublicReviewSubmitRequest,
  PublicReviewSubmitResponse,
  RevisionCompareResponse,
  ReviewLinkPreviewResponse,
  SampleRequestPreset,
  UserProfile,
} from "@/types/analysis";

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  return configured && configured.length > 0
    ? configured.replace(/\/+$/, "")
    : "http://127.0.0.1:8000";
}

export class ApiError extends Error {
  status: number;
  code: string;
  preserveInput: boolean;
  retryAfter: number | null;
  serverProject: CloudProjectRecord | null;

  constructor(
    message: string,
    status = 500,
    code = "API_ERROR",
    preserveInput = true,
    retryAfter: number | null = null,
    serverProject: CloudProjectRecord | null = null
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.preserveInput = preserveInput;
    this.retryAfter = retryAfter;
    this.serverProject = serverProject;
  }
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  const retryHeader = res.headers.get("Retry-After");
  const parsedRetry = retryHeader ? Number.parseInt(retryHeader, 10) : NaN;
  const retryAfter = Number.isFinite(parsedRetry) ? parsedRetry : null;

  try {
    const body = await res.json();
    if (body?.detail && typeof body.detail === "object") {
      return new ApiError(
        body.detail.message || "Request failed.",
        res.status,
        body.detail.code || "API_ERROR",
        body.detail.preserve_input ?? true,
        body.detail.retry_after ?? retryAfter,
        (body.detail.server_project as CloudProjectRecord) ?? null
      );
    }
    if (Array.isArray(body?.detail)) {
      const firstMsg = body.detail[0]?.msg || "Invalid request input.";
      return new ApiError(firstMsg, res.status, "VALIDATION_ERROR", true, retryAfter);
    }
    if (typeof body?.detail === "string") {
      return new ApiError(body.detail, res.status, "API_ERROR", true, retryAfter);
    }
  } catch {
    // Non-JSON response fallback
  }
  return new ApiError(
    `Server responded with HTTP ${res.status}. Your input has been preserved.`,
    res.status,
    "HTTP_ERROR",
    true,
    retryAfter
  );
}

export async function checkBackendHealth(options?: {
  signal?: AbortSignal;
}): Promise<BackendHealth> {
  const res = await fetch(`${getApiBaseUrl()}/health`, {
    method: "GET",
    cache: "no-store",
    signal: options?.signal,
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const data = await res.json();
  if (
    !data ||
    typeof data !== "object" ||
    data.status !== "ok" ||
    typeof data.gemini_configured !== "boolean"
  ) {
    throw new ApiError("Malformed backend /health response.", 502, "MALFORMED_RESPONSE");
  }
  return data as BackendHealth;
}

export async function checkBackendReadiness(options?: {
  signal?: AbortSignal;
}): Promise<{ httpStatus: number; data: BackendReadiness }> {
  const res = await fetch(`${getApiBaseUrl()}/ready`, {
    method: "GET",
    cache: "no-store",
    signal: options?.signal,
  });
  if (!res.ok && res.status !== 503) {
    throw await parseErrorResponse(res);
  }
  const data = await res.json();
  if (!data || typeof data !== "object" || typeof data.ready !== "boolean") {
    throw new ApiError("Malformed backend /ready response.", 502, "MALFORMED_RESPONSE");
  }
  return { httpStatus: res.status, data: data as BackendReadiness };
}

export async function fetchSamplePresets(): Promise<SampleRequestPreset[]> {
  const res = await fetch(`${getApiBaseUrl()}/api/samples`, {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function analyzeProjectRequest(
  payload: AnalysisRequestPayload
): Promise<AnalysisResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function analyzeSampleDemo(
  payload: AnalysisRequestPayload
): Promise<AnalysisResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/analyze/demo`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function rebuildBrief(
  payload: BriefRebuildRequestPayload
): Promise<BriefRebuildResponsePayload> {
  const res = await fetch(`${getApiBaseUrl()}/api/brief/rebuild`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

function authHeaders(accessToken: string, hasBody = false): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  if (hasBody) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

export async function fetchAuthenticatedProfile(
  accessToken: string
): Promise<UserProfile> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/me`, {
    method: "GET",
    headers: authHeaders(accessToken),
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function listCloudProjects(
  accessToken: string
): Promise<CloudProjectSummary[]> {
  const res = await fetch(`${getApiBaseUrl()}/api/projects`, {
    method: "GET",
    headers: authHeaders(accessToken),
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const data = await res.json();
  return Array.isArray(data?.projects) ? data.projects : [];
}

export async function getCloudProject(
  accessToken: string,
  projectId: string
): Promise<CloudProjectRecord> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}`,
    {
      method: "GET",
      headers: authHeaders(accessToken),
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function createCloudProject(
  accessToken: string,
  payload: ProjectCreateOrUpdatePayload
): Promise<CloudProjectRecord> {
  const res = await fetch(`${getApiBaseUrl()}/api/projects`, {
    method: "POST",
    headers: authHeaders(accessToken, true),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function updateCloudProject(
  accessToken: string,
  projectId: string,
  payload: ProjectCreateOrUpdatePayload
): Promise<CloudProjectRecord> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}`,
    {
      method: "PUT",
      headers: authHeaders(accessToken, true),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function deleteCloudProject(
  accessToken: string,
  projectId: string
): Promise<void> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}`,
    {
      method: "DELETE",
      headers: authHeaders(accessToken),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
}

export async function createCloudExampleProject(
  accessToken: string
): Promise<CloudProjectRecord> {
  const res = await fetch(`${getApiBaseUrl()}/api/projects/example`, {
    method: "POST",
    headers: authHeaders(accessToken),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function migrateLocalProjectsToCloud(
  accessToken: string,
  items: PersistedProjectState[]
): Promise<ProjectMigrationResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/projects/migrate`, {
    method: "POST",
    headers: authHeaders(accessToken, true),
    body: JSON.stringify({ items }),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function listProjectReviewLinks(
  accessToken: string,
  projectId: string
): Promise<ProjectReviewLinksListResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/review-links`,
    {
      method: "GET",
      headers: authHeaders(accessToken),
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function previewProjectReviewLink(
  accessToken: string,
  projectId: string,
  payload: CreateReviewLinkRequest
): Promise<ReviewLinkPreviewResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/review-links/preview`,
    {
      method: "POST",
      headers: authHeaders(accessToken, true),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function createProjectReviewLink(
  accessToken: string,
  projectId: string,
  payload: CreateReviewLinkRequest
): Promise<CreateReviewLinkResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/review-links`,
    {
      method: "POST",
      headers: authHeaders(accessToken, true),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function revokeProjectReviewLink(
  accessToken: string,
  projectId: string,
  reviewId: string
): Promise<OwnerReviewLinkRecord> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/review-links/${encodeURIComponent(reviewId)}/revoke`,
    {
      method: "POST",
      headers: authHeaders(accessToken),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function markReviewResponseApplied(
  accessToken: string,
  projectId: string,
  reviewId: string,
  responseId: string
): Promise<ClientReviewResponseItem> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/review-links/${encodeURIComponent(reviewId)}/responses/${encodeURIComponent(responseId)}/applied`,
    {
      method: "POST",
      headers: authHeaders(accessToken),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function inspectPublicClientReview(
  token: string
): Promise<PublicReviewInspectResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/public/reviews/inspect`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    referrerPolicy: "no-referrer",
    body: JSON.stringify({ token }),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function submitPublicClientReview(
  payload: PublicReviewSubmitRequest
): Promise<PublicReviewSubmitResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/public/reviews/respond`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    referrerPolicy: "no-referrer",
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function listProjectRevisions(
  accessToken: string,
  projectId: string
): Promise<ProjectRevisionListResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/revisions`,
    {
      method: "GET",
      headers: authHeaders(accessToken),
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function getProjectRevision(
  accessToken: string,
  projectId: string,
  revisionId: string
): Promise<ProjectRevisionRecord> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/revisions/${encodeURIComponent(revisionId)}`,
    {
      method: "GET",
      headers: authHeaders(accessToken),
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function compareProjectRevision(
  accessToken: string,
  projectId: string,
  revisionId: string
): Promise<RevisionCompareResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/revisions/${encodeURIComponent(revisionId)}/compare`,
    {
      method: "GET",
      headers: authHeaders(accessToken),
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function createManualRevisionCheckpoint(
  accessToken: string,
  projectId: string,
  payload: { expected_version: number; label?: string }
): Promise<ProjectRevisionMutationResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/revisions/checkpoint`,
    {
      method: "POST",
      headers: authHeaders(accessToken, true),
      body: JSON.stringify({
        expected_version: payload.expected_version,
        label: payload.label ?? "",
      }),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function approveProjectRevision(
  accessToken: string,
  projectId: string,
  revisionId: string,
  payload: { expected_project_version: number }
): Promise<ProjectRevisionMutationResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/revisions/${encodeURIComponent(revisionId)}/approve`,
    {
      method: "POST",
      headers: authHeaders(accessToken, true),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function discardProjectRevision(
  accessToken: string,
  projectId: string,
  revisionId: string
): Promise<DiscardRevisionResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/revisions/${encodeURIComponent(revisionId)}/discard`,
    {
      method: "POST",
      headers: authHeaders(accessToken),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function restoreProjectRevision(
  accessToken: string,
  projectId: string,
  revisionId: string,
  payload: {
    expected_project_version: number;
    replace_open_draft?: boolean;
    label?: string;
  }
): Promise<ProjectRevisionMutationResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/revisions/${encodeURIComponent(revisionId)}/restore`,
    {
      method: "POST",
      headers: authHeaders(accessToken, true),
      body: JSON.stringify({
        expected_project_version: payload.expected_project_version,
        replace_open_draft: payload.replace_open_draft ?? false,
        label: payload.label ?? "",
      }),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function analyzeProjectFeedback(
  accessToken: string,
  projectId: string,
  payload: FeedbackAnalyzeRequest
): Promise<FeedbackAnalyzeResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/feedback/analyze`,
    {
      method: "POST",
      headers: authHeaders(accessToken, true),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function listProjectFeedbackBatches(
  accessToken: string,
  projectId: string
): Promise<FeedbackBatchListResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/feedback/batches`,
    {
      method: "GET",
      headers: authHeaders(accessToken),
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function getProjectFeedbackBatch(
  accessToken: string,
  projectId: string,
  batchId: string
): Promise<FeedbackBatchDetailResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/feedback/batches/${encodeURIComponent(batchId)}`,
    {
      method: "GET",
      headers: authHeaders(accessToken),
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function listProjectFeedbackProposals(
  accessToken: string,
  projectId: string,
  options?: { batchId?: string; status?: FeedbackProposalStatus }
): Promise<FeedbackProposalListResponse> {
  const params = new URLSearchParams();
  if (options?.batchId) params.set("batch_id", options.batchId);
  if (options?.status) params.set("status", options.status);
  const qs = params.toString();
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/feedback/proposals${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      headers: authHeaders(accessToken),
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function triageProjectFeedbackProposal(
  accessToken: string,
  projectId: string,
  proposalId: string,
  payload: FeedbackProposalTriageRequest
): Promise<FeedbackProposalTriageResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/feedback/proposals/${encodeURIComponent(proposalId)}`,
    {
      method: "PATCH",
      headers: authHeaders(accessToken, true),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}

export async function generateFeedbackRevisionDraft(
  accessToken: string,
  projectId: string,
  batchId: string,
  payload: FeedbackDraftGenerateRequest
): Promise<FeedbackDraftGenerateResponse> {
  const res = await fetch(
    `${getApiBaseUrl()}/api/projects/${encodeURIComponent(projectId)}/feedback/batches/${encodeURIComponent(batchId)}/generate-draft`,
    {
      method: "POST",
      headers: authHeaders(accessToken, true),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.json();
}
