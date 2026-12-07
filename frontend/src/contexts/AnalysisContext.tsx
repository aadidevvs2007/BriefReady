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
  fetchSamplePresets,
  rebuildBrief,
} from "@/lib/api";
import { useBackendWakeup } from "@/hooks/useBackendWakeup";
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
  buildLocalFallbackRebuiltBrief,
  getChecklistDeletionKey,
  mergeBriefPreservingEdits,
  mergeChecklistPreservingState,
} from "@/lib/briefMerge";
import {
  getActiveProjectId,
  loadPersistedProject,
  loadProjectIndex,
  savePersistedProject,
  setActiveProjectId,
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
  DecisionLedgerEntry,
  DeliverableChecklistItem,
  EditableBriefFieldsMap,
  EvidenceMatch,
  GeneratedBrief,
  PersistedProjectSummary,
  ReadinessAssessment,
  Requirement,
  RiskSeverity,
  SampleRequestPreset,
  ScopeRiskItem,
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
  addChecklistItem: (title: string) => void;
  removeChecklistItem: (itemId: string) => void;
  decisionLedger: DecisionLedgerEntry[];
  readinessAssessment: ReadinessAssessment | null;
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
  const [focusedRequirementId, setFocusedRequirementId] = useState<
    string | null
  >(null);
  const [storageReady, setStorageReady] = useState(false);

  useEffect(() => {
    // Hydrate persisted active project state on client mount
    const activeId = getActiveProjectId();
    const index = loadProjectIndex();
    setProjectIndex(index);
    if (activeId) {
      const saved = loadPersistedProject(activeId);
      if (saved) {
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
        setEditedBriefFields(saved.editedBriefFields ?? {});
        setRemovedChecklistIds(saved.removedChecklistIds ?? []);
        setBriefMergeConflicts(saved.briefMergeConflicts ?? []);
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
      }
    }
    setStorageReady(true);
  }, []);

  useEffect(() => {
    if (!storageReady || !analysis) return;
    savePersistedProject({
      version: 1,
      analysis,
      clarificationResponses,
      decisionLedger,
      editableBrief,
      checklist,
      editedBriefFields,
      removedChecklistIds,
      briefMergeConflicts,
      updatedAt: new Date().toISOString(),
    });
    setProjectIndex(loadProjectIndex());
  }, [
    storageReady,
    analysis,
    clarificationResponses,
    decisionLedger,
    editableBrief,
    checklist,
    editedBriefFields,
    removedChecklistIds,
    briefMergeConflicts,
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

  const applyNewAnalysis = useCallback((result: AnalysisResponse) => {
    const initialClarifications = buildInitialClarificationState(result);
    const initialLedger = buildInitialDecisionLedger(
      result,
      initialClarifications
    );
    setAnalysis(result);
    setEditableBrief(result.generated_brief);
    setChecklist(result.deliverables_checklist);
    setClarificationResponses(initialClarifications);
    setDecisionLedger(initialLedger);
    setSelectedDecisionId(initialLedger[0]?.id ?? null);
    setEditedBriefFields({});
    setRemovedChecklistIds([]);
    setBriefMergeConflicts([]);
    setFocusedRequirementId(null);
    setActiveProjectId(result.analysis_id);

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
  }, []);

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

      if (connectionState !== "ready") {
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
      setEditableBrief(mergedBrief);
      setBriefMergeConflicts(conflicts);
      setChecklist((prevChecklist) =>
        mergeChecklistPreservingState({
          currentChecklist: prevChecklist,
          rebuiltChecklist: targetChecklist,
          removedChecklistIds,
        })
      );
    },
    [
      connectionState,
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
      setDecisionLedger((prev) => [created, ...prev]);
      setSelectedDecisionId(created.id);
      return created;
    },
    [analysis, decisionLedger]
  );

  const switchPersistedProject = useCallback((projectId: string): boolean => {
    const loaded = loadPersistedProject(projectId);
    if (!loaded) return false;
    setAnalysis(loaded.analysis);
    setEditableBrief(loaded.editableBrief ?? loaded.analysis.generated_brief);
    setChecklist(
      loaded.checklist.length > 0
        ? loaded.checklist
        : loaded.analysis.deliverables_checklist
    );
    setClarificationResponses(loaded.clarificationResponses);
    setDecisionLedger(loaded.decisionLedger);
    setSelectedDecisionId(loaded.decisionLedger[0]?.id ?? null);
    setEditedBriefFields(loaded.editedBriefFields ?? {});
    setRemovedChecklistIds(loaded.removedChecklistIds ?? []);
    setBriefMergeConflicts(loaded.briefMergeConflicts ?? []);
    setFocusedRequirementId(null);
    setActiveProjectId(loaded.analysis.analysis_id);
    return true;
  }, []);

  const updateBriefField = useCallback(
    <K extends keyof GeneratedBrief>(field: K, value: GeneratedBrief[K]) => {
      setEditableBrief((prev) => (prev ? { ...prev, [field]: value } : prev));
      setEditedBriefFields((prev) =>
        prev[field] ? prev : { ...prev, [field]: true }
      );
    },
    []
  );

  const toggleChecklistItem = useCallback((itemId: string) => {
    setChecklist((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, completed: !item.completed } : item
      )
    );
  }, []);

  const addChecklistItem = useCallback((title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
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
      setDecisionLedger((prev) => [created, ...prev]);
      setSelectedDecisionId(created.id);
      return created;
    },
    [analysis, decisionLedger]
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
      addChecklistItem,
      removeChecklistItem,
      decisionLedger,
      readinessAssessment,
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
    }),
    [
      originalRequest,
      optionalProjectType,
      samples,
      backendHealth,
      backendReadiness,
      connectionState,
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
      addChecklistItem,
      removeChecklistItem,
      decisionLedger,
      readinessAssessment,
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
