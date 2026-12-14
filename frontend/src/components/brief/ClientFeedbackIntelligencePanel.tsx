"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit3,
  History,
  Loader2,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  ApiError,
  analyzeProjectFeedback,
  compareProjectRevision,
  discardProjectRevision,
  generateFeedbackRevisionDraft,
  getProjectFeedbackBatch,
  listProjectFeedbackBatches,
  triageProjectFeedbackProposal,
} from "@/lib/api";
import { computeDiffFromComparePayload } from "@/lib/revisionDiff";
import { useOptionalAnalysis } from "@/contexts/AnalysisContext";
import { RevisionComparisonDialog } from "@/components/brief/RevisionComparisonDialog";
import { TurnstileWidget } from "@/components/intake/TurnstileWidget";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type {
  ClientReviewResponseItem,
  FeedbackBatchSummary,
  FeedbackDraftGenerateResponse,
  FeedbackProposalRecord,
  FeedbackProposalStatus,
  FeedbackProposalType,
  OwnerReviewLinkRecord,
  RevisionCompareResponse,
} from "@/types/analysis";

interface SelectableFeedbackItem {
  link: OwnerReviewLinkRecord;
  response: ClientReviewResponseItem;
}

const PROPOSAL_TYPE_LABELS: Record<FeedbackProposalType, string> = {
  add_requirement: "Add Requirement",
  modify_requirement: "Modify Requirement",
  remove_requirement: "Remove Requirement",
  clarify_decision: "Clarify Decision",
  add_deliverable: "Add Deliverable",
  modify_constraint: "Modify Constraint",
};

function proposalStatusBadge(status: FeedbackProposalStatus): {
  label: string;
  variant: "confirmed" | "unclear" | "missing" | "neutral" | "indigo";
} {
  switch (status) {
    case "accepted":
      return { label: "Accepted", variant: "confirmed" };
    case "edited":
      return { label: "Edited", variant: "indigo" };
    case "rejected":
      return { label: "Rejected", variant: "missing" };
    default:
      return { label: "Pending Review", variant: "unclear" };
  }
}

