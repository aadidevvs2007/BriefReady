"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  analyzeProjectRequest,
  analyzeSampleDemo,
  ApiError,
  createCloudExampleProject,
  createCloudProject,
  deleteCloudProject,
  fetchSamplePresets,
  getCloudProject,
  listCloudProjects,
  migrateLocalProjectsToCloud,
  rebuildBrief,
  updateCloudProject,
} from "@/lib/api";
import { useBackendWakeup } from "@/hooks/useBackendWakeup";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { ILLUSTRATIVE_SAMPLES } from "@/lib/samples";
import { MAX_REQUEST_CHARS } from "@/lib/utils";
import {
  applyDecisionEntryUpdate,
  buildInitialDecisionLedger,
  createManualDecisionEntry,
  isDecisionClosed,
  toDecisionResolutionPayloads,
  type DecisionEntryPatch,
} from "@/lib/decisionLedger";
import { computeReadinessAssessment } from "@/lib/readiness";
import {
  buildProjectTraceabilityGraph,
  createScopeChangeRecord,
  normalizeEstimatedHours,
} from "@/lib/traceability";
import {
  buildLocalFallbackRebuiltBrief,
  getChecklistDeletionKey,
  mergeBriefPreservingEdits,
  mergeChecklistPreservingState,
} from "@/lib/briefMerge";
import {
  clearPendingCloudDraft,
  deleteLocalProject,
  getActiveProjectId,
  loadAllLocalProjectsForMigration,
  loadPendingCloudDraft,
  loadPersistedProject,
  loadProjectIndex,
  savePendingCloudDraft,
  savePersistedProject,
  setActiveProjectId,
  setLocalProjectArchived,
} from "@/lib/persistence";
import type {
  AnalysisCounts,
  AnalysisResponse,
  BackendConnectionState,
  BackendHealth,
  BackendReadiness,
  BriefMergeConflict,
  ClarificationResponseState,
  ClassificationStatus,
  CloudProjectRecord,
  CloudProjectSummary,
  CloudSyncStatus,
  DecisionLedgerEntry,
  DeliverableChecklistItem,
  EditableBriefFieldsMap,
  EvidenceMatch,
  GeneratedBrief,
  PersistedProjectState,
  PersistedProjectSummary,
  ProjectMigrationResponse,
  ProjectTraceabilityGraph,
  ReadinessAssessment,
  Requirement,
  RiskSeverity,
  SampleRequestPreset,
  ScopeChangeImpactPreview,
  ScopeChangeRecord,
  ScopeRiskItem,
  UserTraceabilityLink,
} from "@/types/analysis";

export interface ActiveEvidenceSelection {
  id: string;
  label: string;
  matches: EvidenceMatch[];
}

interface AnalysisContextValue {
  originalRequest: string;
  setOriginalRequest: (value: string) => void;
  optionalProjectType: string;
  setOptionalProjectType: (value: string) => void;
  samples: SampleRequestPreset[];
  backendHealth: BackendHealth | null;
  backendReadiness: BackendReadiness | null;
  connectionState: BackendConnectionState;
  coreBackendReady: boolean;
  statusDetail: string | null;
  attemptCount: number;
  workspacePrepared: boolean;
  retryConnection: () => void;
  refreshHealth: () => Promise<void>;
  privacyAcknowledged: boolean;
  setPrivacyAcknowledged: (acknowledged: boolean) => void;
  turnstileToken: string | null;
  setTurnstileToken: (token: string | null) => void;
  turnstileResetSignal: number;
  analysis: AnalysisResponse | null;
  isAnalyzing: boolean;
  errorMessage: string | null;
  errorCode: string | null;
  clearError: () => void;
  activeEvidence: ActiveEvidenceSelection | null;
  setActiveEvidence: (sel: ActiveEvidenceSelection | null) => void;
  selectRequirementEvidence: (req: Requirement) => void;
  runLiveAnalysis: () => Promise<boolean>;
  runSampleDemoAnalysis: () => Promise<boolean>;
  clearWorkspace: () => void;
  loadSamplePreset: (preset: SampleRequestPreset) => void;
  reviewRequirementClassification: (
    requirementId: string,
    nextStatus: ClassificationStatus
  ) => Promise<void>;
  clarificationResponses: Record<string, ClarificationResponseState>;
  updateDeveloperNote: (questionId: string, note: string) => void;
  selectSuggestedOption: (questionId: string, option: string) => void;
  updateClientResponseDraft: (questionId: string, draft: string) => void;
  confirmClientResponse: (questionId: string) => Promise<void>;
  editableBrief: GeneratedBrief | null;
  updateBriefField: <K extends keyof GeneratedBrief>(
    field: K,
    value: GeneratedBrief[K]
  ) => void;
  checklist: DeliverableChecklistItem[];
  toggleChecklistItem: (itemId: string) => void;
  updateChecklistEffort: (itemId: string, estimatedHours: number | null) => void;
  addChecklistItem: (title: string) => void;
  removeChecklistItem: (itemId: string) => void;
  decisionLedger: DecisionLedgerEntry[];
  readinessAssessment: ReadinessAssessment | null;
  traceabilityLinks: UserTraceabilityLink[];
  traceabilityGraph: ProjectTraceabilityGraph | null;
  scopeChangeHistory: ScopeChangeRecord[];
  addUserTraceabilityLink: (params: {
    requirementId: string;
    targetType: UserTraceabilityLink["targetType"];
    targetId: string;
    relationship?: string;
    rationale?: string;
  }) => UserTraceabilityLink | null;
  removeUserTraceabilityLink: (linkId: string) => void;
  applyScopeChange: (
    preview: ScopeChangeImpactPreview
  ) => Promise<ScopeChangeRecord | null>;
  acknowledgeDecisionReapprovalReview: (decisionId: string) => void;
  recordDecisionClientReapproval: (
    decisionId: string,
    revisedClientResponse: string
  ) => Promise<{ ok: boolean; error: string | null }>;
  applyClientReviewResponseToDecision: (params: {
    decisionId: string;
    clientResponseText: string;
    snapshotHash: string;
    responseId: string;
  }) => Promise<{ ok: boolean; error: string | null }>;
  selectedDecisionId: string | null;
  setSelectedDecisionId: (decisionId: string | null) => void;
  updateDecisionEntry: (
    decisionId: string,
    patch: DecisionEntryPatch
  ) => Promise<{ ok: boolean; error: string | null }>;
  addDecisionEntry: (params: {
    title: string;
    category: string;
    impact: RiskSeverity;
    whyItMatters: string;
    clarificationQuestion?: string;
    owner?: string;
  }) => DecisionLedgerEntry | null;
  projectIndex: PersistedProjectSummary[];
  switchPersistedProject: (projectId: string) => boolean;
  editedBriefFields: EditableBriefFieldsMap;
  briefMergeConflicts: BriefMergeConflict[];
  resolveBriefConflict: (
    conflictId: string,
    strategy: "merge" | "keep_user"
  ) => void;
  focusedRequirementId: string | null;
  setFocusedRequirementId: (reqId: string | null) => void;
  focusRequirementInDashboard: (reqId: string) => void;
  createDecisionFromRisk: (risk: ScopeRiskItem) => DecisionLedgerEntry | null;
  isCloudAuthEnabled: boolean;
  cloudProjects: CloudProjectSummary[];
  cloudProjectsLoading: boolean;
  cloudProjectsError: string | null;
  activeCloudVersion: number | null;
  cloudSyncStatus: CloudSyncStatus;
  cloudSyncError: string | null;
  cloudConflictProject: CloudProjectRecord | null;
  localMigrationCandidates: PersistedProjectState[];
  migrationResult: ProjectMigrationResponse | null;
  isMigratingLocal: boolean;
  isCreatingExample: boolean;
  migrationDismissed: boolean;
  refreshCloudProjects: () => Promise<void>;
  openCloudProject: (projectId: string) => Promise<boolean>;
  saveCurrentProjectToCloud: (options?: {
    forceOverwrite?: boolean;
    stateOverride?: PersistedProjectState;
  }) => Promise<boolean>;
  reloadCloudConflictProject: () => Promise<boolean>;
  deleteCloudProjectById: (projectId: string) => Promise<boolean>;
  createExampleProjectInCloud: () => Promise<CloudProjectRecord | null>;
  migrateSelectedLocalProjects: (
    projectIds: string[]
  ) => Promise<ProjectMigrationResponse | null>;
  startNewProjectWorkspace: () => void;
  dismissMigrationPrompt: () => void;
  projectTitle: string;
  updateProjectTitle: (nextTitle: string) => void;
  projectArchived: boolean;
  projectLastOpenedAt: string | null;
  buildActiveProjectStateSnapshot: () => PersistedProjectState | null;
  importBackupProject: (
    normalizedState: PersistedProjectState
  ) => Promise<{ ok: boolean; error: string | null; projectId: string | null }>;
  toggleProjectArchiveById: (
    projectId: string,
    archived: boolean
  ) => Promise<boolean>;
  deleteLocalProjectById: (projectId: string) => void;
  onboardingOpen: boolean;
  setOnboardingOpen: (open: boolean) => void;
  onboardingDismissed: boolean;
  dismissOnboarding: () => void;
}

const AnalysisContext = createContext<AnalysisContextValue | undefined>(
  undefined
);

function buildInitialClarificationState(
  analysis: AnalysisResponse
): Record<string, ClarificationResponseState> {
  const map: Record<string, ClarificationResponseState> = {};
  for (const q of analysis.clarification_questions) {
    map[q.id] = {
      developerNote: "",
      selectedSuggestion: "",
      clientResponseDraft: "",
      confirmedByClient: false,
      confirmedResponse: "",
      confirmedAt: null,
    };
  }
  return map;
}

function localComputeCounts(
  requirements: Requirement[],
  analysis: AnalysisResponse,
  ledger: DecisionLedgerEntry[] = []
): AnalysisCounts {
  const resolvedMissingIds = new Set(
    ledger
      .filter((d) => d.linkedMissingDecisionId && isDecisionClosed(d.status))
      .map((d) => d.linkedMissingDecisionId as string)
  );
  const resolvedContradictionIds = new Set(
    ledger
      .filter((d) => d.linkedContradictionId && isDecisionClosed(d.status))
      .map((d) => d.linkedContradictionId as string)
  );

  return {
    confirmed_requirements: requirements.filter((r) => r.status === "CONFIRMED")
      .length,
    unclear_requirements: requirements.filter((r) => r.status === "UNCLEAR")
      .length,
    missing_decisions: analysis.missing_decisions.filter(
      (m) => !resolvedMissingIds.has(m.id)
    ).length,
    potential_contradictions: Math.max(
      0,
      analysis.contradictions.length - resolvedContradictionIds.size
    ),
  };
}

