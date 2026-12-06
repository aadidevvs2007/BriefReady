"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  analyzeProjectRequest,
  analyzeSampleDemo,
  ApiError,
  checkBackendHealth,
  fetchSamplePresets,
  rebuildBrief,
} from "@/lib/api";
import { ILLUSTRATIVE_SAMPLES } from "@/lib/samples";
import { MAX_REQUEST_CHARS } from "@/lib/utils";
import type {
  AnalysisCounts,
  AnalysisResponse,
  BackendHealth,
  ClarificationResponseState,
  ClassificationStatus,
  DeliverableChecklistItem,
  EvidenceMatch,
  GeneratedBrief,
  Requirement,
  SampleRequestPreset,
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
  analysis: AnalysisResponse
): AnalysisCounts {
  return {
    confirmed_requirements: requirements.filter((r) => r.status === "CONFIRMED")
      .length,
    unclear_requirements: requirements.filter((r) => r.status === "UNCLEAR")
      .length,
    missing_decisions: analysis.missing_decisions.length,
    potential_contradictions: analysis.contradictions.length,
  };
}

export function AnalysisProvider({ children }: { children: React.ReactNode }) {
  const [originalRequest, setOriginalRequest] = useState("");
  const [optionalProjectType, setOptionalProjectType] = useState("");
  const [samples, setSamples] =
    useState<SampleRequestPreset[]>(ILLUSTRATIVE_SAMPLES);
  const [backendHealth, setBackendHealth] = useState<BackendHealth | null>(
    null
  );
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

  const refreshHealth = useCallback(async () => {
    try {
      const health = await checkBackendHealth();
      setBackendHealth(health);
    } catch {
      setBackendHealth(null);
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    fetchSamplePresets()
      .then((presets) => {
        if (presets.length > 0) setSamples(presets);
      })
      .catch(() => {
        // Keep local illustrative fallback presets if backend is offline on initial render.
      });
  }, [refreshHealth]);

  const applyNewAnalysis = useCallback((result: AnalysisResponse) => {
    setAnalysis(result);
    setEditableBrief(result.generated_brief);
    setChecklist(result.deliverables_checklist);
    setClarificationResponses(buildInitialClarificationState(result));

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
    optionalProjectType,
    originalRequest,
    privacyAcknowledged,
    turnstileToken,
    validateBeforeSubmit,
  ]);

  const runSampleDemoAnalysis = useCallback(async (): Promise<boolean> => {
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
      responsesMap: Record<string, ClarificationResponseState>
    ) => {
      const confirmedAnswers: Record<string, string> = {};
      for (const [qid, st] of Object.entries(responsesMap)) {
        if (st.confirmedByClient && st.confirmedResponse.trim()) {
          confirmedAnswers[qid] = st.confirmedResponse.trim();
        }
      }

      try {
        const rebuilt = await rebuildBrief({
          original_request: updatedAnalysis.original_request,
          project_type: updatedAnalysis.project_type,
          project_summary: updatedAnalysis.project_summary,
          requirements: updatedAnalysis.requirements,
          missing_decisions: updatedAnalysis.missing_decisions,
          clarification_questions: updatedAnalysis.clarification_questions,
          confirmed_client_answers: confirmedAnswers,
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
                  potential_contradictions: prev.contradictions.length,
                },
                generated_brief: rebuilt.generated_brief,
                deliverables_checklist: rebuilt.deliverables_checklist,
              }
            : prev
        );
        setEditableBrief(rebuilt.generated_brief);
        setChecklist(rebuilt.deliverables_checklist);
      } catch {
        // Keep local updates intact even if brief rebuild endpoint is temporarily unreachable.
      }
    },
    []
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
        counts: localComputeCounts(updatedReqs, analysis),
      };
      setAnalysis(updatedAnalysis);
      await syncRebuiltBrief(updatedAnalysis, clarificationResponses);
    },
    [analysis, clarificationResponses, syncRebuiltBrief]
  );

  const updateDeveloperNote = useCallback((questionId: string, note: string) => {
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
  }, []);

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

      const nextResponses: Record<string, ClarificationResponseState> = {
        ...clarificationResponses,
        [questionId]: {
          ...existing,
          confirmedByClient: true,
          confirmedResponse: textToConfirm,
          confirmedAt: new Date().toISOString(),
        },
      };
      setClarificationResponses(nextResponses);
      await syncRebuiltBrief(analysis, nextResponses);
    },
    [analysis, clarificationResponses, syncRebuiltBrief]
  );

  const updateBriefField = useCallback(
    <K extends keyof GeneratedBrief>(field: K, value: GeneratedBrief[K]) => {
      setEditableBrief((prev) => (prev ? { ...prev, [field]: value } : prev));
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

  const removeChecklistItem = useCallback((itemId: string) => {
    setChecklist((prev) => prev.filter((item) => item.id !== itemId));
  }, []);

  const value = useMemo<AnalysisContextValue>(
    () => ({
      originalRequest,
      setOriginalRequest,
      optionalProjectType,
      setOptionalProjectType,
      samples,
      backendHealth,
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
    }),
    [
      originalRequest,
      optionalProjectType,
      samples,
      backendHealth,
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
    ]
  );

  return (
    <AnalysisContext.Provider value={value}>
      {children}
    </AnalysisContext.Provider>
  );
}

export function useAnalysis(): AnalysisContextValue {
  const ctx = useContext(AnalysisContext);
  if (!ctx) {
    throw new Error("useAnalysis must be used inside an AnalysisProvider");
  }
  return ctx;
}