export function ClientFeedbackIntelligencePanel({
  projectId,
  accessToken,
  isBackendReady,
  turnstileEnabled,
  reviewLinks,
  loadingLinks,
  projectVersion,
}: {
  projectId: string;
  accessToken: string;
  isBackendReady: boolean;
  turnstileEnabled: boolean;
  reviewLinks: OwnerReviewLinkRecord[];
  loadingLinks: boolean;
  projectVersion?: number | null;
}) {
  const analysisCtx = useOptionalAnalysis();
  const [selectedResponseIds, setSelectedResponseIds] = useState<string[]>([]);
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);

  const [batches, setBatches] = useState<FeedbackBatchSummary[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [batchesError, setBatchesError] = useState<string | null>(null);

  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [loadingBatchDetail, setLoadingBatchDetail] = useState(false);
  const [activeProposals, setActiveProposals] = useState<
    FeedbackProposalRecord[]
  >([]);
  const [statusFilter, setStatusFilter] = useState<
    "all" | "pending" | "accepted_or_edited" | "rejected"
  >("all");

  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analysisNotice, setAnalysisNotice] = useState<string | null>(null);

  const [triagingProposalId, setTriagingProposalId] = useState<string | null>(
    null
  );
  const [triageError, setTriageError] = useState<string | null>(null);
  const [editingProposalId, setEditingProposalId] = useState<string | null>(
    null
  );
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editNote, setEditNote] = useState("");

  const [draftLabel, setDraftLabel] = useState("");
  const [generatingDraft, setGeneratingDraft] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftConflictState, setDraftConflictState] = useState<{
    code:
      | "OPEN_DRAFT_EXISTS"
      | "STALE_FEEDBACK_BATCH"
      | "REVISION_DRIFT_CONFLICT"
      | "TARGET_ENTITY_MODIFIED"
      | "VERSION_CONFLICT";
    message: string;
    serverVersion: number | null;
  } | null>(null);
  const [pendingRebaseConfirmed, setPendingRebaseConfirmed] = useState(false);
  const [generatedDraft, setGeneratedDraft] =
    useState<FeedbackDraftGenerateResponse | null>(null);
  const [persistedDraftCompare, setPersistedDraftCompare] =
    useState<RevisionCompareResponse | null>(null);
  const [loadingDraftCompare, setLoadingDraftCompare] = useState(false);
  const [compareDialogOpen, setCompareDialogOpen] = useState(false);
  const [draftUnsavedConflict, setDraftUnsavedConflict] = useState(false);
  const [confirmDiscardLocalDraft, setConfirmDiscardLocalDraft] = useState(false);
  const [draftLifecycleBusy, setDraftLifecycleBusy] = useState<
    "approve" | "discard" | "save_local" | "discard_local_approve" | null
  >(null);
  const [draftLifecycleNotice, setDraftLifecycleNotice] = useState<string | null>(
    null
  );

  const turnstileSiteKey =
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || "";
  const turnstileBlockedByMissingKey = turnstileEnabled && !turnstileSiteKey;

  const selectableResponses = useMemo<SelectableFeedbackItem[]>(() => {
    const items: SelectableFeedbackItem[] = [];
    for (const link of reviewLinks) {
      for (const response of link.responses) {
        items.push({ link, response });
      }
    }
    return items.sort((a, b) =>
      b.response.created_at.localeCompare(a.response.created_at)
    );
  }, [reviewLinks]);

  const commentedIds = useMemo(
    () =>
      selectableResponses
        .filter((item) => item.response.comment.trim().length > 0)
        .map((item) => item.response.id),
    [selectableResponses]
  );

  // Drop stale checked IDs cleanly if links list refreshes
  useEffect(() => {
    const valid = new Set(selectableResponses.map((i) => i.response.id));
    setSelectedResponseIds((prev) => prev.filter((id) => valid.has(id)));
  }, [selectableResponses]);

  const openBatch = useCallback(
    async (batchId: string) => {
      if (!accessToken || !projectId || !isBackendReady) return;
      setLoadingBatchDetail(true);
      setBatchesError(null);
      try {
        const detail = await getProjectFeedbackBatch(
          accessToken,
          projectId,
          batchId
        );
        setActiveBatchId(detail.batch.id);
        setActiveProposals(detail.proposals);
        setEditingProposalId(null);
        setBatches((prev) =>
          prev.some((b) => b.id === detail.batch.id)
            ? prev.map((b) => (b.id === detail.batch.id ? detail.batch : b))
            : [detail.batch, ...prev]
        );
      } catch (err) {
        setBatchesError(
          err instanceof ApiError
            ? err.message
            : "Unable to load selected feedback analysis batch."
        );
      } finally {
        setLoadingBatchDetail(false);
      }
    },
    [accessToken, isBackendReady, projectId]
  );

  const loadBatches = useCallback(async () => {
    if (!accessToken || !projectId || !isBackendReady) return;
    setLoadingBatches(true);
    setBatchesError(null);
    try {
      const res = await listProjectFeedbackBatches(accessToken, projectId);
      setBatches(res.batches);
      if (res.batches.length > 0) {
        const nextBatchId =
          activeBatchId && res.batches.some((b) => b.id === activeBatchId)
            ? activeBatchId
            : res.batches[0].id;
        const detail = await getProjectFeedbackBatch(
          accessToken,
          projectId,
          nextBatchId
        );
        setActiveBatchId(detail.batch.id);
        setActiveProposals(detail.proposals);
        setEditingProposalId(null);
      } else {
        setActiveBatchId(null);
        setActiveProposals([]);
      }
    } catch (err) {
      setBatchesError(
        err instanceof ApiError
          ? err.message
          : "Unable to load client feedback analysis history."
      );
    } finally {
      setLoadingBatches(false);
    }
  }, [accessToken, activeBatchId, isBackendReady, projectId]);

  useEffect(() => {
    void loadBatches();
    // Load persisted batches automatically once per project/readiness without triggering Gemini.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, accessToken, isBackendReady]);

  const prevProjectIdRef = useRef(projectId);
  const latestProjectIdRef = useRef(projectId);
  latestProjectIdRef.current = projectId;
  const compareRequestSeqRef = useRef(0);
  const trackedOpenDraftId =
    generatedDraft?.revision.id ?? analysisCtx?.openDraftRevision?.id ?? null;
  const latestTrackedDraftIdRef = useRef<string | null>(trackedOpenDraftId);
  latestTrackedDraftIdRef.current = trackedOpenDraftId;

  const clearMatchingLocalDraft = useCallback((revisionId: string) => {
    setGeneratedDraft((prev) =>
      prev && prev.revision.id === revisionId ? null : prev
    );
    setPersistedDraftCompare((prev) =>
      prev && prev.revision.id === revisionId ? null : prev
    );
    setDraftUnsavedConflict(false);
    setConfirmDiscardLocalDraft(false);
  }, []);

  useEffect(() => {
    if (prevProjectIdRef.current === projectId) return;
    prevProjectIdRef.current = projectId;
    compareRequestSeqRef.current += 1;
    latestTrackedDraftIdRef.current = null;
    setGeneratedDraft(null);
    setPersistedDraftCompare(null);
    setDraftConflictState(null);
    setPendingRebaseConfirmed(false);
    setDraftError(null);
    setDraftLifecycleNotice(null);
    setDraftUnsavedConflict(false);
    setConfirmDiscardLocalDraft(false);
    setCompareDialogOpen(false);
    setDraftLabel("");
    setActiveBatchId(null);
    setActiveProposals([]);
    setBatches([]);
    setAnalysisNotice(null);
    setAnalyzeError(null);
    setTriageError(null);
    setEditingProposalId(null);
    setEditTitle("");
    setEditDescription("");
    setEditNote("");
  }, [projectId]);

  useEffect(() => {
    if (!generatedDraft) return;
    const matchingServerRevision = analysisCtx?.projectRevisions.find(
      (r) => r.id === generatedDraft.revision.id
    );
    if (matchingServerRevision && matchingServerRevision.status !== "draft") {
      compareRequestSeqRef.current += 1;
      clearMatchingLocalDraft(generatedDraft.revision.id);
      setCompareDialogOpen(false);
      return;
    }
    if (
      analysisCtx?.openDraftRevision &&
      analysisCtx.openDraftRevision.id !== generatedDraft.revision.id &&
      analysisCtx.openDraftRevision.revision_number >
        generatedDraft.revision.revision_number
    ) {
      compareRequestSeqRef.current += 1;
      clearMatchingLocalDraft(generatedDraft.revision.id);
      setCompareDialogOpen(false);
    }
  }, [
    analysisCtx?.openDraftRevision,
    analysisCtx?.projectRevisions,
    clearMatchingLocalDraft,
    generatedDraft,
  ]);

  const hydrateOpenDraftComparison = useCallback(async () => {
    const targetProjectId = projectId;
    const targetDraftId = trackedOpenDraftId;
    if (!accessToken || !targetProjectId || !isBackendReady || !targetDraftId) {
      compareRequestSeqRef.current += 1;
      setPersistedDraftCompare(null);
      setLoadingDraftCompare(false);
      return;
    }
    const reqSeq = ++compareRequestSeqRef.current;
    setLoadingDraftCompare(true);
    try {
      const cmp = await compareProjectRevision(
        accessToken,
        targetProjectId,
        targetDraftId
      );
      if (
        reqSeq !== compareRequestSeqRef.current ||
        targetProjectId !== latestProjectIdRef.current ||
        latestTrackedDraftIdRef.current !== targetDraftId
      ) {
        return;
      }
      if (cmp.revision.status === "draft") {
        setPersistedDraftCompare(cmp);
      } else {
        clearMatchingLocalDraft(targetDraftId);
        if (cmp.revision.id !== targetDraftId) {
          clearMatchingLocalDraft(cmp.revision.id);
        }
        setCompareDialogOpen(false);
      }
    } catch (err) {
      if (
        reqSeq !== compareRequestSeqRef.current ||
        targetProjectId !== latestProjectIdRef.current ||
        latestTrackedDraftIdRef.current !== targetDraftId
      ) {
        return;
      }
      if (err instanceof ApiError && err.status === 404) {
        clearMatchingLocalDraft(targetDraftId);
        setCompareDialogOpen(false);
      }
      // Keep generatedDraft fallback preview if compare endpoint is temporarily unavailable
    } finally {
      if (reqSeq === compareRequestSeqRef.current) {
        setLoadingDraftCompare(false);
      }
    }
  }, [
    accessToken,
    clearMatchingLocalDraft,
    isBackendReady,
    projectId,
    trackedOpenDraftId,
  ]);

  useEffect(() => {
    void hydrateOpenDraftComparison();
  }, [
    hydrateOpenDraftComparison,
    analysisCtx?.activeCloudVersion,
    analysisCtx?.revisionSyncTick,
  ]);

  useEffect(() => {
    if (!analysisCtx?.revisionSyncTick) return;
    if (activeBatchId) {
      void openBatch(activeBatchId);
    }
    // Refresh batch incorporation status cleanly whenever revisions mutate elsewhere in workspace
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysisCtx?.revisionSyncTick]);

  const toggleResponseSelection = (responseId: string) => {
    setSelectedResponseIds((prev) =>
      prev.includes(responseId)
        ? prev.filter((id) => id !== responseId)
        : [...prev, responseId]
    );
  };

  const handleAnalyzeSelected = async () => {
    if (
      !accessToken ||
      !projectId ||
      !isBackendReady ||
      analyzing ||
      selectedResponseIds.length === 0 ||
      !privacyAcknowledged ||
      turnstileBlockedByMissingKey ||
      (turnstileEnabled && !turnstileToken)
    ) {
      return;
    }

    setAnalyzing(true);
    setAnalyzeError(null);
    setAnalysisNotice(null);
    setTriageError(null);

    let attemptedRequest = false;
    try {
      attemptedRequest = true;
      const res = await analyzeProjectFeedback(accessToken, projectId, {
        response_ids: selectedResponseIds,
        privacy_acknowledged: true,
        turnstile_token: turnstileToken,
      });

      setBatches((prev) => [
        res.batch,
        ...prev.filter((b) => b.id !== res.batch.id),
      ]);
      setActiveBatchId(res.batch.id);
      setActiveProposals(res.proposals);
      setSelectedResponseIds([]);
      setStatusFilter("all");
      if (res.proposals.length === 0) {
        setAnalysisNotice(
          "Analysis completed: selected comments did not contain actionable scope changes."
        );
      } else {
        const ungroundedNote =
          res.rejected_ungrounded_count > 0
            ? ` (${res.rejected_ungrounded_count} ungrounded candidate(s) rejected automatically).`
            : ".";
        setAnalysisNotice(
          `Extracted ${res.proposals.length} proposal(s) (${res.batch.verified_count} quote-verified)${ungroundedNote}`
        );
      }
    } catch (err) {
      setAnalyzeError(
        err instanceof ApiError
          ? err.message
          : "Unable to analyse selected feedback right now. Your selections remain intact."
      );
    } finally {
      setAnalyzing(false);
      if (turnstileEnabled && attemptedRequest) {
        setTurnstileToken(null);
        setTurnstileResetSignal((c) => c + 1);
      }
    }
  };

  const updateProposalInState = (updated: FeedbackProposalRecord) => {
    setActiveProposals((prev) => {
      const next = prev.map((p) => (p.id === updated.id ? updated : p));
      setBatches((prevBatches) =>
        prevBatches.map((b) =>
          b.id === updated.batch_id
            ? {
                ...b,
                pending_count: next.filter((p) => p.owner_status === "pending")
                  .length,
                accepted_count: next.filter(
                  (p) => p.owner_status === "accepted"
                ).length,
                edited_count: next.filter((p) => p.owner_status === "edited")
                  .length,
                rejected_count: next.filter(
                  (p) => p.owner_status === "rejected"
                ).length,
              }
            : b
        )
      );
      return next;
    });
  };

  const handleTriage = async (
    proposal: FeedbackProposalRecord,
    status: FeedbackProposalStatus,
    overrides?: {
      edited_title?: string;
      edited_description?: string;
      confirmation_note?: string;
    }
  ) => {
    if (!accessToken || !projectId || !isBackendReady || triagingProposalId) {
      return;
    }
    setTriagingProposalId(proposal.id);
    setTriageError(null);
    try {
      const payload: {
        status: FeedbackProposalStatus;
        edited_title?: string;
        edited_description?: string;
        confirmation_note?: string;
      } = { status };
      if (overrides) {
        if (overrides.edited_title !== undefined) {
          payload.edited_title = overrides.edited_title;
        }
        if (overrides.edited_description !== undefined) {
          payload.edited_description = overrides.edited_description;
        }
        if (overrides.confirmation_note !== undefined) {
          payload.confirmation_note = overrides.confirmation_note;
        }
      }
      const res = await triageProjectFeedbackProposal(
        accessToken,
        projectId,
        proposal.id,
        payload
      );
      updateProposalInState(res.proposal);
      if (status === "edited") {
        setEditingProposalId(null);
      }
    } catch (err) {
      setTriageError(
        err instanceof ApiError
          ? err.message
          : "Unable to update proposal triage status."
      );
    } finally {
      setTriagingProposalId(null);
    }
  };

  const beginEditProposal = (proposal: FeedbackProposalRecord) => {
    setTriageError(null);
    setEditingProposalId(proposal.id);
    setEditTitle(proposal.owner_edited_title || proposal.proposed_title);
    setEditDescription(
      proposal.owner_edited_description ?? proposal.proposed_description
    );
    setEditNote(proposal.owner_confirmation_note || "");
  };

  const activeBatch = useMemo(
    () => batches.find((b) => b.id === activeBatchId) ?? null,
    [activeBatchId, batches]
  );

  const filteredProposals = useMemo(() => {
    switch (statusFilter) {
      case "pending":
        return activeProposals.filter((p) => p.owner_status === "pending");
      case "accepted_or_edited":
        return activeProposals.filter(
          (p) => p.owner_status === "accepted" || p.owner_status === "edited"
        );
      case "rejected":
        return activeProposals.filter((p) => p.owner_status === "rejected");
      default:
        return activeProposals;
    }
  }, [activeProposals, statusFilter]);

  const eligibleAcceptedOrEditedProposals = useMemo(
    () =>
      activeProposals.filter(
        (p) =>
          (p.owner_status === "accepted" || p.owner_status === "edited") &&
          p.quote_verified &&
          !p.incorporated_revision_id
      ),
    [activeProposals]
  );

  const eligibleForDraftCount = eligibleAcceptedOrEditedProposals.length;

  const acceptedOrEditedCount = useMemo(
    () =>
      activeProposals.filter(
        (p) => p.owner_status === "accepted" || p.owner_status === "edited"
      ).length,
    [activeProposals]
  );

  const canAnalyze =
    isBackendReady &&
    selectedResponseIds.length > 0 &&
    privacyAcknowledged &&
    !analyzing &&
    !turnstileBlockedByMissingKey &&
    (!turnstileEnabled || Boolean(turnstileToken));

  const canGenerateDraft =
    Boolean(activeBatchId) &&
    eligibleForDraftCount > 0 &&
    isBackendReady &&
    privacyAcknowledged &&
    !generatingDraft &&
    !turnstileBlockedByMissingKey &&
    (!turnstileEnabled || Boolean(turnstileToken));

  const handleGenerateDraft = async (options?: {
    replaceExistingDraft?: boolean;
    allowStaleBatchRebase?: boolean;
  }) => {
    if (!activeBatchId || generatingDraft || !isBackendReady) return;
    if (!privacyAcknowledged) {
      setDraftError(
        "Please acknowledge the Google Gemini API disclosure before generating a draft revision."
      );
      return;
    }

    setGeneratingDraft(true);
    setDraftError(null);
    setDraftConflictState(null);
    setDraftLifecycleNotice(null);
    let attemptedRequest = false;

    try {
      let expectedVersion = projectVersion ?? analysisCtx?.activeCloudVersion ?? 1;
      if (analysisCtx?.flushCloudSaveForRevisionAction) {
        const flushed = await analysisCtx.flushCloudSaveForRevisionAction();
        if (!flushed.ok || flushed.version === null) {
          setDraftError(
            flushed.error ||
              "Save your latest edits to cloud storage before generating a new revision draft."
          );
          return;
        }
        expectedVersion = flushed.version;
      }

      attemptedRequest = true;
      const allowRebase =
        options?.allowStaleBatchRebase ?? pendingRebaseConfirmed;
      const res = await generateFeedbackRevisionDraft(
        accessToken,
        projectId,
        activeBatchId,
        {
          expected_project_version: expectedVersion,
          replace_existing_draft: options?.replaceExistingDraft ?? false,
          allow_stale_batch_rebase: allowRebase,
          privacy_acknowledged: true,
          turnstile_token: turnstileToken,
          label: draftLabel.trim(),
        }
      );
      compareRequestSeqRef.current += 1;
      latestTrackedDraftIdRef.current = res.revision.id;
      setPersistedDraftCompare((prev) =>
        prev && prev.revision.id === res.revision.id ? prev : null
      );
      setGeneratedDraft(res);
      setPendingRebaseConfirmed(false);
      setDraftLabel("");
      if (analysisCtx?.refreshProjectRevisions) {
        await analysisCtx.refreshProjectRevisions();
      }
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        (err.code === "OPEN_DRAFT_EXISTS" ||
          err.code === "STALE_FEEDBACK_BATCH" ||
          err.code === "REVISION_DRIFT_CONFLICT" ||
          err.code === "TARGET_ENTITY_MODIFIED" ||
          err.code === "VERSION_CONFLICT")
      ) {
        setDraftConflictState({
          code: err.code,
          message: err.message,
          serverVersion: err.serverProject?.version ?? null,
        });
      } else {
        setDraftError(
          err instanceof ApiError
            ? err.message
            : "Unable to generate updated brief draft right now."
        );
      }
    } finally {
      setGeneratingDraft(false);
      if (turnstileEnabled && attemptedRequest) {
        setTurnstileToken(null);
        setTurnstileResetSignal((c) => c + 1);
      }
    }
  };

  const handleApproveGeneratedDraft = async (
    discardUnsavedLocalChanges = false
  ) => {
    const draftRev = persistedDraftCompare?.revision ?? generatedDraft?.revision;
    if (!draftRev || draftLifecycleBusy) return;
    if (!analysisCtx?.approveDraftRevision) {
      setDraftError(
        "Workspace synchronization context is unavailable. Open the project workspace to approve drafts safely."
      );
      return;
    }
    setDraftLifecycleBusy(
      discardUnsavedLocalChanges ? "discard_local_approve" : "approve"
    );
    setDraftError(null);
    setDraftLifecycleNotice(null);
    try {
      const draftId = draftRev.id;
      const res = await analysisCtx.approveDraftRevision(draftId, {
        discardUnsavedLocalChanges,
      });
      if (!res.ok) {
        if (res.code === "UNSAVED_LOCAL_CHANGES") {
          setDraftUnsavedConflict(true);
        } else if (res.code === "STALE_DRAFT" || res.code === "VERSION_CONFLICT") {
          await hydrateOpenDraftComparison();
        }
        setDraftError(res.error || "Unable to approve draft revision.");
        return;
      }
      setDraftUnsavedConflict(false);
      setConfirmDiscardLocalDraft(false);
      setDraftLifecycleNotice(
        `Approved Revision #${draftRev.revision_number}. Your brief, readiness score, and decision ledger now reflect the updated scope.`
      );
      setGeneratedDraft(null);
      setPersistedDraftCompare(null);
      if (activeBatchId) {
        await openBatch(activeBatchId);
      }
    } catch (err) {
      setDraftError(
        err instanceof ApiError
          ? err.message
          : "Unable to approve draft revision."
      );
    } finally {
      setDraftLifecycleBusy(null);
    }
  };

  const handleSaveLocalAndRecheckDraft = async () => {
    if (!analysisCtx?.flushCloudSaveForRevisionAction || draftLifecycleBusy) return;
    setDraftLifecycleBusy("save_local");
    setDraftError(null);
    const flushed = await analysisCtx.flushCloudSaveForRevisionAction();
    setDraftLifecycleBusy(null);
    if (!flushed.ok) {
      setDraftError(
        flushed.error || "Unable to save local edits to cloud storage."
      );
      return;
    }
    setDraftUnsavedConflict(false);
    setConfirmDiscardLocalDraft(false);
    await analysisCtx.refreshProjectRevisions();
    await hydrateOpenDraftComparison();
  };

  const handleDiscardGeneratedDraft = async () => {
    const draftRev = persistedDraftCompare?.revision ?? generatedDraft?.revision;
    if (!draftRev || draftLifecycleBusy) return;
    setDraftLifecycleBusy("discard");
    setDraftError(null);
    setDraftLifecycleNotice(null);
    try {
      const draftId = draftRev.id;
      if (analysisCtx?.discardDraftRevision) {
        const res = await analysisCtx.discardDraftRevision(draftId);
        if (!res.ok) {
          setDraftError(res.error || "Unable to discard draft revision.");
          return;
        }
      } else {
        await discardProjectRevision(accessToken, projectId, draftId);
      }
      setDraftUnsavedConflict(false);
      setConfirmDiscardLocalDraft(false);
      setDraftLifecycleNotice(
        `Discarded draft Revision #${draftRev.revision_number}. Current working brief remains untouched and your accepted proposals can be regenerated anytime.`
      );
      setGeneratedDraft(null);
      setPersistedDraftCompare(null);
    } catch (err) {
      setDraftError(
        err instanceof ApiError
          ? err.message
          : "Unable to discard draft revision."
      );
    } finally {
      setDraftLifecycleBusy(null);
    }
  };

  const persistedDiff = useMemo(
    () =>
      persistedDraftCompare
        ? computeDiffFromComparePayload(persistedDraftCompare)
        : null,
    [persistedDraftCompare]
  );

  const activeDraftRevision = useMemo(() => {
    const candidate =
      persistedDraftCompare?.revision ?? generatedDraft?.revision ?? null;
    if (!candidate || candidate.status !== "draft") return null;
    const serverMatch = analysisCtx?.projectRevisions.find(
      (r) => r.id === candidate.id
    );
    if (serverMatch && serverMatch.status !== "draft") {
      return null;
    }
    return candidate;
  }, [
    analysisCtx?.projectRevisions,
    generatedDraft?.revision,
    persistedDraftCompare?.revision,
  ]);
  const hasActiveDraftPreview = Boolean(
    activeDraftRevision && activeDraftRevision.status === "draft"
  );
  const previewReadinessBefore =
    persistedDiff?.readiness?.before ??
    persistedDraftCompare?.review_metadata.readiness_before ??
    generatedDraft?.readiness_before ??
    null;
  const previewReadinessAfter =
    persistedDiff?.readiness?.after ??
    persistedDraftCompare?.review_metadata.readiness_after ??
    generatedDraft?.readiness_after ??
    null;
  const previewSummary =
    persistedDraftCompare?.review_metadata.revision_summary ||
    generatedDraft?.revision_summary ||
    activeDraftRevision?.label ||
    "";
  const previewAddedReqIds = persistedDiff?.baselineAvailable
    ? persistedDiff.requirements.added.map((r) => r.id)
    : generatedDraft?.added_requirement_ids ?? [];
  const previewModifiedReqIds = persistedDiff?.baselineAvailable
    ? persistedDiff.requirements.modified.map((r) => r.id)
    : generatedDraft?.modified_requirement_ids ?? [];
  const previewRemovedReqIds = persistedDiff?.baselineAvailable
    ? persistedDiff.requirements.removed.map((r) => r.id)
    : generatedDraft?.removed_requirement_ids ?? [];
  const previewAppliedIds =
    persistedDraftCompare?.applied_lineage_proposal_ids ??
    generatedDraft?.applied_proposal_ids ??
    [];
  const previewSkippedProposals =
    persistedDraftCompare?.review_metadata.skipped_proposals ??
    generatedDraft?.skipped_proposals ??
    [];
  const previewReapprovalIds =
    persistedDraftCompare?.review_metadata.reapproval_decision_ids ??
    generatedDraft?.reapproval_decision_ids ??
    [];
  const previewMergeConflictsCount = persistedDiff?.baselineAvailable
    ? persistedDiff.manualEdits.newlyIntroducedConflicts.length
    : generatedDraft?.brief_merge_conflicts.length ?? 0;
  const previewWarnings =
    persistedDraftCompare?.review_metadata.warnings ??
    generatedDraft?.warnings ??
    [];
  const isOpenDraftStale = Boolean(persistedDraftCompare?.is_stale_draft);
  const canApproveInContext = Boolean(analysisCtx?.approveDraftRevision);

  return (
    <section
      className="space-y-4 rounded-lg border border-indigo-200 bg-slate-50/60 p-4 text-xs"
      data-testid="client-feedback-intelligence-panel"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
        <div className="space-y-1">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Sparkles className="h-4 w-4 text-indigo-600" />
            <span>Client Feedback Intelligence &amp; Proposal Triage</span>
          </h4>
          <p className="text-xs text-slate-600">
            Select client comments to decompose into evidence-verified proposals
            using Gemini. Accepted proposals are stored safely without altering
            your current brief or approved revisions yet.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void loadBatches()}
          disabled={loadingBatches || !isBackendReady}
          data-testid="refresh-feedback-batches-btn"
          className="gap-1 text-slate-600"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loadingBatches ? "animate-spin" : ""}`}
          />
          <span>Refresh Analyses</span>
        </Button>
      </div>

      {/* Step 1: Select Client Feedback Comments */}
      <div className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquareText className="h-4 w-4 text-slate-600" />
            <span className="font-semibold text-slate-900">
              1. Select Client Feedback Submissions (
              {selectedResponseIds.length} selected)
            </span>
          </div>
          {commentedIds.length > 0 && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setSelectedResponseIds(commentedIds)}
                className="h-7 px-2 text-xs"
              >
                Select All Commented ({commentedIds.length})
              </Button>
              {selectedResponseIds.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedResponseIds([])}
                  className="h-7 px-2 text-xs text-slate-600"
                >
                  Clear
                </Button>
              )}
            </div>
          )}
        </div>

        {loadingLinks && selectableResponses.length === 0 ? (
          <p className="text-slate-500">Loading client feedback...</p>
        ) : selectableResponses.length === 0 ? (
          <p
            className="rounded border border-dashed border-slate-200 p-3 text-center text-slate-500"
            data-testid="no-feedback-submissions-state"
          >
            No client feedback submissions yet. Share a review link above and
            refresh once your client responds.
          </p>
        ) : (
          <ul
            className="max-h-60 space-y-2 overflow-y-auto pr-1"
            data-testid="selectable-feedback-list"
          >
            {selectableResponses.map(({ link, response }) => {
              const checked = selectedResponseIds.includes(response.id);
              const hasComment = response.comment.trim().length > 0;
              return (
                <li key={response.id}>
                  <label
                    className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 transition-colors ${
                      checked
                        ? "border-indigo-400 bg-indigo-50/40"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleResponseSelection(response.id)}
                      data-testid={`select-feedback-response-${response.id}`}
                      aria-label={`Select feedback from ${
                        response.client_display_name || "Client reviewer"
                      }`}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">
                            {response.client_display_name || "Client reviewer"}
                          </span>
                          <Badge variant="neutral">
                            {response.response_type === "approve_scope"
                              ? "Approved Scope"
                              : response.response_type === "request_changes"
                              ? "Requested Changes"
                              : "Comment"}
                          </Badge>
                          <span className="font-mono text-[11px] text-slate-500">
                            v{link.snapshot_version} · #
                            {link.snapshot_hash.slice(0, 8)}
                          </span>
                          {response.target_item_id && (
                            <Badge variant="neutral">
                              {response.target_item_type}:{" "}
                              {response.target_item_id}
                            </Badge>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {new Date(response.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-slate-700">
                        {hasComment ? (
                          response.comment
                        ) : (
                          <span className="italic text-slate-400">
                            (No written comment provided)
                          </span>
                        )}
                      </p>
                    </div>
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        {/* Privacy Disclosure, Turnstile & Explicit Trigger */}
        <div className="space-y-3 border-t border-slate-100 pt-3">
          <label className="flex cursor-pointer items-start gap-2 rounded-md border border-amber-200 bg-amber-50/60 p-2.5 text-xs text-amber-950">
            <input
              type="checkbox"
              checked={privacyAcknowledged}
              onChange={(e) => setPrivacyAcknowledged(e.target.checked)}
              data-testid="feedback-privacy-checkbox"
              className="mt-0.5 h-4 w-4 rounded border-amber-400 text-indigo-600 focus:ring-indigo-600"
            />
            <span>
              <strong>Gemini AI Disclosure:</strong> Selected client comments
              and allowlisted scope context will be processed via Google Gemini
              API only when you click <strong>Analyse Feedback</strong>. Do not
              submit confidential data without permission.
            </span>
          </label>

          {turnstileEnabled && turnstileSiteKey && (
            <TurnstileWidget
              siteKey={turnstileSiteKey}
              resetSignal={turnstileResetSignal}
              onTokenChange={setTurnstileToken}
            />
          )}

          {turnstileBlockedByMissingKey && (
            <Alert variant="warning">
              Turnstile verification is required on the backend, but{" "}
              <code>NEXT_PUBLIC_TURNSTILE_SITE_KEY</code> is missing in this
              environment.
            </Alert>
          )}

          {analyzeError && (
            <Alert variant="error" data-testid="feedback-analyze-error">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{analyzeError}</span>
                {canAnalyze && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleAnalyzeSelected()}
                  >
                    Retry Analysis
                  </Button>
                )}
              </div>
            </Alert>
          )}

          {analysisNotice && (
            <Alert variant="success" data-testid="feedback-analyze-notice">
              {analysisNotice}
            </Alert>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              {selectedResponseIds.length === 0
                ? "Select at least one client response above."
                : !privacyAcknowledged
                ? "Acknowledge the Gemini API disclosure to enable analysis."
                : "One click triggers one bounded Gemini decomposition call."}
            </span>
            <Button
              type="button"
              size="sm"
              disabled={!canAnalyze}
              onClick={() => void handleAnalyzeSelected()}
              data-testid="analyse-feedback-btn"
              className="gap-1.5"
            >
              {analyzing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Analysing Feedback...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Analyse Feedback</span>
                </>
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* Step 2: Analysis Batches & Proposal Triage */}
      <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-slate-600" />
            <span className="font-semibold text-slate-900">
              2. Proposal Triage &amp; Analysis Batches ({batches.length})
            </span>
          </div>
          {activeBatch && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <Badge variant="confirmed">
                {acceptedOrEditedCount} Accepted / Edited
              </Badge>
              <Badge variant="unclear">
                {activeBatch.pending_count} Pending
              </Badge>
              <Badge variant="neutral">
                {activeBatch.rejected_count} Rejected
              </Badge>
            </div>
          )}
        </div>

        {batchesError && (
          <Alert variant="error" data-testid="feedback-batches-error">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{batchesError}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void loadBatches()}
              >
                Retry
              </Button>
            </div>
          </Alert>
        )}

        {loadingBatches && batches.length === 0 ? (
          <p className="text-slate-500">Loading feedback analysis batches...</p>
        ) : batches.length === 0 ? (
          <p
            className="rounded border border-dashed border-slate-200 p-3 text-center text-slate-500"
            data-testid="feedback-batches-empty"
          >
            No feedback analysis batches yet. Select client feedback comments
            above and click <strong>Analyse Feedback</strong> to generate atomic
            proposals.
          </p>
        ) : (
          <>
            {/* Batch History Selector (reopen any completed batch) */}
            <div
              className="flex flex-wrap gap-2"
              data-testid="feedback-batches-list"
            >
              {batches.map((batch, idx) => {
                const isSelected = batch.id === activeBatchId;
                return (
                  <button
                    key={batch.id}
                    type="button"
                    onClick={() => void openBatch(batch.id)}
                    data-testid={`feedback-batch-${batch.id}`}
                    className={`rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${
                      isSelected
                        ? "border-indigo-500 bg-indigo-50 text-indigo-950"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <div className="font-semibold">
                      Batch #{batches.length - idx} · v
                      {batch.base_project_version}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {batch.proposal_count} proposal(s) ·{" "}
                      {batch.accepted_count + batch.edited_count} accepted ·{" "}
                      {new Date(batch.created_at).toLocaleDateString()}
                    </div>
                  </button>
                );
              })}
            </div>

            {triageError && (
              <Alert variant="error" data-testid="feedback-triage-error">
                {triageError}
              </Alert>
            )}

            {loadingBatchDetail ? (
              <p className="text-slate-500">Loading batch proposals...</p>
            ) : activeProposals.length === 0 ? (
              <p className="rounded border border-dashed border-slate-200 p-3 text-center text-slate-500">
                This analysis batch found no actionable scope change proposals
                in the selected feedback.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: "all", label: `All (${activeProposals.length})` },
                        {
                          id: "pending",
                          label: `Pending (${
                            activeProposals.filter(
                              (p) => p.owner_status === "pending"
                            ).length
                          })`,
                        },
                        {
                          id: "accepted_or_edited",
                          label: `Accepted / Edited (${acceptedOrEditedCount})`,
                        },
                        {
                          id: "rejected",
                          label: `Rejected (${
                            activeProposals.filter(
                              (p) => p.owner_status === "rejected"
                            ).length
                          })`,
                        },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setStatusFilter(tab.id)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          statusFilter === tab.id
                            ? "bg-indigo-600 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Current brief stays unchanged until you approve a generated draft revision below.
                  </span>
                </div>

                <ul className="space-y-3" data-testid="feedback-proposals-list">
                  {filteredProposals.map((proposal) => {
                    const statusBadge = proposalStatusBadge(
                      proposal.owner_status
                    );
                    const isEditing = editingProposalId === proposal.id;
                    const isSaving = triagingProposalId === proposal.id;
                    const effectiveTitle =
                      proposal.owner_edited_title || proposal.proposed_title;
                    const effectiveDescription =
                      proposal.owner_edited_description !== null
                        ? proposal.owner_edited_description
                        : proposal.proposed_description;

                    return (
                      <li
                        key={proposal.id}
                        data-testid={`feedback-proposal-${proposal.id}`}
                        className="rounded-lg border border-slate-200 bg-slate-50/40 p-3.5"
                      >
                        <div className="grid gap-3 md:grid-cols-12">
                          {/* Proposal Content & Triage Controls */}
                          <div className="space-y-2 md:col-span-7">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={statusBadge.variant}>
                                {statusBadge.label}
                              </Badge>
                              <Badge variant="neutral">
                                {PROPOSAL_TYPE_LABELS[proposal.proposal_type]}
                              </Badge>
                              {proposal.target_entity_id && (
                                <Badge variant="neutral">
                                  Target: {proposal.target_entity_id}
                                </Badge>
                              )}
                              {proposal.incorporated_revision_id && (
                                <Badge
                                  variant="confirmed"
                                  data-testid={`proposal-incorporated-badge-${proposal.id}`}
                                >
                                  Incorporated in Rev
                                </Badge>
                              )}
                              {proposal.quote_verified ? (
                                <Badge
                                  variant="confirmed"
                                  className="gap-1"
                                  data-testid={`proposal-verified-badge-${proposal.id}`}
                                >
                                  <ShieldCheck className="h-3 w-3" />
                                  <span>Verified Quote</span>
                                </Badge>
                              ) : (
                                <Badge
                                  variant="missing"
                                  className="gap-1"
                                  data-testid={`proposal-unverified-badge-${proposal.id}`}
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  <span>Unverified Quote</span>
                                </Badge>
                              )}
                            </div>

                            {isEditing ? (
                              <div
                                className="space-y-2 rounded-md border border-indigo-200 bg-white p-3"
                                data-testid={`edit-proposal-form-${proposal.id}`}
                              >
                                <label className="block space-y-1">
                                  <span className="text-[11px] font-semibold text-slate-700">
                                    Edited Proposal Title
                                  </span>
                                  <input
                                    type="text"
                                    value={editTitle}
                                    maxLength={300}
                                    onChange={(e) =>
                                      setEditTitle(e.target.value)
                                    }
                                    data-testid={`edit-proposal-title-${proposal.id}`}
                                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-600 focus:outline-none"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-[11px] font-semibold text-slate-700">
                                    Edited Proposal Description
                                  </span>
                                  <Textarea
                                    rows={3}
                                    value={editDescription}
                                    maxLength={4000}
                                    onChange={(e) =>
                                      setEditDescription(e.target.value)
                                    }
                                    data-testid={`edit-proposal-desc-${proposal.id}`}
                                    className="text-xs"
                                  />
                                </label>
                                <label className="block space-y-1">
                                  <span className="text-[11px] font-semibold text-slate-700">
                                    Owner Note (optional)
                                  </span>
                                  <input
                                    type="text"
                                    value={editNote}
                                    maxLength={2000}
                                    onChange={(e) =>
                                      setEditNote(e.target.value)
                                    }
                                    placeholder="Context or confirmation note..."
                                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-indigo-600 focus:outline-none"
                                  />
                                </label>
                                <div className="flex flex-wrap gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={isSaving || !editTitle.trim()}
                                    data-testid={`save-edit-proposal-${proposal.id}`}
                                    onClick={() =>
                                      void handleTriage(proposal, "edited", {
                                        edited_title: editTitle.trim(),
                                        edited_description: editDescription,
                                        confirmation_note: editNote,
                                      })
                                    }
                                  >
                                    {isSaving ? "Saving..." : "Save Edit"}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={isSaving}
                                    onClick={() => setEditingProposalId(null)}
                                  >
                                    Cancel
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <h5 className="text-sm font-semibold text-slate-900">
                                  {effectiveTitle}
                                </h5>
                                {proposal.owner_edited_title &&
                                  proposal.owner_edited_title !==
                                    proposal.proposed_title && (
                                    <p className="text-[11px] text-slate-500">
                                      Original AI proposal:{" "}
                                      {proposal.proposed_title}
                                    </p>
                                  )}
                                {effectiveDescription && (
                                  <p className="text-xs leading-relaxed text-slate-700">
                                    {effectiveDescription}
                                  </p>
                                )}
                                {proposal.rationale && (
                                  <p className="text-[11px] text-slate-600">
                                    <strong>Rationale:</strong>{" "}
                                    {proposal.rationale}
                                  </p>
                                )}
                                {proposal.impact_summary && (
                                  <p className="text-[11px] text-slate-600">
                                    <strong>Impact:</strong>{" "}
                                    {proposal.impact_summary}
                                  </p>
                                )}
                                {proposal.owner_confirmation_note && (
                                  <p className="text-[11px] text-indigo-800">
                                    <strong>Owner note:</strong>{" "}
                                    {proposal.owner_confirmation_note}
                                  </p>
                                )}
                              </>
                            )}

                            {/* Verbatim Quote Box */}
                            <div
                              className={`rounded-md border px-2.5 py-2 text-xs ${
                                proposal.quote_verified
                                  ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
                                  : "border-red-200 bg-red-50/70 text-red-900"
                              }`}
                            >
                              <span className="font-semibold">
                                Verbatim quote:
                              </span>{" "}
                              {proposal.verbatim_quote ? (
                                <q>{proposal.verbatim_quote}</q>
                              ) : (
                                <span className="italic">
                                  (No quote supplied)
                                </span>
                              )}
                              {!proposal.quote_verified &&
                                proposal.verification_failure_reason && (
                                  <p className="mt-1 text-[11px] font-medium text-red-800">
                                    {proposal.verification_failure_reason}
                                  </p>
                                )}
                            </div>

                            {/* Accept / Edit / Reject Actions */}
                            {!isEditing && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    proposal.owner_status === "accepted"
                                      ? "default"
                                      : "outline"
                                  }
                                  disabled={
                                    !proposal.quote_verified ||
                                    isSaving ||
                                    !isBackendReady
                                  }
                                  data-testid={`accept-proposal-${proposal.id}`}
                                  onClick={() =>
                                    void handleTriage(proposal, "accepted")
                                  }
                                  className="h-7 gap-1 px-2.5 text-xs"
                                >
                                  <Check className="h-3 w-3" />
                                  <span>
                                    {proposal.owner_status === "accepted"
                                      ? "Accepted"
                                      : "Accept"}
                                  </span>
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    proposal.owner_status === "edited"
                                      ? "default"
                                      : "outline"
                                  }
                                  disabled={
                                    !proposal.quote_verified ||
                                    isSaving ||
                                    !isBackendReady
                                  }
                                  data-testid={`edit-proposal-${proposal.id}`}
                                  onClick={() => beginEditProposal(proposal)}
                                  className="h-7 gap-1 px-2.5 text-xs"
                                >
                                  <Edit3 className="h-3 w-3" />
                                  <span>Edit</span>
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    proposal.owner_status === "rejected"
                                      ? "default"
                                      : "outline"
                                  }
                                  disabled={isSaving || !isBackendReady}
                                  data-testid={`reject-proposal-${proposal.id}`}
                                  onClick={() =>
                                    void handleTriage(proposal, "rejected")
                                  }
                                  className="h-7 gap-1 px-2.5 text-xs text-red-700 hover:text-red-800"
                                >
                                  <XCircle className="h-3 w-3" />
                                  <span>
                                    {proposal.owner_status === "rejected"
                                      ? "Rejected"
                                      : "Reject"}
                                  </span>
                                </Button>
                              </div>
                            )}
                          </div>

                          {/* Original Client Comment Side-by-Side Provenance */}
                          <div
                            className="space-y-1.5 rounded-md border border-slate-200 bg-white p-3 md:col-span-5"
                            data-testid={`proposal-source-comment-${proposal.id}`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                              <span className="font-semibold uppercase tracking-wide text-slate-600">
                                Original Client Comment
                              </span>
                              <span className="font-mono">
                                #{proposal.source_snapshot_hash.slice(0, 8)}
                              </span>
                            </div>
                            <p className="text-[11px] font-medium text-slate-700">
                              {proposal.source_client_display_name ||
                                "Client reviewer"}
                              {proposal.source_target_item_id
                                ? ` · ${proposal.source_target_item_type}: ${proposal.source_target_item_id}`
                                : ""}
                            </p>
                            <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                              {proposal.source_comment ||
                                "(Source comment unavailable)"}
                            </p>
                            {(proposal.owner_status === "accepted" ||
                              proposal.owner_status === "edited") && (
                              <p className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                <span>
                                  Staged cleanly for Phase 3 brief regeneration
                                </span>
                              </p>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </>
        )}
      </div>

      {/* Step 3: Phase 3 Intelligent Existing-Brief Update & Draft Lifecycle */}
      <div
        className="space-y-3 rounded-lg border border-indigo-200 bg-white p-3.5"
        data-testid="feedback-draft-generation-section"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <span className="font-semibold text-slate-900">
              3. Generate Updated Brief Draft ({eligibleForDraftCount} eligible proposal
              {eligibleForDraftCount === 1 ? "" : "s"})
            </span>
            <p className="text-[11px] text-slate-600">
              Applies only verified accepted/edited proposals onto a copy of your saved brief,
              preserving manual edits, custom deliverables, and confirmed decision history inside an
              unapproved draft revision.
            </p>
          </div>
        </div>

        {activeProposals.length > 0 && (
          <label className="flex cursor-pointer items-start gap-2 rounded-md border border-amber-200 bg-amber-50/60 p-2 text-xs text-amber-950">
            <input
              type="checkbox"
              checked={privacyAcknowledged}
              onChange={(e) => setPrivacyAcknowledged(e.target.checked)}
              data-testid="feedback-draft-privacy-checkbox"
              className="mt-0.5 h-4 w-4 rounded border-amber-400 text-indigo-600 focus:ring-indigo-600"
            />
            <span>
              <strong>Confirm Gemini API Processing:</strong> Send only eligible accepted/edited
              proposals and current project context to Gemini to draft scoped updates.
            </span>
          </label>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={draftLabel}
            maxLength={200}
            onChange={(e) => setDraftLabel(e.target.value)}
            placeholder="Optional draft revision label (e.g., After Client Kickoff Feedback)"
            aria-label="Draft revision label"
            data-testid="feedback-draft-label-input"
            className="min-w-[220px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-indigo-600 focus:outline-none"
          />
          <Button
            type="button"
            size="sm"
            disabled={!canGenerateDraft}
            onClick={() => void handleGenerateDraft()}
            data-testid="generate-feedback-draft-btn"
            className="gap-1.5"
          >
            {generatingDraft ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Generating Draft Revision...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>Generate Updated Brief Draft</span>
              </>
            )}
          </Button>
        </div>

        {draftConflictState && (
          <Alert
            variant="warning"
            data-testid="feedback-draft-conflict-banner"
          >
            <div className="space-y-2 text-xs">
              <p className="font-semibold text-amber-950">
                {draftConflictState.code === "OPEN_DRAFT_EXISTS"
                  ? "An open draft revision already exists."
                  : draftConflictState.code === "REVISION_DRIFT_CONFLICT"
                  ? "Approved revision changed since feedback analysis."
                  : draftConflictState.code === "TARGET_ENTITY_MODIFIED"
                  ? "Targeted scope entity was modified after analysis."
                  : "Project working state changed since feedback analysis."}
              </p>
              <p>{draftConflictState.message}</p>
              <div className="flex flex-wrap gap-2">
                {draftConflictState.code === "OPEN_DRAFT_EXISTS" ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={generatingDraft || !canGenerateDraft}
                    onClick={() =>
                      void handleGenerateDraft({ replaceExistingDraft: true })
                    }
                    data-testid="replace-open-draft-generate-btn"
                  >
                    Discard Existing Draft &amp; Regenerate
                  </Button>
                ) : draftConflictState.code === "VERSION_CONFLICT" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={generatingDraft}
                    onClick={() => {
                      setDraftConflictState(null);
                      void handleGenerateDraft();
                    }}
                  >
                    Retry with Latest Version
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={generatingDraft || !privacyAcknowledged}
                    onClick={() => {
                      setPendingRebaseConfirmed(true);
                      void handleGenerateDraft({ allowStaleBatchRebase: true });
                    }}
                    data-testid="confirm-rebase-generate-btn"
                  >
                    Confirm Rebase onto Current Project &amp; Generate
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setDraftConflictState(null)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          </Alert>
        )}

        {draftError && (
          <Alert variant="error" data-testid="feedback-draft-error">
            {draftError}
          </Alert>
        )}

        {draftLifecycleNotice && (
          <Alert variant="success" data-testid="feedback-draft-lifecycle-notice">
            {draftLifecycleNotice}
          </Alert>
        )}

        {hasActiveDraftPreview && activeDraftRevision && (
          <div
            className="space-y-3 rounded-lg border border-indigo-300 bg-indigo-50/40 p-3.5 text-xs"
            data-testid="feedback-generated-draft-preview"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200/70 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="unclear">
                  Draft Rev #{activeDraftRevision.revision_number}
                </Badge>
                <Badge variant="indigo">Pending Owner Approval</Badge>
                <span className="font-semibold text-slate-900">
                  {activeDraftRevision.label}
                </span>
              </div>
              {previewReadinessBefore && previewReadinessAfter && (
                <span className="text-[11px] font-medium text-slate-700">
                  Readiness: {previewReadinessBefore.overall_score}/100 →{" "}
                  {previewReadinessAfter.overall_score}/100 (
                  {previewReadinessAfter.classification})
                </span>
              )}
            </div>

            {isOpenDraftStale && persistedDraftCompare && (
              <Alert variant="warning" data-testid="draft-stale-inline-warning">
                <p className="font-semibold text-amber-950">
                  Draft is now stale — working brief changed since generation.
                </p>
                <p className="mt-0.5 text-[11px]">
                  {persistedDraftCompare.stale_reasons[0] ||
                    "Discard this stale draft and regenerate onto the latest brief."}
                </p>
              </Alert>
            )}

            {(draftUnsavedConflict || analysisCtx?.hasUnsavedCloudChanges) && (
              <Alert variant="warning" data-testid="draft-unsaved-edits-inline-warning">
                <div className="space-y-2 text-xs">
                  <p className="font-semibold text-amber-950">
                    Unsaved edits exist in the workspace.
                  </p>
                  <p>
                    BriefReady will not approve and overwrite unsaved edits silently.
                    Save local edits first (draft will become stale) or discard them.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={draftLifecycleBusy !== null}
                      onClick={() => void handleSaveLocalAndRecheckDraft()}
                      data-testid="draft-save-local-edits-btn"
                    >
                      Save Local Changes &amp; Re-check Draft
                    </Button>
                    {!confirmDiscardLocalDraft ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={draftLifecycleBusy !== null}
                        onClick={() => setConfirmDiscardLocalDraft(true)}
                        data-testid="draft-request-discard-local-btn"
                        className="text-red-700 hover:text-red-800"
                      >
                        Discard Unsaved Local Changes...
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={draftLifecycleBusy !== null || !canApproveInContext}
                        onClick={() => void handleApproveGeneratedDraft(true)}
                        data-testid="draft-confirm-discard-local-approve-btn"
                        className="bg-red-700 text-white hover:bg-red-800"
                      >
                        Confirm: Discard Local &amp; Approve Draft
                      </Button>
                    )}
                  </div>
                </div>
              </Alert>
            )}

            <p className="font-medium text-slate-900" data-testid="draft-revision-summary">
              {previewSummary}
            </p>

            <div
              className="grid gap-2 sm:grid-cols-3"
              data-testid="draft-req-delta-summary"
            >
              <div className="rounded border border-slate-200 bg-white p-2">
                <p className="font-semibold text-emerald-800">
                  Added ({previewAddedReqIds.length})
                </p>
                <p className="text-[11px] text-slate-600">
                  {previewAddedReqIds.join(", ") || "None"}
                </p>
              </div>
              <div className="rounded border border-slate-200 bg-white p-2">
                <p className="font-semibold text-indigo-800">
                  Modified ({previewModifiedReqIds.length})
                </p>
                <p className="text-[11px] text-slate-600">
                  {previewModifiedReqIds.join(", ") || "None"}
                </p>
              </div>
              <div className="rounded border border-slate-200 bg-white p-2">
                <p className="font-semibold text-red-800">
                  Removed ({previewRemovedReqIds.length})
                </p>
                <p className="text-[11px] text-slate-600">
                  {previewRemovedReqIds.join(", ") || "None"}
                </p>
              </div>
            </div>

            <div className="space-y-1 text-[11px]" data-testid="draft-applied-proposals">
              <p className="font-semibold text-slate-800">
                Applied Proposals ({previewAppliedIds.length}):{" "}
                <span className="font-mono font-normal">
                  {previewAppliedIds.join(", ")}
                </span>
              </p>
              {previewSkippedProposals.length > 0 && (
                <div
                  className="rounded border border-slate-200 bg-white p-2 text-slate-700"
                  data-testid="draft-skipped-proposals"
                >
                  <p className="font-semibold">
                    Skipped Proposals ({previewSkippedProposals.length}):
                  </p>
                  <ul className="mt-1 list-disc pl-4">
                    {previewSkippedProposals.map((sp) => (
                      <li key={sp.proposal_id}>
                        <span className="font-mono">{sp.proposal_id}</span>: {sp.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {previewReapprovalIds.length > 0 && (
              <Alert variant="warning" data-testid="draft-reapproval-warning">
                Affected confirmed decision(s) flagged for client re-approval:{" "}
                {previewReapprovalIds.join(", ")}
              </Alert>
            )}

            {previewMergeConflictsCount > 0 && (
              <Alert variant="warning" data-testid="draft-merge-conflicts-warning">
                {previewMergeConflictsCount} manually edited brief section(s)
                preserved with merge conflict markers for review.
              </Alert>
            )}

            {previewWarnings.length > 0 && (
              <Alert variant="info" data-testid="draft-rebase-warnings">
                <ul className="list-disc space-y-0.5 pl-4">
                  {previewWarnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}

            {loadingDraftCompare && !persistedDraftCompare && (
              <p className="text-[11px] text-slate-500">
                Loading authoritative comparison baseline...
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setCompareDialogOpen(true)}
                data-testid="open-draft-compare-btn"
                className="gap-1.5"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-indigo-700" />
                <span>Inspect Side-by-Side Comparison</span>
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={draftLifecycleBusy !== null}
                  onClick={() => void handleDiscardGeneratedDraft()}
                  data-testid="discard-generated-draft-btn"
                  className="gap-1 text-red-700 hover:text-red-800"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>
                    {draftLifecycleBusy === "discard" ? "Discarding..." : "Discard Draft"}
                  </span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    draftLifecycleBusy !== null ||
                    !canApproveInContext ||
                    isOpenDraftStale
                  }
                  onClick={() => void handleApproveGeneratedDraft(false)}
                  data-testid="approve-generated-draft-btn"
                  className="gap-1"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>
                    {draftLifecycleBusy === "approve"
                      ? "Approving..."
                      : "Approve Draft & Make Current"}
                  </span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {activeDraftRevision && (
        <RevisionComparisonDialog
          projectId={projectId}
          revisionId={activeDraftRevision.id}
          accessToken={accessToken}
          isOpen={compareDialogOpen}
          onClose={() => setCompareDialogOpen(false)}
          onApproved={(revNum) => {
            setDraftLifecycleNotice(
              `Approved Revision #${revNum}. Your brief, readiness score, and decision ledger now reflect the updated scope.`
            );
            setGeneratedDraft(null);
            setPersistedDraftCompare(null);
            if (activeBatchId) {
              void openBatch(activeBatchId);
            }
          }}
          onDiscarded={(revNum) => {
            setDraftLifecycleNotice(
              `Discarded draft Revision #${revNum}. Current working brief remains untouched and your accepted proposals can be regenerated anytime.`
            );
            setGeneratedDraft(null);
            setPersistedDraftCompare(null);
          }}
          onRegenerateAfterDiscard={() => {
            setDraftLifecycleNotice(
              "Stale draft discarded. Review accepted proposals above and click Generate Updated Brief Draft to create a fresh draft onto the current brief."
            );
          }}
        />
      )}
    </section>
  );
}