export interface AnalysisProviderWakeupOptions {
  pollIntervalMs?: number;
  maxWaitMs?: number;
  requestTimeoutMs?: number;
}

export function AnalysisProvider({
  children,
  wakeupOptions,
}: {
  children: React.ReactNode;
  wakeupOptions?: AnalysisProviderWakeupOptions;
}) {
  const auth = useOptionalAuth();
  const isCloudAuthEnabled = Boolean(auth?.isSupabaseEnabled);
  const currentUser = auth?.user ?? null;
  const accessToken = auth?.accessToken ?? null;
  const isLoadingAuthSession = Boolean(auth?.isLoadingSession);

  const [originalRequest, setOriginalRequest] = useState("");
  const [optionalProjectType, setOptionalProjectType] = useState("");
  const [samples, setSamples] =
    useState<SampleRequestPreset[]>(ILLUSTRATIVE_SAMPLES);
  const [workspacePrepared, setWorkspacePrepared] = useState(false);
  const samplesFetchedRef = useRef(false);

  const loadSamplesOnce = useCallback(() => {
    if (samplesFetchedRef.current) return;
    samplesFetchedRef.current = true;
    fetchSamplePresets()
      .then((presets) => {
        if (presets.length > 0) setSamples(presets);
      })
      .catch(() => {
        samplesFetchedRef.current = false;
      })
      .finally(() => {
        setWorkspacePrepared(true);
      });
  }, []);

  const {
    connectionState,
    coreBackendReady,
    backendHealth,
    backendReadiness,
    statusDetail,
    attemptCount,
    retryConnection,
    refreshHealthNow: refreshHealth,
  } = useBackendWakeup({
    onHealthReady: loadSamplesOnce,
    pollIntervalMs: wakeupOptions?.pollIntervalMs,
    maxWaitMs: wakeupOptions?.maxWaitMs,
    requestTimeoutMs: wakeupOptions?.requestTimeoutMs,
  });
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [activeEvidence, setActiveEvidence] =
    useState<ActiveEvidenceSelection | null>(null);
  const [clarificationResponses, setClarificationResponses] = useState<
    Record<string, ClarificationResponseState>
  >({});
  const [editableBrief, setEditableBrief] = useState<GeneratedBrief | null>(
    null
  );
  const [checklist, setChecklist] = useState<DeliverableChecklistItem[]>([]);
  const [decisionLedger, setDecisionLedger] = useState<DecisionLedgerEntry[]>(
    []
  );
  const [selectedDecisionId, setSelectedDecisionId] = useState<string | null>(
    null
  );
  const [projectIndex, setProjectIndex] = useState<PersistedProjectSummary[]>(
    []
  );
  const [editedBriefFields, setEditedBriefFields] =
    useState<EditableBriefFieldsMap>({});
  const [removedChecklistIds, setRemovedChecklistIds] = useState<string[]>([]);
  const [briefMergeConflicts, setBriefMergeConflicts] = useState<
    BriefMergeConflict[]
  >([]);
  const [traceabilityLinks, setTraceabilityLinks] = useState<
    UserTraceabilityLink[]
  >([]);
  const [scopeChangeHistory, setScopeChangeHistory] = useState<
    ScopeChangeRecord[]
  >([]);
  const [focusedRequirementId, setFocusedRequirementId] = useState<
    string | null
  >(null);
  const [storageReady, setStorageReady] = useState(false);

  const [cloudProjects, setCloudProjects] = useState<CloudProjectSummary[]>([]);
  const [cloudProjectsLoading, setCloudProjectsLoading] = useState(false);
  const [cloudProjectsError, setCloudProjectsError] = useState<string | null>(
    null
  );
  const [activeCloudVersion, setActiveCloudVersion] = useState<number | null>(
    null
  );
  const [cloudSyncStatus, setCloudSyncStatus] =
    useState<CloudSyncStatus>("idle");
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [cloudConflictProject, setCloudConflictProject] =
    useState<CloudProjectRecord | null>(null);
  const [localMigrationCandidates, setLocalMigrationCandidates] = useState<
    PersistedProjectState[]
  >([]);
  const [migrationResult, setMigrationResult] =
    useState<ProjectMigrationResponse | null>(null);
  const [isMigratingLocal, setIsMigratingLocal] = useState(false);
  const [isCreatingExample, setIsCreatingExample] = useState(false);
  const [migrationDismissed, setMigrationDismissed] = useState(false);
  const [projectTitle, setProjectTitle] = useState("");
  const [projectArchived, setProjectArchived] = useState(false);
  const [projectArchivedAt, setProjectArchivedAt] = useState<string | null>(
    null
  );
  const [projectLastOpenedAt, setProjectLastOpenedAt] = useState<string | null>(
    null
  );
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const dismissed =
        window.localStorage.getItem("briefready:v1:onboarding_dismissed") ===
        "true";
      setOnboardingDismissed(dismissed);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const dismissOnboarding = useCallback(() => {
    setOnboardingOpen(false);
    setOnboardingDismissed(true);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(
          "briefready:v1:onboarding_dismissed",
          "true"
        );
      } catch {
        // Ignore storage write errors
      }
    }
  }, []);

  const prevUserIdRef = useRef<string | null>(null);
  const hydratingCloudRef = useRef(false);
  const cloudDirtyRef = useRef(false);
  const cloudSaveTimerRef = useRef<number | null>(null);
  const cloudSaveInFlightRef = useRef(false);
  const cloudSavePromiseRef = useRef<Promise<boolean> | null>(null);
  const cloudSaveQueuedRef = useRef(false);
  const activeCloudVersionRef = useRef<number | null>(null);

  const markCloudDirty = useCallback(() => {
    cloudDirtyRef.current = true;
    if (isCloudAuthEnabled && currentUser) {
      setCloudSyncStatus((prev) =>
        prev === "conflict" || prev === "saving" ? prev : "pending"
      );
    }
  }, [currentUser, isCloudAuthEnabled]);

  const latestSnapshotRef = useRef({
    analysis,
    projectTitle,
    projectArchived,
    projectArchivedAt,
    projectLastOpenedAt,
    clarificationResponses,
    decisionLedger,
    editableBrief,
    checklist,
    editedBriefFields,
    removedChecklistIds,
    briefMergeConflicts,
    traceabilityLinks,
    scopeChangeHistory,
  });
  latestSnapshotRef.current = {
    analysis,
    projectTitle,
    projectArchived,
    projectArchivedAt,
    projectLastOpenedAt,
    clarificationResponses,
    decisionLedger,
    editableBrief,
    checklist,
    editedBriefFields,
    removedChecklistIds,
    briefMergeConflicts,
    traceabilityLinks,
    scopeChangeHistory,
  };

  useEffect(() => {
    activeCloudVersionRef.current = activeCloudVersion;
  }, [activeCloudVersion]);

  const resetActiveWorkspaceState = useCallback(() => {
    if (cloudSaveTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(cloudSaveTimerRef.current);
      cloudSaveTimerRef.current = null;
    }
    cloudDirtyRef.current = false;
    cloudSaveQueuedRef.current = false;
    activeCloudVersionRef.current = null;
    setAnalysis(null);
    setEditableBrief(null);
    setChecklist([]);
    setClarificationResponses({});
    setDecisionLedger([]);
    setSelectedDecisionId(null);
    setEditedBriefFields({});
    setRemovedChecklistIds([]);
    setBriefMergeConflicts([]);
    setTraceabilityLinks([]);
    setScopeChangeHistory([]);
    setFocusedRequirementId(null);
    setActiveEvidence(null);
    setOriginalRequest("");
    setOptionalProjectType("");
    setErrorMessage(null);
    setErrorCode(null);
    setActiveCloudVersion(null);
    setCloudSyncStatus("idle");
    setCloudSyncError(null);
    setCloudConflictProject(null);
    setProjectTitle("");
    setProjectArchived(false);
    setProjectArchivedAt(null);
    setProjectLastOpenedAt(null);
  }, []);

  const hydrateFromPersistedState = useCallback(
    (saved: PersistedProjectState) => {
      hydratingCloudRef.current = true;
      cloudDirtyRef.current = false;
      const derivedTitle =
        saved.projectTitle?.trim() ||
        saved.editableBrief?.project_overview
          ?.split(".")[0]
          ?.slice(0, 120)
          ?.trim() ||
        saved.analysis.project_type ||
        "Untitled Scoping Project";
      setProjectTitle(derivedTitle);
      setProjectArchived(Boolean(saved.archived));
      setProjectArchivedAt(saved.archivedAt ?? null);
      setProjectLastOpenedAt(saved.lastOpenedAt ?? new Date().toISOString());
      setAnalysis(saved.analysis);
      setEditableBrief(saved.editableBrief ?? saved.analysis.generated_brief);
      setChecklist(
        saved.checklist.length > 0
          ? saved.checklist
          : saved.analysis.deliverables_checklist
      );
      setClarificationResponses(saved.clarificationResponses);
      setDecisionLedger(
        saved.decisionLedger.length > 0
          ? saved.decisionLedger
          : buildInitialDecisionLedger(
              saved.analysis,
              saved.clarificationResponses
            )
      );
      setSelectedDecisionId(saved.decisionLedger[0]?.id ?? null);
      setEditedBriefFields(saved.editedBriefFields ?? {});
      setRemovedChecklistIds(saved.removedChecklistIds ?? []);
      setBriefMergeConflicts(saved.briefMergeConflicts ?? []);
      setTraceabilityLinks(saved.traceabilityLinks ?? []);
      setScopeChangeHistory(saved.scopeChangeHistory ?? []);
      setFocusedRequirementId(null);
      setOriginalRequest(saved.analysis.original_request);
      setOptionalProjectType(saved.analysis.project_type);
      const firstWithEvidence = saved.analysis.requirements.find(
        (r) => r.evidence_verified && r.evidence_matches.length > 0
      );
      setActiveEvidence(
        firstWithEvidence
          ? {
              id: firstWithEvidence.id,
              label: `${firstWithEvidence.id}: ${firstWithEvidence.title}`,
              matches: firstWithEvidence.evidence_matches,
            }
          : null
      );
      if (typeof window !== "undefined") {
        window.setTimeout(() => {
          hydratingCloudRef.current = false;
        }, 0);
      } else {
        hydratingCloudRef.current = false;
      }
    },
    []
  );

  useEffect(() => {
    // Hydrate local-only project state ONLY when Supabase cloud auth is disabled.
    if (isCloudAuthEnabled) {
      setStorageReady(true);
      return;
    }
    const activeId = getActiveProjectId();
    const index = loadProjectIndex();
    setProjectIndex(index);
    if (activeId) {
      const saved = loadPersistedProject(activeId);
      if (saved) {
        hydrateFromPersistedState(saved);
      }
    }
    setStorageReady(true);
  }, [hydrateFromPersistedState, isCloudAuthEnabled]);

  useEffect(() => {
    if (isCloudAuthEnabled || !storageReady || !analysis) return;
    savePersistedProject({
      version: 1,
      projectTitle: projectTitle.trim() || null,
      archived: projectArchived,
      archivedAt: projectArchivedAt,
      lastOpenedAt: projectLastOpenedAt,
      analysis,
      clarificationResponses,
      decisionLedger,
      editableBrief,
      checklist,
      editedBriefFields,
      removedChecklistIds,
      briefMergeConflicts,
      traceabilityLinks,
      scopeChangeHistory,
      updatedAt: new Date().toISOString(),
    });
    setProjectIndex(loadProjectIndex());
  }, [
    isCloudAuthEnabled,
    storageReady,
    projectTitle,
    projectArchived,
    projectArchivedAt,
    projectLastOpenedAt,
    analysis,
    clarificationResponses,
    decisionLedger,
    editableBrief,
    checklist,
    editedBriefFields,
    removedChecklistIds,
    briefMergeConflicts,
    traceabilityLinks,
    scopeChangeHistory,
  ]);

  const refreshCloudProjects = useCallback(async () => {
    if (!isCloudAuthEnabled || !accessToken || !currentUser) {
      setCloudProjects([]);
      return;
    }
    setCloudProjectsLoading(true);
    setCloudProjectsError(null);
    try {
      const projects = await listCloudProjects(accessToken);
      setCloudProjects(projects);
    } catch (err) {
      if (err instanceof ApiError) {
        setCloudProjectsError(err.message);
      } else {
        setCloudProjectsError(
          "Could not load saved cloud projects from the BriefReady backend."
        );
      }
    } finally {
      setCloudProjectsLoading(false);
    }
  }, [accessToken, currentUser, isCloudAuthEnabled]);

  useEffect(() => {
    if (!isCloudAuthEnabled) return;
    if (isLoadingAuthSession) return;

    const nextUserId = currentUser?.id ?? null;
    if (prevUserIdRef.current !== nextUserId) {
      prevUserIdRef.current = nextUserId;
      resetActiveWorkspaceState();
      setMigrationResult(null);
      setMigrationDismissed(false);

      if (!nextUserId) {
        setCloudProjects([]);
        setCloudProjectsError(null);
        setLocalMigrationCandidates([]);
        return;
      }

      setLocalMigrationCandidates(loadAllLocalProjectsForMigration());
      const draft = loadPendingCloudDraft(nextUserId);
      if (draft) {
        hydrateFromPersistedState(draft.state);
        activeCloudVersionRef.current = draft.expectedVersion;
        setActiveCloudVersion(draft.expectedVersion);
        setCloudSyncStatus("error");
        setCloudSyncError(
          "Recovered an unsaved draft after a previous cloud save failure. Click Retry Save to sync it to your account."
        );
      }
    }

    if (nextUserId && accessToken) {
      void refreshCloudProjects();
    }
  }, [
    accessToken,
    currentUser?.id,
    hydrateFromPersistedState,
    isCloudAuthEnabled,
    isLoadingAuthSession,
    refreshCloudProjects,
    resetActiveWorkspaceState,
  ]);

  const saveCurrentProjectToCloud = useCallback(
    async (options?: {
      forceOverwrite?: boolean;
      stateOverride?: PersistedProjectState;
    }): Promise<boolean> => {
      if (!isCloudAuthEnabled || !currentUser || !accessToken) return false;
      if (cloudSaveTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(cloudSaveTimerRef.current);
        cloudSaveTimerRef.current = null;
      }

      if (cloudSaveInFlightRef.current) {
        if (options?.stateOverride && cloudSavePromiseRef.current) {
          try {
            await cloudSavePromiseRef.current;
          } catch {
            // Proceed to persist explicit stateOverride below
          }
        } else {
          cloudSaveQueuedRef.current = true;
          return false;
        }
      }

      const snap = latestSnapshotRef.current;
      const effectiveAnalysis = options?.stateOverride?.analysis ?? snap.analysis;
      if (!effectiveAnalysis) return false;

      const statePayload: PersistedProjectState = options?.stateOverride ?? {
        version: 1,
        projectTitle: snap.projectTitle.trim() || null,
        archived: snap.projectArchived,
        archivedAt: snap.projectArchivedAt,
        lastOpenedAt: snap.projectLastOpenedAt,
        analysis: effectiveAnalysis,
        clarificationResponses: snap.clarificationResponses,
        decisionLedger: snap.decisionLedger,
        editableBrief: snap.editableBrief,
        checklist: snap.checklist,
        editedBriefFields: snap.editedBriefFields,
        removedChecklistIds: snap.removedChecklistIds,
        briefMergeConflicts: snap.briefMergeConflicts,
        traceabilityLinks: snap.traceabilityLinks,
        scopeChangeHistory: snap.scopeChangeHistory,
        updatedAt: new Date().toISOString(),
      };

      const projectId = effectiveAnalysis.analysis_id;
      const expectedVersion = options?.forceOverwrite
        ? cloudConflictProject?.version ?? activeCloudVersionRef.current
        : activeCloudVersionRef.current;

      const isBrowserOffline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      if (isBrowserOffline || connectionState === "error") {
        savePendingCloudDraft(
          currentUser.id,
          projectId,
          expectedVersion,
          statePayload
        );
        setCloudSyncStatus("offline");
        setCloudSyncError(
          "You appear offline or disconnected from the backend API. Your edits are kept safely in this workspace—click Retry Cloud Save once reconnected."
        );
        return false;
      }

      cloudSaveInFlightRef.current = true;
      cloudDirtyRef.current = false;
      setCloudSyncStatus("saving");
      setCloudSyncError(null);

      const resolvedProjectName =
        statePayload.projectTitle?.trim() ||
        statePayload.editableBrief?.project_overview?.split(".")[0]?.slice(0, 120) ||
        effectiveAnalysis.project_type ||
        "Untitled Project";

      const runSave = async (): Promise<boolean> => {
        try {
          const record =
            expectedVersion === null
              ? await createCloudProject(accessToken, {
                  project_name: resolvedProjectName,
                  expected_version: null,
                  state: statePayload,
                })
              : await updateCloudProject(accessToken, projectId, {
                  project_name: resolvedProjectName,
                  expected_version: expectedVersion,
                  state: statePayload,
                });

          activeCloudVersionRef.current = record.version;
          setActiveCloudVersion(record.version);
          setCloudSyncStatus("saved");
          setCloudSyncError(null);
          setCloudConflictProject(null);
          clearPendingCloudDraft(currentUser.id);
          setCloudProjects((prev) => {
            const summary: CloudProjectSummary = {
              id: record.id,
              owner_id: record.owner_id,
              project_name: record.project_name,
              project_type: record.project_type,
              snippet: record.snippet,
              schema_version: record.schema_version,
              version: record.version,
              readiness_score: record.readiness_score,
              readiness_classification: record.readiness_classification,
              unresolved_decisions: record.unresolved_decisions,
              total_decisions: record.total_decisions,
              is_example: record.is_example,
              archived: Boolean(record.archived ?? record.state?.archived),
              archived_at: record.archived_at ?? record.state?.archivedAt ?? null,
              last_opened_at:
                record.last_opened_at ?? record.state?.lastOpenedAt ?? null,
              created_at: record.created_at,
              updated_at: record.updated_at,
            };
            const filtered = prev.filter((p) => p.id !== record.id);
            return [summary, ...filtered];
          });
          return true;
        } catch (err) {
          savePendingCloudDraft(
            currentUser.id,
            projectId,
            expectedVersion,
            statePayload
          );
          if (err instanceof ApiError && err.status === 409) {
            setCloudSyncStatus("conflict");
            setCloudConflictProject(err.serverProject ?? null);
            setCloudSyncError(
              err.message ||
                "This project was updated in another session. Review whether to load the server version or save your current edits."
            );
          } else if (err instanceof ApiError) {
            setCloudSyncStatus("error");
            setCloudSyncError(
              `${err.message} Your local edits remain safely in this workspace—click Retry Save when connected.`
            );
          } else {
            setCloudSyncStatus("error");
            setCloudSyncError(
              "Unable to save changes to your cloud project right now. Your edits remain safely in this workspace."
            );
          }
          return false;
        } finally {
          cloudSaveInFlightRef.current = false;
          cloudSavePromiseRef.current = null;
          if (cloudSaveQueuedRef.current) {
            cloudSaveQueuedRef.current = false;
            if (!cloudConflictProject) {
              void saveCurrentProjectToCloud();
            }
          }
        }
      };

      const savePromise = runSave();
      cloudSavePromiseRef.current = savePromise;
      return savePromise;
    },
    [
      accessToken,
      cloudConflictProject,
      connectionState,
      currentUser,
      isCloudAuthEnabled,
    ]
  );

  useEffect(() => {
    if (
      !isCloudAuthEnabled ||
      !currentUser ||
      !accessToken ||
      !analysis ||
      hydratingCloudRef.current ||
      !cloudDirtyRef.current ||
      cloudSyncStatus === "conflict"
    ) {
      return;
    }

    if (cloudSyncStatus === "saved" || cloudSyncStatus === "idle") {
      setCloudSyncStatus("pending");
    }

    if (typeof window === "undefined") return;
    if (cloudSaveTimerRef.current !== null) {
      window.clearTimeout(cloudSaveTimerRef.current);
    }
    const delayMs = activeCloudVersionRef.current === null ? 150 : 650;
    cloudSaveTimerRef.current = window.setTimeout(() => {
      cloudSaveTimerRef.current = null;
      void saveCurrentProjectToCloud();
    }, delayMs);

    return () => {
      if (cloudSaveTimerRef.current !== null) {
        window.clearTimeout(cloudSaveTimerRef.current);
        cloudSaveTimerRef.current = null;
      }
    };
  }, [
    accessToken,
    analysis,
    projectTitle,
    projectArchived,
    projectArchivedAt,
    briefMergeConflicts,
    checklist,
    clarificationResponses,
    cloudSyncStatus,
    currentUser,
    decisionLedger,
    editableBrief,
    editedBriefFields,
    isCloudAuthEnabled,
    removedChecklistIds,
    traceabilityLinks,
    scopeChangeHistory,
    saveCurrentProjectToCloud,
  ]);

  const readinessAssessment = useMemo<ReadinessAssessment | null>(() => {
    if (!analysis) return null;
    return computeReadinessAssessment({
      analysis,
      decisions: decisionLedger,
      checklist,
      brief: editableBrief ?? analysis.generated_brief,
    });
  }, [analysis, decisionLedger, checklist, editableBrief]);

  const traceabilityGraph = useMemo<ProjectTraceabilityGraph | null>(() => {
    if (!analysis) return null;
    return buildProjectTraceabilityGraph({
      analysis,
      decisions: decisionLedger,
      checklist,
      risks: readinessAssessment?.risks ?? [],
      traceabilityLinks,
    });
  }, [analysis, decisionLedger, checklist, readinessAssessment?.risks, traceabilityLinks]);

  const applyNewAnalysis = useCallback(
    (result: AnalysisResponse) => {
      const initialClarifications = buildInitialClarificationState(result);
      const initialLedger = buildInitialDecisionLedger(
        result,
        initialClarifications
      );
      cloudDirtyRef.current = Boolean(isCloudAuthEnabled && currentUser);
      activeCloudVersionRef.current = null;
      setActiveCloudVersion(null);
      setCloudSyncStatus(isCloudAuthEnabled && currentUser ? "pending" : "idle");
      setCloudSyncError(null);
      setCloudConflictProject(null);
      setProjectTitle(
        result.generated_brief.project_overview
          ?.split(".")[0]
          ?.slice(0, 120)
          ?.trim() ||
          result.project_type ||
          "Untitled Scoping Project"
      );
      setProjectArchived(false);
      setProjectArchivedAt(null);
      setProjectLastOpenedAt(new Date().toISOString());
      setAnalysis(result);
      setEditableBrief(result.generated_brief);
      setChecklist(result.deliverables_checklist);
      setClarificationResponses(initialClarifications);
      setDecisionLedger(initialLedger);
      setSelectedDecisionId(initialLedger[0]?.id ?? null);
      setEditedBriefFields({});
      setRemovedChecklistIds([]);
      setBriefMergeConflicts([]);
      setTraceabilityLinks([]);
      setScopeChangeHistory([]);
      setFocusedRequirementId(null);
      if (!isCloudAuthEnabled) {
        setActiveProjectId(result.analysis_id);
      }

      const firstWithEvidence = result.requirements.find(
        (r) => r.evidence_verified && r.evidence_matches.length > 0
      );
      setActiveEvidence(
        firstWithEvidence
          ? {
              id: firstWithEvidence.id,
              label: `${firstWithEvidence.id}: ${firstWithEvidence.title}`,
              matches: firstWithEvidence.evidence_matches,
            }
          : null
      );
    },
    [currentUser, isCloudAuthEnabled]
  );

  const validateBeforeSubmit = useCallback((): string | null => {
    if (!originalRequest.trim()) {
      return "Please enter a client project request before running analysis.";
    }
    if (originalRequest.length > MAX_REQUEST_CHARS) {
      return `Project request exceeds the ${MAX_REQUEST_CHARS.toLocaleString()} character limit.`;
    }
    return null;
  }, [originalRequest]);

  const runLiveAnalysis = useCallback(async (): Promise<boolean> => {
    if (connectionState !== "ready") {
      setErrorMessage(
        connectionState === "error"
          ? "Unable to reach the demo server right now. Click Retry above before running analysis."
          : "Demo server is still connecting. Analysis will unlock automatically once connected."
      );
      setErrorCode("BACKEND_NOT_READY");
      return false;
    }

    const validationErr = validateBeforeSubmit();
    if (validationErr) {
      setErrorMessage(validationErr);
      setErrorCode("VALIDATION_ERROR");
      return false;
    }

    if (!privacyAcknowledged) {
      setErrorMessage(
        "Please acknowledge the Google Gemini API disclosure before submitting a live request."
      );
      setErrorCode("PRIVACY_ACKNOWLEDGEMENT_REQUIRED");
      return false;
    }

    setIsAnalyzing(true);
    setErrorMessage(null);
    setErrorCode(null);
    try {
      const result = await analyzeProjectRequest({
        original_request: originalRequest,
        optional_project_type: optionalProjectType || null,
        turnstile_token: turnstileToken,
        privacy_acknowledged: privacyAcknowledged,
      });
      applyNewAnalysis(result);
      return true;
    } catch (err) {
      if (err instanceof ApiError) {
        const retryHint =
          err.status === 429 && err.retryAfter
            ? ` Please wait approximately ${err.retryAfter} second(s) before retrying.`
            : "";
        setErrorMessage(`${err.message}${retryHint}`);
        setErrorCode(err.code);
      } else {
        setErrorMessage(
          "Could not reach the BriefReady backend API. Ensure FastAPI is running on port 8000. Your input has been preserved."
        );
        setErrorCode("NETWORK_ERROR");
      }
      return false;
    } finally {
      setIsAnalyzing(false);
      // Turnstile tokens are single-use; clear and reset widget after each live attempt.
      setTurnstileToken(null);
      setTurnstileResetSignal((c) => c + 1);
    }
  }, [
    applyNewAnalysis,
    connectionState,
    optionalProjectType,
    originalRequest,
    privacyAcknowledged,
    turnstileToken,
    validateBeforeSubmit,
  ]);

  const runSampleDemoAnalysis = useCallback(async (): Promise<boolean> => {
    if (connectionState !== "ready") {
      setErrorMessage(
        connectionState === "error"
          ? "Unable to reach the demo server right now. Click Retry above before running the sample demo."
          : "Demo server is still connecting. Sample demo actions will unlock automatically once connected."
      );
      setErrorCode("BACKEND_NOT_READY");
      return false;
    }

    const validationErr = validateBeforeSubmit();
    if (validationErr) {
      setErrorMessage(validationErr);
      setErrorCode("VALIDATION_ERROR");
      return false;
    }

    setIsAnalyzing(true);
    setErrorMessage(null);
    setErrorCode(null);
    try {
      const result = await analyzeSampleDemo({
        original_request: originalRequest,
        optional_project_type: optionalProjectType || null,
        privacy_acknowledged: false,
      });
      applyNewAnalysis(result);
      return true;
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
        setErrorCode(err.code);
      } else {
        setErrorMessage(
          "Could not reach the BriefReady backend API to run the sample demo. Your input has been preserved."
        );
        setErrorCode("NETWORK_ERROR");
      }
      return false;
    } finally {
      setIsAnalyzing(false);
    }
  }, [
    applyNewAnalysis,
    connectionState,
    optionalProjectType,
    originalRequest,
    validateBeforeSubmit,
  ]);

  const clearWorkspace = useCallback(() => {
    setOriginalRequest("");
    setOptionalProjectType("");
    setErrorMessage(null);
    setErrorCode(null);
  }, []);

  const loadSamplePreset = useCallback((preset: SampleRequestPreset) => {
    setOriginalRequest(preset.original_request);
    setOptionalProjectType(preset.optional_project_type);
    setErrorMessage(null);
    setErrorCode(null);
  }, []);

  const selectRequirementEvidence = useCallback((req: Requirement) => {
    if (req.evidence_matches.length > 0) {
      setActiveEvidence({
        id: req.id,
        label: `${req.id}: ${req.title}`,
        matches: req.evidence_matches,
      });
    } else {
      setActiveEvidence(null);
    }
  }, []);

  const syncRebuiltBrief = useCallback(
    async (
      updatedAnalysis: AnalysisResponse,
      responsesMap: Record<string, ClarificationResponseState>,
      ledgerSnapshot: DecisionLedgerEntry[] = decisionLedger
    ) => {
      const confirmedAnswers: Record<string, string> = {};
      for (const [qid, st] of Object.entries(responsesMap)) {
        if (st.confirmedByClient && st.confirmedResponse.trim()) {
          confirmedAnswers[qid] = st.confirmedResponse.trim();
        }
      }

      const confirmedDecisionsPayload =
        toDecisionResolutionPayloads(ledgerSnapshot);

      let targetBrief: GeneratedBrief;
      let targetChecklist: DeliverableChecklistItem[];
      let syncedAnalysis = updatedAnalysis;

      if (!coreBackendReady) {
        // Never fire POST /api/brief/rebuild while backend is not ready; preserve local state cleanly.
        const fallback = buildLocalFallbackRebuiltBrief(
          updatedAnalysis,
          responsesMap,
          ledgerSnapshot
        );
        targetBrief = fallback.brief;
        targetChecklist = fallback.checklist;
      } else {
        try {
          const rebuilt = await rebuildBrief({
            original_request: updatedAnalysis.original_request,
            project_type: updatedAnalysis.project_type,
            project_summary: updatedAnalysis.project_summary,
            requirements: updatedAnalysis.requirements,
            missing_decisions: updatedAnalysis.missing_decisions,
            clarification_questions: updatedAnalysis.clarification_questions,
            confirmed_client_answers: confirmedAnswers,
            confirmed_decisions: confirmedDecisionsPayload,
            draft_acceptance_criteria_suggestions:
              updatedAnalysis.generated_brief.draft_acceptance_criteria_suggestions,
            optional_ai_suggestions:
              updatedAnalysis.generated_brief.optional_ai_suggestions,
            contradictions_count: updatedAnalysis.contradictions.length,
          });
          syncedAnalysis = {
            ...updatedAnalysis,
            counts: { ...rebuilt.counts },
            generated_brief: rebuilt.generated_brief,
            deliverables_checklist: rebuilt.deliverables_checklist,
          };
          setAnalysis((prev) =>
            prev
              ? {
                  ...prev,
                  counts: {
                    ...rebuilt.counts,
                  },
                  generated_brief: rebuilt.generated_brief,
                  deliverables_checklist: rebuilt.deliverables_checklist,
                }
              : prev
          );
          targetBrief = rebuilt.generated_brief;
          targetChecklist = rebuilt.deliverables_checklist;
        } catch {
          // Apply deterministic local rebuild cleanly if backend endpoint is offline.
          const fallback = buildLocalFallbackRebuiltBrief(
            updatedAnalysis,
            responsesMap,
            ledgerSnapshot
          );
          targetBrief = fallback.brief;
          targetChecklist = fallback.checklist;
        }
      }

      const { mergedBrief, conflicts } = mergeBriefPreservingEdits({
        currentBrief: editableBrief ?? updatedAnalysis.generated_brief,
        rebuiltBrief: targetBrief,
        editedFields: editedBriefFields,
        existingConflicts: briefMergeConflicts,
      });
      const mergedChecklist = mergeChecklistPreservingState({
        currentChecklist: latestSnapshotRef.current.checklist,
        rebuiltChecklist: targetChecklist,
        removedChecklistIds,
      });
      cloudDirtyRef.current = true;
      setEditableBrief(mergedBrief);
      setBriefMergeConflicts(conflicts);
      setChecklist(mergedChecklist);
      return {
        updatedAnalysis: syncedAnalysis,
        mergedBrief,
        mergedChecklist,
        updatedConflicts: conflicts,
      };
    },
    [
      coreBackendReady,
      decisionLedger,
      editableBrief,
      editedBriefFields,
      briefMergeConflicts,
      removedChecklistIds,
    ]
  );

  const reviewRequirementClassification = useCallback(
    async (requirementId: string, nextStatus: ClassificationStatus) => {
      if (!analysis) return;

      const updatedReqs = analysis.requirements.map((req) =>
        req.id === requirementId
          ? {
              ...req,
              status: nextStatus,
              manually_reviewed: true,
            }
          : req
      );
      const updatedAnalysis: AnalysisResponse = {
        ...analysis,
        requirements: updatedReqs,
        counts: localComputeCounts(updatedReqs, analysis, decisionLedger),
      };
      cloudDirtyRef.current = true;
      setAnalysis(updatedAnalysis);
      await syncRebuiltBrief(
        updatedAnalysis,
        clarificationResponses,
        decisionLedger
      );
    },
    [analysis, clarificationResponses, decisionLedger, syncRebuiltBrief]
  );

  const updateDeveloperNote = useCallback(
    (questionId: string, note: string) => {
      cloudDirtyRef.current = true;
      setClarificationResponses((prev) => ({
        ...prev,
        [questionId]: {
          ...(prev[questionId] ?? {
            developerNote: "",
            selectedSuggestion: "",
            clientResponseDraft: "",
            confirmedByClient: false,
            confirmedResponse: "",
            confirmedAt: null,
          }),
          developerNote: note,
        },
      }));
      setDecisionLedger((prev) =>
        prev.map((d) =>
          d.linkedQuestionId === questionId ? { ...d, notes: note } : d
        )
      );
    },
    []
  );

  const selectSuggestedOption = useCallback(
    (questionId: string, option: string) => {
      cloudDirtyRef.current = true;
      setClarificationResponses((prev) => ({
        ...prev,
        [questionId]: {
          ...(prev[questionId] ?? {
            developerNote: "",
            selectedSuggestion: "",
            clientResponseDraft: "",
            confirmedByClient: false,
            confirmedResponse: "",
            confirmedAt: null,
          }),
          selectedSuggestion: option,
          clientResponseDraft: option,
        },
      }));
    },
    []
  );

  const updateClientResponseDraft = useCallback(
    (questionId: string, draft: string) => {
      cloudDirtyRef.current = true;
      setClarificationResponses((prev) => ({
        ...prev,
        [questionId]: {
          ...(prev[questionId] ?? {
            developerNote: "",
            selectedSuggestion: "",
            clientResponseDraft: "",
            confirmedByClient: false,
            confirmedResponse: "",
            confirmedAt: null,
          }),
          clientResponseDraft: draft,
        },
      }));
    },
    []
  );

  const confirmClientResponse = useCallback(
    async (questionId: string) => {
      if (!analysis) return;
      const existing = clarificationResponses[questionId];
      const textToConfirm = existing?.clientResponseDraft.trim();
      if (!textToConfirm) return;

      const confirmedAt = new Date().toISOString();
      const nextResponses: Record<string, ClarificationResponseState> = {
        ...clarificationResponses,
        [questionId]: {
          ...existing,
          confirmedByClient: true,
          confirmedResponse: textToConfirm,
          confirmedAt,
        },
      };
      setClarificationResponses(nextResponses);

      const nextLedger = decisionLedger.map((entry) => {
        if (entry.linkedQuestionId !== questionId) return entry;
        const result = applyDecisionEntryUpdate(
          entry,
          {
            status: "Confirmed",
            clientResponse: textToConfirm,
            notes: existing.developerNote,
          },
          "client_confirmation"
        );
        return result.updated;
      });
      setDecisionLedger(nextLedger);

      const updatedAnalysis: AnalysisResponse = {
        ...analysis,
        counts: localComputeCounts(analysis.requirements, analysis, nextLedger),
      };
      setAnalysis(updatedAnalysis);
      await syncRebuiltBrief(updatedAnalysis, nextResponses, nextLedger);
    },
    [analysis, clarificationResponses, decisionLedger, syncRebuiltBrief]
  );

  const updateDecisionEntry = useCallback(
    async (
      decisionId: string,
      patch: DecisionEntryPatch
    ): Promise<{ ok: boolean; error: string | null }> => {
      if (!analysis) {
        return { ok: false, error: "No active project analysis." };
      }
      const target = decisionLedger.find((d) => d.id === decisionId);
      if (!target) {
        return { ok: false, error: `Decision ${decisionId} was not found.` };
      }

      const applied = applyDecisionEntryUpdate(target, patch, "user");
      if (applied.error) {
        return { ok: false, error: applied.error };
      }

      const nextLedger = decisionLedger.map((d) =>
        d.id === decisionId ? applied.updated : d
      );
      cloudDirtyRef.current = true;
      setDecisionLedger(nextLedger);

      // Bidirectional sync back to ClarificationResponses when linked to a question
      let nextResponses = clarificationResponses;
      if (target.linkedQuestionId) {
        const qid = target.linkedQuestionId;
        const prevResp = clarificationResponses[qid] ?? {
          developerNote: "",
          selectedSuggestion: "",
          clientResponseDraft: "",
          confirmedByClient: false,
          confirmedResponse: "",
          confirmedAt: null,
        };
        const isNowConfirmed =
          applied.updated.status === "Confirmed" &&
          Boolean(applied.updated.clientResponse.trim());
        nextResponses = {
          ...clarificationResponses,
          [qid]: {
            ...prevResp,
            developerNote: applied.updated.notes,
            clientResponseDraft:
              applied.updated.clientResponse || prevResp.clientResponseDraft,
            confirmedByClient: isNowConfirmed,
            confirmedResponse: isNowConfirmed
              ? applied.updated.clientResponse.trim()
              : "",
            confirmedAt: isNowConfirmed ? applied.updated.confirmedAt : null,
          },
        };
        setClarificationResponses(nextResponses);
      }

      const updatedAnalysis: AnalysisResponse = {
        ...analysis,
        counts: localComputeCounts(analysis.requirements, analysis, nextLedger),
      };
      setAnalysis(updatedAnalysis);

      const statusTransitionAffectsBrief =
        applied.updated.status !== target.status ||
        (applied.updated.status === "Confirmed" &&
          applied.updated.clientResponse !== target.clientResponse);

      if (statusTransitionAffectsBrief) {
        await syncRebuiltBrief(updatedAnalysis, nextResponses, nextLedger);
      }
      return { ok: true, error: null };
    },
    [analysis, clarificationResponses, decisionLedger, syncRebuiltBrief]
  );

  const addDecisionEntry = useCallback(
    (params: {
      title: string;
      category: string;
      impact: RiskSeverity;
      whyItMatters: string;
      clarificationQuestion?: string;
      owner?: string;
    }): DecisionLedgerEntry | null => {
      if (!analysis || !params.title.trim()) return null;
      const created = createManualDecisionEntry({
        projectId: analysis.analysis_id,
        existingEntries: decisionLedger,
        ...params,
      });
      markCloudDirty();
      setDecisionLedger((prev) => [created, ...prev]);
      setSelectedDecisionId(created.id);
      return created;
    },
    [analysis, decisionLedger]
  );

  const switchPersistedProject = useCallback(
    (projectId: string): boolean => {
      const loaded = loadPersistedProject(projectId);
      if (!loaded) return false;
      const stamped: PersistedProjectState = {
        ...loaded,
        lastOpenedAt: new Date().toISOString(),
      };
      hydrateFromPersistedState(stamped);
      setActiveProjectId(loaded.analysis.analysis_id);
      return true;
    },
    [hydrateFromPersistedState]
  );

  const updateProjectTitle = useCallback(
    (nextTitle: string) => {
      markCloudDirty();
      setProjectTitle(nextTitle.slice(0, 200));
    },
    [markCloudDirty]
  );

  const buildActiveProjectStateSnapshot =
    useCallback((): PersistedProjectState | null => {
      const snap = latestSnapshotRef.current;
      if (!snap.analysis) return null;
      return {
        version: 1,
        projectTitle: snap.projectTitle.trim() || null,
        archived: snap.projectArchived,
        archivedAt: snap.projectArchivedAt,
        lastOpenedAt: snap.projectLastOpenedAt,
        analysis: snap.analysis,
        clarificationResponses: snap.clarificationResponses,
        decisionLedger: snap.decisionLedger,
        editableBrief: snap.editableBrief,
        checklist: snap.checklist,
        editedBriefFields: snap.editedBriefFields,
        removedChecklistIds: snap.removedChecklistIds,
        briefMergeConflicts: snap.briefMergeConflicts,
        traceabilityLinks: snap.traceabilityLinks,
        scopeChangeHistory: snap.scopeChangeHistory,
        updatedAt: new Date().toISOString(),
      };
    }, []);

  const updateBriefField = useCallback(
    <K extends keyof GeneratedBrief>(field: K, value: GeneratedBrief[K]) => {
      cloudDirtyRef.current = true;
      setEditableBrief((prev) => (prev ? { ...prev, [field]: value } : prev));
      setEditedBriefFields((prev) =>
        prev[field] ? prev : { ...prev, [field]: true }
      );
    },
    []
  );

  const toggleChecklistItem = useCallback((itemId: string) => {
    cloudDirtyRef.current = true;
    setChecklist((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, completed: !item.completed } : item
      )
    );
  }, []);

  const updateChecklistEffort = useCallback(
    (itemId: string, estimatedHours: number | null) => {
      const normalized = normalizeEstimatedHours(estimatedHours);
      cloudDirtyRef.current = true;
      setChecklist((prev) =>
        prev.map((item) =>
          item.id === itemId ? { ...item, estimated_hours: normalized } : item
        )
      );
    },
    []
  );

  const addUserTraceabilityLink = useCallback(
    (params: {
      requirementId: string;
      targetType: UserTraceabilityLink["targetType"];
      targetId: string;
      relationship?: string;
      rationale?: string;
    }): UserTraceabilityLink | null => {
      if (!analysis || !params.requirementId || !params.targetId) return null;
      const duplicate = traceabilityLinks.some(
        (l) =>
          l.requirementId === params.requirementId &&
          l.targetType === params.targetType &&
          l.targetId === params.targetId
      );
      if (duplicate) return null;
      const suffix =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID().slice(0, 8)
          : `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const created: UserTraceabilityLink = {
        id: `TRL-${suffix}`,
        requirementId: params.requirementId,
        targetType: params.targetType,
        targetId: params.targetId,
        relationship: params.relationship?.trim() || "user_linked",
        rationale:
          params.rationale?.trim() ||
          "Approved explicit requirement trace link added by user.",
        approvedByUser: true,
        createdAt: new Date().toISOString(),
      };
      markCloudDirty();
      setTraceabilityLinks((prev) => [...prev, created]);
      return created;
    },
    [analysis, markCloudDirty, traceabilityLinks]
  );

  const removeUserTraceabilityLink = useCallback(
    (linkId: string) => {
      markCloudDirty();
      setTraceabilityLinks((prev) => prev.filter((l) => l.id !== linkId));
    },
    [markCloudDirty]
  );

  const acknowledgeDecisionReapprovalReview = useCallback(
    (decisionId: string) => {
      markCloudDirty();
      const ts = new Date().toISOString();
      setDecisionLedger((prev) =>
        prev.map((d) =>
          d.id === decisionId && d.needsReapproval
            ? {
                ...d,
                internalReviewAcknowledged: true,
                internalReviewAcknowledgedAt: ts,
                updatedAt: ts,
                history: [
                  ...d.history,
                  {
                    id: `evt_${Math.random().toString(36).slice(2, 10)}`,
                    timestamp: ts,
                    actor: "user",
                    action: "Internal re-approval impact reviewed",
                    fromStatus: d.status,
                    toStatus: d.status,
                    note: "Internal team acknowledged pending client re-approval impact. Client re-confirmation remains required.",
                  },
                ],
              }
            : d
        )
      );
    },
    [markCloudDirty]
  );

  const recordDecisionClientReapproval = useCallback(
    async (
      decisionId: string,
      revisedClientResponse: string
    ): Promise<{ ok: boolean; error: string | null }> => {
      if (!analysis) {
        return { ok: false, error: "No active project analysis." };
      }
      const target = decisionLedger.find((d) => d.id === decisionId);
      if (!target) {
        return { ok: false, error: `Decision ${decisionId} was not found.` };
      }
      const trimmed = revisedClientResponse.trim();
      if (!trimmed) {
        return {
          ok: false,
          error:
            "Client re-approval requires an explicit non-empty client re-confirmation response for the revised scope.",
        };
      }

      const ts = new Date().toISOString();
      const priorResponse = target.clientResponse.trim();
      const nextEntry: DecisionLedgerEntry = {
        ...target,
        status: "Confirmed",
        clientResponse: trimmed,
        decisionSummary: `Re-confirmed: ${trimmed}`,
        needsReapproval: false,
        reapprovalReason: null,
        internalReviewAcknowledged: false,
        internalReviewAcknowledgedAt: null,
        confirmedAt: ts,
        updatedAt: ts,
        history: [
          ...target.history,
          {
            id: `evt_${Math.random().toString(36).slice(2, 10)}`,
            timestamp: ts,
            actor: "client_confirmation",
            action: "Client re-approval recorded",
            fromStatus: target.status,
            toStatus: "Confirmed",
            note: priorResponse
              ? `Recorded explicit client re-confirmation: "${trimmed}" (prior response archived: "${priorResponse}").`
              : `Recorded explicit client re-confirmation: "${trimmed}".`,
          },
        ],
      };

      const nextLedger = decisionLedger.map((d) =>
        d.id === decisionId ? nextEntry : d
      );
      markCloudDirty();
      setDecisionLedger(nextLedger);

      let nextResponses = clarificationResponses;
      if (target.linkedQuestionId) {
        const qid = target.linkedQuestionId;
        const prevResp = clarificationResponses[qid] ?? {
          developerNote: target.notes,
          selectedSuggestion: "",
          clientResponseDraft: trimmed,
          confirmedByClient: false,
          confirmedResponse: "",
          confirmedAt: null,
        };
        nextResponses = {
          ...clarificationResponses,
          [qid]: {
            ...prevResp,
            clientResponseDraft: trimmed,
            confirmedByClient: true,
            confirmedResponse: trimmed,
            confirmedAt: ts,
          },
        };
        setClarificationResponses(nextResponses);
      }

      const updatedAnalysis: AnalysisResponse = {
        ...analysis,
        counts: localComputeCounts(analysis.requirements, analysis, nextLedger),
      };
      setAnalysis(updatedAnalysis);
      const synced = await syncRebuiltBrief(
        updatedAnalysis,
        nextResponses,
        nextLedger
      );
      if (isCloudAuthEnabled && currentUser && accessToken) {
        const stateOverride: PersistedProjectState = {
          version: 1,
          projectTitle: latestSnapshotRef.current.projectTitle.trim() || null,
          archived: latestSnapshotRef.current.projectArchived,
          archivedAt: latestSnapshotRef.current.projectArchivedAt,
          lastOpenedAt: latestSnapshotRef.current.projectLastOpenedAt,
          analysis: synced.updatedAnalysis,
          clarificationResponses: nextResponses,
          decisionLedger: nextLedger,
          editableBrief: synced.mergedBrief,
          checklist: synced.mergedChecklist,
          editedBriefFields,
          removedChecklistIds,
          briefMergeConflicts: synced.updatedConflicts,
          traceabilityLinks,
          scopeChangeHistory,
          updatedAt: new Date().toISOString(),
        };
        const savedOk = await saveCurrentProjectToCloud({ stateOverride });
        if (!savedOk) {
          return {
            ok: false,
            error:
              "Updated decision locally, but cloud storage sync did not complete (conflict or connection error). Resolve cloud sync before finalizing.",
          };
        }
      }
      return { ok: true, error: null };
    },
    [
      accessToken,
      analysis,
      clarificationResponses,
      currentUser,
      decisionLedger,
      editedBriefFields,
      isCloudAuthEnabled,
      markCloudDirty,
      removedChecklistIds,
      saveCurrentProjectToCloud,
      scopeChangeHistory,
      syncRebuiltBrief,
      traceabilityLinks,
    ]
  );

  const applyClientReviewResponseToDecision = useCallback(
    async (params: {
      decisionId: string;
      clientResponseText: string;
      snapshotHash: string;
      responseId: string;
    }): Promise<{ ok: boolean; error: string | null }> => {
      if (!analysis) {
        return { ok: false, error: "No active project analysis." };
      }
      const target = decisionLedger.find((d) => d.id === params.decisionId);
      if (!target) {
        return { ok: false, error: `Decision ${params.decisionId} was not found.` };
      }
      const trimmed = params.clientResponseText.trim();
      if (!trimmed) {
        return {
          ok: false,
          error: "Client response text cannot be empty when confirming a decision.",
        };
      }
      if (target.needsReapproval) {
        return recordDecisionClientReapproval(params.decisionId, trimmed);
      }

      const shortHash = params.snapshotHash.slice(0, 8);
      const provenanceLine = `Confirmed via Client Review #${shortHash} (${params.responseId}).`;
      const nextNotes = target.notes.trim()
        ? `${target.notes.trim()}\n${provenanceLine}`
        : provenanceLine;
      const applied = applyDecisionEntryUpdate(
        target,
        {
          status: "Confirmed",
          clientResponse: trimmed,
          notes: nextNotes,
        },
        "client_confirmation"
      );
      if (applied.error) {
        return { ok: false, error: applied.error };
      }

      const nextLedger = decisionLedger.map((d) =>
        d.id === params.decisionId ? applied.updated : d
      );
      markCloudDirty();
      setDecisionLedger(nextLedger);

      let nextResponses = clarificationResponses;
      if (target.linkedQuestionId) {
        const qid = target.linkedQuestionId;
        const prevResp = clarificationResponses[qid] ?? {
          developerNote: "",
          selectedSuggestion: "",
          clientResponseDraft: "",
          confirmedByClient: false,
          confirmedResponse: "",
          confirmedAt: null,
        };
        nextResponses = {
          ...clarificationResponses,
          [qid]: {
            ...prevResp,
            clientResponseDraft: trimmed,
            confirmedByClient: true,
            confirmedResponse: trimmed,
            confirmedAt: applied.updated.confirmedAt,
          },
        };
        setClarificationResponses(nextResponses);
      }

      const updatedAnalysis: AnalysisResponse = {
        ...analysis,
        counts: localComputeCounts(analysis.requirements, analysis, nextLedger),
      };
      setAnalysis(updatedAnalysis);
      const synced = await syncRebuiltBrief(
        updatedAnalysis,
        nextResponses,
        nextLedger
      );
      if (isCloudAuthEnabled && currentUser && accessToken) {
        const stateOverride: PersistedProjectState = {
          version: 1,
          projectTitle: latestSnapshotRef.current.projectTitle.trim() || null,
          archived: latestSnapshotRef.current.projectArchived,
          archivedAt: latestSnapshotRef.current.projectArchivedAt,
          lastOpenedAt: latestSnapshotRef.current.projectLastOpenedAt,
          analysis: synced.updatedAnalysis,
          clarificationResponses: nextResponses,
          decisionLedger: nextLedger,
          editableBrief: synced.mergedBrief,
          checklist: synced.mergedChecklist,
          editedBriefFields,
          removedChecklistIds,
          briefMergeConflicts: synced.updatedConflicts,
          traceabilityLinks,
          scopeChangeHistory,
          updatedAt: new Date().toISOString(),
        };
        const savedOk = await saveCurrentProjectToCloud({ stateOverride });
        if (!savedOk) {
          return {
            ok: false,
            error:
              "Updated decision locally, but cloud storage sync did not complete (conflict or connection error). Resolve cloud sync before marking feedback applied.",
          };
        }
      }
      return { ok: true, error: null };
    },
    [
      accessToken,
      analysis,
      clarificationResponses,
      currentUser,
      decisionLedger,
      editedBriefFields,
      isCloudAuthEnabled,
      markCloudDirty,
      recordDecisionClientReapproval,
      removedChecklistIds,
      saveCurrentProjectToCloud,
      scopeChangeHistory,
      syncRebuiltBrief,
      traceabilityLinks,
    ]
  );

  const applyScopeChange = useCallback(
    async (
      preview: ScopeChangeImpactPreview
    ): Promise<ScopeChangeRecord | null> => {
      if (!analysis) return null;
      const ts = new Date().toISOString();
      const record = createScopeChangeRecord(preview, "applied", ts);

      const updatedReqs = analysis.requirements.map((req) =>
        req.id === preview.requirementId
          ? {
              ...req,
              title: preview.proposedTitle,
              description: preview.proposedDescription,
              status: preview.proposedStatus,
              manually_reviewed: true,
            }
          : req
      );

      const reapprovalSet = new Set(preview.confirmedDecisionsRequiringReapproval);
      const nextLedger = decisionLedger.map((dec) => {
        if (!reapprovalSet.has(dec.id)) return dec;
        return {
          ...dec,
          needsReapproval: true,
          reapprovalReason: `Requirement ${preview.requirementId} changed ("${preview.changeSummary}") — client confirmation response preserved, but scope change requires client re-approval.`,
          updatedAt: ts,
          history: [
            ...dec.history,
            {
              id: `evt_${Math.random().toString(36).slice(2, 10)}`,
              timestamp: ts,
              actor: "system" as const,
              action: "Flagged for re-approval (scope change)",
              fromStatus: dec.status,
              toStatus: dec.status,
              note: `Upstream change ${record.id} to ${preview.requirementId} affects this confirmed decision. Original response retained; explicit re-approval needed.`,
            },
          ],
        };
      });

      const updatedAnalysis: AnalysisResponse = {
        ...analysis,
        requirements: updatedReqs,
        counts: localComputeCounts(updatedReqs, analysis, nextLedger),
      };

      markCloudDirty();
      setAnalysis(updatedAnalysis);
      setDecisionLedger(nextLedger);
      setScopeChangeHistory((prev) => [record, ...prev]);

      await syncRebuiltBrief(updatedAnalysis, clarificationResponses, nextLedger);
      return record;
    },
    [
      analysis,
      clarificationResponses,
      decisionLedger,
      markCloudDirty,
      syncRebuiltBrief,
    ]
  );

  const addChecklistItem = useCallback((title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    cloudDirtyRef.current = true;
    const uniqueSuffix =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().slice(0, 8)
        : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setChecklist((prev) => [
      ...prev,
      {
        id: `DEL-CUSTOM-${uniqueSuffix}`,
        title: trimmed,
        confirmed: true,
        status_label: "User-added",
        source_requirement_id: null,
        completed: false,
      },
    ]);
  }, []);

  const removeChecklistItem = useCallback(
    (itemId: string) => {
      const target = checklist.find((item) => item.id === itemId);
      cloudDirtyRef.current = true;
      setChecklist((prev) => prev.filter((item) => item.id !== itemId));
      if (target && !target.id.startsWith("DEL-CUSTOM-")) {
        const deletionKey = getChecklistDeletionKey(target);
        setRemovedChecklistIds((prev) =>
          prev.includes(deletionKey) ? prev : [...prev, deletionKey]
        );
      }
    },
    [checklist]
  );

  const resolveBriefConflict = useCallback(
    (conflictId: string, strategy: "merge" | "keep_user") => {
      cloudDirtyRef.current = true;
      const target = briefMergeConflicts.find((c) => c.id === conflictId);
      if (!target) {
        setBriefMergeConflicts((prev) =>
          prev.filter((c) => c.id !== conflictId)
        );
        return;
      }

      if (strategy === "merge") {
        setEditableBrief((prev) => {
          if (!prev) return prev;
          if (target.field === "confirmed_requirements") {
            const existing = new Set(prev.confirmed_requirements);
            const mergedLines = [
              ...prev.confirmed_requirements,
              ...target.newlyConfirmedLines.filter((l) => !existing.has(l)),
            ];
            return { ...prev, confirmed_requirements: mergedLines };
          }
          if (target.field === "outstanding_decisions") {
            return {
              ...prev,
              outstanding_decisions: [...target.newlyConfirmedLines],
            };
          }
          return prev;
        });
      }

      setBriefMergeConflicts((prev) =>
        prev.filter((c) => c.id !== conflictId)
      );
    },
    [briefMergeConflicts]
  );

  const focusRequirementInDashboard = useCallback(
    (reqId: string) => {
      setFocusedRequirementId(reqId);
      if (!analysis) return;
      const req = analysis.requirements.find((r) => r.id === reqId);
      if (req) {
        selectRequirementEvidence(req);
      }
    },
    [analysis, selectRequirementEvidence]
  );

  const createDecisionFromRisk = useCallback(
    (risk: ScopeRiskItem): DecisionLedgerEntry | null => {
      if (!analysis) return null;
      const existing = decisionLedger.find(
        (d) =>
          (risk.linked_contradiction_id &&
            d.linkedContradictionId === risk.linked_contradiction_id) ||
          (risk.linked_requirement_ids.length > 0 &&
            risk.linked_requirement_ids.every((rid) =>
              d.linkedRequirementIds.includes(rid)
            ))
      );
      if (existing) {
        setSelectedDecisionId(existing.id);
        return existing;
      }

      const firstReq =
        risk.linked_requirement_ids.length > 0
          ? analysis.requirements.find(
              (r) => r.id === risk.linked_requirement_ids[0]
            )
          : undefined;

      const created = createManualDecisionEntry({
        projectId: analysis.analysis_id,
        existingEntries: decisionLedger,
        title: risk.title.replace(/^Requirement Ambiguity:\s*/i, ""),
        category: risk.category || "Scope",
        impact: risk.severity,
        whyItMatters: risk.description,
        clarificationQuestion: firstReq
          ? `Can the client clarify scope and boundaries for ${firstReq.id} (${firstReq.title})?`
          : "",
        linkedRequirementIds: risk.linked_requirement_ids,
        evidenceQuote: risk.evidence_quote,
        evidenceVerified: Boolean(firstReq?.evidence_verified && risk.evidence_quote),
        linkedContradictionId: risk.linked_contradiction_id,
      });
      markCloudDirty();
      setDecisionLedger((prev) => [created, ...prev]);
      setSelectedDecisionId(created.id);
      return created;
    },
    [analysis, decisionLedger]
  );

  const applyCloudRecord = useCallback(
    (record: CloudProjectRecord) => {
      hydrateFromPersistedState(record.state);
      activeCloudVersionRef.current = record.version;
      setActiveCloudVersion(record.version);
      setCloudSyncStatus("saved");
      setCloudSyncError(null);
      setCloudConflictProject(null);
      if (currentUser) {
        clearPendingCloudDraft(currentUser.id);
      }
    },
    [currentUser, hydrateFromPersistedState]
  );

  const openCloudProject = useCallback(
    async (projectId: string): Promise<boolean> => {
      if (!isCloudAuthEnabled || !accessToken || !currentUser) return false;
      setCloudProjectsError(null);
      try {
        const record = await getCloudProject(accessToken, projectId);
        applyCloudRecord(record);
        return true;
      } catch (err) {
        if (err instanceof ApiError) {
          setCloudProjectsError(err.message);
        } else {
          setCloudProjectsError(
            "Could not load the selected project from cloud storage."
          );
        }
        return false;
      }
    },
    [accessToken, applyCloudRecord, currentUser, isCloudAuthEnabled]
  );

  const reloadCloudConflictProject = useCallback(async (): Promise<boolean> => {
    if (!isCloudAuthEnabled || !accessToken || !currentUser) return false;
    if (cloudConflictProject) {
      applyCloudRecord(cloudConflictProject);
      await refreshCloudProjects();
      return true;
    }
    if (!analysis) return false;
    const ok = await openCloudProject(analysis.analysis_id);
    if (ok) await refreshCloudProjects();
    return ok;
  }, [
    accessToken,
    analysis,
    applyCloudRecord,
    cloudConflictProject,
    currentUser,
    isCloudAuthEnabled,
    openCloudProject,
    refreshCloudProjects,
  ]);

  const deleteCloudProjectById = useCallback(
    async (projectId: string): Promise<boolean> => {
      if (!isCloudAuthEnabled || !accessToken || !currentUser) return false;
      setCloudProjectsError(null);
      try {
        await deleteCloudProject(accessToken, projectId);
        setCloudProjects((prev) => prev.filter((p) => p.id !== projectId));
        if (analysis?.analysis_id === projectId) {
          resetActiveWorkspaceState();
        }
        return true;
      } catch (err) {
        if (err instanceof ApiError) {
          setCloudProjectsError(err.message);
        } else {
          setCloudProjectsError(
            "Unable to delete the project from cloud storage right now."
          );
        }
        return false;
      }
    },
    [
      accessToken,
      analysis?.analysis_id,
      currentUser,
      isCloudAuthEnabled,
      resetActiveWorkspaceState,
    ]
  );

  const createExampleProjectInCloud =
    useCallback(async (): Promise<CloudProjectRecord | null> => {
      if (!isCloudAuthEnabled || !accessToken || !currentUser) return null;
      setIsCreatingExample(true);
      setCloudProjectsError(null);
      try {
        const record = await createCloudExampleProject(accessToken);
        applyCloudRecord(record);
        await refreshCloudProjects();
        return record;
      } catch (err) {
        if (err instanceof ApiError) {
          setCloudProjectsError(err.message);
        } else {
          setCloudProjectsError(
            "Unable to create the example project right now."
          );
        }
        return null;
      } finally {
        setIsCreatingExample(false);
      }
    }, [
      accessToken,
      applyCloudRecord,
      currentUser,
      isCloudAuthEnabled,
      refreshCloudProjects,
    ]);

  const migrateSelectedLocalProjects = useCallback(
    async (projectIds: string[]): Promise<ProjectMigrationResponse | null> => {
      if (!isCloudAuthEnabled || !accessToken || !currentUser) return null;
      const candidates = loadAllLocalProjectsForMigration();
      const chosen = candidates.filter((item) =>
        projectIds.includes(item.analysis.analysis_id)
      );
      if (chosen.length === 0) return null;

      setIsMigratingLocal(true);
      setCloudProjectsError(null);
      try {
        const response = await migrateLocalProjectsToCloud(accessToken, chosen);
        setMigrationResult(response);
        await refreshCloudProjects();
        return response;
      } catch (err) {
        if (err instanceof ApiError) {
          setCloudProjectsError(err.message);
        } else {
          setCloudProjectsError(
            "Could not migrate local projects right now. Your browser-local copies remain untouched."
          );
        }
        return null;
      } finally {
        setIsMigratingLocal(false);
      }
    },
    [accessToken, currentUser, isCloudAuthEnabled, refreshCloudProjects]
  );

  const startNewProjectWorkspace = useCallback(() => {
    resetActiveWorkspaceState();
  }, [resetActiveWorkspaceState]);

  const dismissMigrationPrompt = useCallback(() => {
    setMigrationDismissed(true);
  }, []);

  const importBackupProject = useCallback(
    async (
      normalizedState: PersistedProjectState
    ): Promise<{ ok: boolean; error: string | null; projectId: string | null }> => {
      const stamped: PersistedProjectState = {
        ...normalizedState,
        archived: false,
        archivedAt: null,
        lastOpenedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      if (isCloudAuthEnabled && currentUser && accessToken) {
        if (!coreBackendReady) {
          return {
            ok: false,
            error:
              "Backend API is not ready yet. Wait for connection before importing to cloud storage.",
            projectId: null,
          };
        }
        try {
          const created = await createCloudProject(accessToken, {
            project_name:
              stamped.projectTitle?.trim() ||
              stamped.analysis.project_type ||
              "Imported BriefReady Project",
            expected_version: null,
            state: stamped,
          });
          applyCloudRecord(created);
          await refreshCloudProjects();
          return { ok: true, error: null, projectId: created.id };
        } catch (err) {
          const message =
            err instanceof ApiError
              ? err.message
              : "Could not import backup project into cloud storage.";
          return { ok: false, error: message, projectId: null };
        }
      }

      savePersistedProject(stamped);
      setProjectIndex(loadProjectIndex());
      hydrateFromPersistedState(stamped);
      setActiveProjectId(stamped.analysis.analysis_id);
      return { ok: true, error: null, projectId: stamped.analysis.analysis_id };
    },
    [
      accessToken,
      applyCloudRecord,
      coreBackendReady,
      currentUser,
      hydrateFromPersistedState,
      isCloudAuthEnabled,
      refreshCloudProjects,
    ]
  );

  const toggleProjectArchiveById = useCallback(
    async (projectId: string, archived: boolean): Promise<boolean> => {
      if (isCloudAuthEnabled && currentUser && accessToken) {
        setCloudProjectsError(null);
        try {
          const existing = await getCloudProject(accessToken, projectId);
          const nextState: PersistedProjectState = {
            ...existing.state,
            archived,
            archivedAt: archived ? new Date().toISOString() : null,
            updatedAt: new Date().toISOString(),
          };
          const updated = await updateCloudProject(accessToken, projectId, {
            project_name: existing.project_name,
            expected_version: existing.version,
            state: nextState,
          });
          if (analysis?.analysis_id === projectId) {
            setProjectArchived(archived);
            setProjectArchivedAt(nextState.archivedAt ?? null);
            activeCloudVersionRef.current = updated.version;
            setActiveCloudVersion(updated.version);
          }
          await refreshCloudProjects();
          return true;
        } catch (err) {
          setCloudProjectsError(
            err instanceof ApiError
              ? err.message
              : "Unable to update archive status right now."
          );
          return false;
        }
      }

      const updatedLocal = setLocalProjectArchived(projectId, archived);
      setProjectIndex(loadProjectIndex());
      if (updatedLocal && analysis?.analysis_id === projectId) {
        setProjectArchived(archived);
        setProjectArchivedAt(updatedLocal.archivedAt ?? null);
      }
      return Boolean(updatedLocal);
    },
    [
      accessToken,
      analysis?.analysis_id,
      currentUser,
      isCloudAuthEnabled,
      refreshCloudProjects,
    ]
  );

  const deleteLocalProjectById = useCallback(
    (projectId: string) => {
      deleteLocalProject(projectId);
      setProjectIndex(loadProjectIndex());
      if (analysis?.analysis_id === projectId) {
        resetActiveWorkspaceState();
      }
    },
    [analysis?.analysis_id, resetActiveWorkspaceState]
  );

  const value = useMemo<AnalysisContextValue>(
    () => ({
      originalRequest,
      setOriginalRequest,
      optionalProjectType,
      setOptionalProjectType,
      samples,
      backendHealth,
      backendReadiness,
      connectionState,
      coreBackendReady,
      statusDetail,
      attemptCount,
      workspacePrepared,
      retryConnection,
      refreshHealth,
      privacyAcknowledged,
      setPrivacyAcknowledged,
      turnstileToken,
      setTurnstileToken,
      turnstileResetSignal,
      analysis,
      isAnalyzing,
      errorMessage,
      errorCode,
      clearError: () => {
        setErrorMessage(null);
        setErrorCode(null);
      },
      activeEvidence,
      setActiveEvidence,
      selectRequirementEvidence,
      runLiveAnalysis,
      runSampleDemoAnalysis,
      clearWorkspace,
      loadSamplePreset,
      reviewRequirementClassification,
      clarificationResponses,
      updateDeveloperNote,
      selectSuggestedOption,
      updateClientResponseDraft,
      confirmClientResponse,
      editableBrief,
      updateBriefField,
      checklist,
      toggleChecklistItem,
      updateChecklistEffort,
      addChecklistItem,
      removeChecklistItem,
      decisionLedger,
      readinessAssessment,
      traceabilityLinks,
      traceabilityGraph,
      scopeChangeHistory,
      addUserTraceabilityLink,
      removeUserTraceabilityLink,
      applyScopeChange,
      acknowledgeDecisionReapprovalReview,
      recordDecisionClientReapproval,
      applyClientReviewResponseToDecision,
      selectedDecisionId,
      setSelectedDecisionId,
      updateDecisionEntry,
      addDecisionEntry,
      projectIndex,
      switchPersistedProject,
      editedBriefFields,
      briefMergeConflicts,
      resolveBriefConflict,
      focusedRequirementId,
      setFocusedRequirementId,
      focusRequirementInDashboard,
      createDecisionFromRisk,
      isCloudAuthEnabled,
      cloudProjects,
      cloudProjectsLoading,
      cloudProjectsError,
      activeCloudVersion,
      cloudSyncStatus,
      cloudSyncError,
      cloudConflictProject,
      localMigrationCandidates,
      migrationResult,
      isMigratingLocal,
      isCreatingExample,
      migrationDismissed,
      refreshCloudProjects,
      openCloudProject,
      saveCurrentProjectToCloud,
      reloadCloudConflictProject,
      deleteCloudProjectById,
      createExampleProjectInCloud,
      migrateSelectedLocalProjects,
      startNewProjectWorkspace,
      dismissMigrationPrompt,
      projectTitle,
      updateProjectTitle,
      projectArchived,
      projectLastOpenedAt,
      buildActiveProjectStateSnapshot,
      importBackupProject,
      toggleProjectArchiveById,
      deleteLocalProjectById,
      onboardingOpen,
      setOnboardingOpen,
      onboardingDismissed,
      dismissOnboarding,
    }),
    [
      originalRequest,
      optionalProjectType,
      samples,
      backendHealth,
      backendReadiness,
      connectionState,
      coreBackendReady,
      statusDetail,
      attemptCount,
      workspacePrepared,
      retryConnection,
      refreshHealth,
      privacyAcknowledged,
      setPrivacyAcknowledged,
      turnstileToken,
      setTurnstileToken,
      turnstileResetSignal,
      analysis,
      isAnalyzing,
      errorMessage,
      errorCode,
      activeEvidence,
      selectRequirementEvidence,
      runLiveAnalysis,
      runSampleDemoAnalysis,
      clearWorkspace,
      loadSamplePreset,
      reviewRequirementClassification,
      clarificationResponses,
      updateDeveloperNote,
      selectSuggestedOption,
      updateClientResponseDraft,
      confirmClientResponse,
      editableBrief,
      updateBriefField,
      checklist,
      toggleChecklistItem,
      updateChecklistEffort,
      addChecklistItem,
      removeChecklistItem,
      decisionLedger,
      readinessAssessment,
      traceabilityLinks,
      traceabilityGraph,
      scopeChangeHistory,
      addUserTraceabilityLink,
      removeUserTraceabilityLink,
      applyScopeChange,
      acknowledgeDecisionReapprovalReview,
      recordDecisionClientReapproval,
      applyClientReviewResponseToDecision,
      selectedDecisionId,
      updateDecisionEntry,
      addDecisionEntry,
      projectIndex,
      switchPersistedProject,
      editedBriefFields,
      briefMergeConflicts,
      resolveBriefConflict,
      focusedRequirementId,
      focusRequirementInDashboard,
      createDecisionFromRisk,
      isCloudAuthEnabled,
      cloudProjects,
      cloudProjectsLoading,
      cloudProjectsError,
      activeCloudVersion,
      cloudSyncStatus,
      cloudSyncError,
      cloudConflictProject,
      localMigrationCandidates,
      migrationResult,
      isMigratingLocal,
      isCreatingExample,
      migrationDismissed,
      refreshCloudProjects,
      openCloudProject,
      saveCurrentProjectToCloud,
      reloadCloudConflictProject,
      deleteCloudProjectById,
      createExampleProjectInCloud,
      migrateSelectedLocalProjects,
      startNewProjectWorkspace,
      dismissMigrationPrompt,
      projectTitle,
      updateProjectTitle,
      projectArchived,
      projectLastOpenedAt,
      buildActiveProjectStateSnapshot,
      importBackupProject,
      toggleProjectArchiveById,
      deleteLocalProjectById,
      onboardingOpen,
      onboardingDismissed,
      dismissOnboarding,
    ]
  );

  return (
    <AnalysisContext.Provider value={value}>
      {children}
    </AnalysisContext.Provider>
  );
}

export function useOptionalAnalysis(): AnalysisContextValue | null {
  return useContext(AnalysisContext) ?? null;
}

export function useAnalysis(): AnalysisContextValue {
  const ctx = useContext(AnalysisContext);
  if (!ctx) {
    throw new Error("useAnalysis must be used inside an AnalysisProvider");
  }
  return ctx;
}
