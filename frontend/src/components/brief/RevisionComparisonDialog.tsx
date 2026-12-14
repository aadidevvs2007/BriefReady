"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  FileDiff,
  GitCompare,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react";
import { ApiError, compareProjectRevision } from "@/lib/api";
import { computeDiffFromComparePayload } from "@/lib/revisionDiff";
import { useOptionalAnalysis } from "@/contexts/AnalysisContext";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { RevisionCompareResponse } from "@/types/analysis";

function formatDelta(val: number | null, suffix = ""): string {
  if (val === null) return "—";
  if (val > 0) return `+${val}${suffix}`;
  return `${val}${suffix}`;
}

export function RevisionComparisonDialog({
  projectId,
  revisionId,
  accessToken,
  isOpen,
  onClose,
  onApproved,
  onDiscarded,
  onRegenerateAfterDiscard,
}: {
  projectId: string;
  revisionId: string | null;
  accessToken: string;
  isOpen: boolean;
  onClose: () => void;
  onApproved?: (revisionNumber: number) => void;
  onDiscarded?: (revisionNumber: number) => void;
  onRegenerateAfterDiscard?: () => void;
}) {
  const analysisCtx = useOptionalAnalysis();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compareData, setCompareData] = useState<RevisionCompareResponse | null>(
    null
  );
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [busyAction, setBusyAction] = useState<
    "approve" | "discard" | "save_local" | "discard_local_approve" | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [unsavedConflictOpen, setUnsavedConflictOpen] = useState(false);
  const [confirmDiscardLocal, setConfirmDiscardLocal] = useState(false);

  const loadComparison = useCallback(async () => {
    if (!isOpen || !accessToken || !projectId || !revisionId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await compareProjectRevision(accessToken, projectId, revisionId);
      setCompareData(res);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load revision comparison from cloud storage."
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, isOpen, projectId, revisionId]);

  useEffect(() => {
    if (!isOpen) {
      setUnsavedConflictOpen(false);
      setConfirmDiscardLocal(false);
      setActionError(null);
      return;
    }
    void loadComparison();
  }, [isOpen, loadComparison]);

  const diff = useMemo(
    () => (compareData ? computeDiffFromComparePayload(compareData) : null),
    [compareData]
  );

  if (!isOpen || !revisionId) return null;

  const rev = compareData?.revision;
  const isDraft = rev?.status === "draft";
  const hasDirtyLocal = Boolean(analysisCtx?.hasUnsavedCloudChanges);
  const canApproveInWorkspace = Boolean(analysisCtx?.approveDraftRevision);

  const handleApprove = async (discardUnsavedLocalChanges = false) => {
    if (!rev || !analysisCtx?.approveDraftRevision || busyAction) return;
    setActionError(null);
    setBusyAction(discardUnsavedLocalChanges ? "discard_local_approve" : "approve");
    const res = await analysisCtx.approveDraftRevision(rev.id, {
      discardUnsavedLocalChanges,
    });
    setBusyAction(null);
    if (res.ok) {
      setUnsavedConflictOpen(false);
      setConfirmDiscardLocal(false);
      onApproved?.(rev.revision_number);
      onClose();
      return;
    }
    if (res.code === "UNSAVED_LOCAL_CHANGES") {
      setUnsavedConflictOpen(true);
      setActionError(res.error);
      return;
    }
    setActionError(res.error || "Unable to approve draft revision.");
    if (res.code === "STALE_DRAFT" || res.code === "VERSION_CONFLICT") {
      await loadComparison();
    }
  };

  const handleSaveLocalAndRecheck = async () => {
    if (!analysisCtx?.flushCloudSaveForRevisionAction || busyAction) return;
    setActionError(null);
    setBusyAction("save_local");
    const flushed = await analysisCtx.flushCloudSaveForRevisionAction();
    setBusyAction(null);
    if (!flushed.ok) {
      setActionError(
        flushed.error || "Unable to save local edits to cloud storage."
      );
      return;
    }
    setUnsavedConflictOpen(false);
    setConfirmDiscardLocal(false);
    await analysisCtx.refreshProjectRevisions();
    await loadComparison();
  };

  const handleDiscard = async (andRegenerate = false) => {
    if (!rev || !analysisCtx?.discardDraftRevision || busyAction) return;
    setActionError(null);
    setBusyAction("discard");
    const res = await analysisCtx.discardDraftRevision(rev.id);
    setBusyAction(null);
    if (!res.ok) {
      setActionError(res.error || "Unable to discard draft revision.");
      return;
    }
    onDiscarded?.(rev.revision_number);
    onClose();
    if (andRegenerate) {
      onRegenerateAfterDiscard?.();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-6 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="revision-compare-dialog-title"
      data-testid="revision-comparison-dialog"
    >
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Sticky Review Header */}
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <GitCompare className="h-4 w-4 text-indigo-700" />
                <h2
                  id="revision-compare-dialog-title"
                  className="text-base font-semibold text-slate-900"
                >
                  {rev
                    ? `Revision #${rev.revision_number} Review — ${rev.label || "Revision Comparison"}`
                    : "Revision Comparison"}
                </h2>
                {rev && (
                  <Badge
                    variant={
                      rev.status === "approved"
                        ? "confirmed"
                        : rev.status === "draft"
                        ? "unclear"
                        : "neutral"
                    }
                  >
                    {rev.status}
                  </Badge>
                )}
                {compareData && (
                  <Badge
                    variant={compareData.baseline_exact ? "confirmed" : "missing"}
                    data-testid="compare-baseline-status-badge"
                  >
                    {compareData.baseline_source === "revision_baseline"
                      ? `Exact Baseline Captured (v${compareData.revision.base_project_version})`
                      : compareData.baseline_source === "parent_revision_hash_match"
                      ? "Parent Hash Verified Baseline"
                      : "Baseline Unavailable"}
                  </Badge>
                )}
              </div>
              {compareData && (
                <p className="text-xs text-slate-600">
                  Draft base version: v{compareData.revision.base_project_version} ·
                  Current saved version: v{compareData.current_project_version} ·
                  Snapshot #{compareData.revision.snapshot_hash.slice(0, 8)}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowUnchanged((v) => !v)}
                data-testid="compare-toggle-unchanged-btn"
                className="gap-1.5 text-xs"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>{showUnchanged ? "Hide Unchanged" : "Show Unchanged"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void loadComparison()}
                disabled={loading}
                aria-label="Refresh revision comparison"
                className="gap-1 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                <span>Refresh</span>
              </Button>
              {isDraft && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyAction !== null}
                    onClick={() => void handleDiscard(false)}
                    data-testid="compare-discard-draft-btn"
                    className="gap-1 text-red-700 hover:text-red-800"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>
                      {busyAction === "discard" ? "Discarding..." : "Discard Draft"}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      busyAction !== null ||
                      !canApproveInWorkspace ||
                      Boolean(compareData?.is_stale_draft)
                    }
                    onClick={() => void handleApprove(false)}
                    data-testid="compare-approve-draft-btn"
                    className="gap-1"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>
                      {busyAction === "approve"
                        ? "Approving..."
                        : "Approve Draft & Make Current"}
                    </span>
                  </Button>
                </>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close revision comparison"
                className="rounded p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Stale Draft Banner */}
          {compareData?.is_stale_draft && (
            <Alert
              variant="warning"
              className="mt-3"
              data-testid="compare-stale-draft-banner"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <p className="font-semibold text-amber-950">
                    Stale Draft — Working Brief Changed After Draft Generation
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4 text-amber-900">
                    {compareData.stale_reasons.map((reason, i) => (
                      <li key={i}>{reason}</li>
                    ))}
                  </ul>
                </div>
                {onRegenerateAfterDiscard && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyAction !== null}
                    onClick={() => void handleDiscard(true)}
                    data-testid="compare-discard-and-regenerate-btn"
                  >
                    Discard Stale Draft &amp; Re-Generate
                  </Button>
                )}
              </div>
            </Alert>
          )}

          {/* Unsaved Local Edit Guard Recovery Banner */}
          {isDraft && (unsavedConflictOpen || hasDirtyLocal) && (
            <Alert
              variant="warning"
              className="mt-3"
              data-testid="compare-unsaved-edits-banner"
            >
              <div className="space-y-2 text-xs">
                <p className="font-semibold text-amber-950">
                  Unsaved local edits detected in this workspace.
                </p>
                <p>
                  BriefReady will never silently overwrite unsaved edits or approve a
                  stale baseline. Choose how to proceed:
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyAction !== null}
                    onClick={() => void handleSaveLocalAndRecheck()}
                    data-testid="compare-save-local-edits-btn"
                  >
                    {busyAction === "save_local"
                      ? "Saving..."
                      : "Save Local Changes & Re-check Draft"}
                  </Button>
                  {!confirmDiscardLocal ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => setConfirmDiscardLocal(true)}
                      data-testid="compare-request-discard-local-btn"
                      className="text-red-700 hover:text-red-800"
                    >
                      Discard Unsaved Local Changes...
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyAction !== null || !canApproveInWorkspace}
                      onClick={() => void handleApprove(true)}
                      data-testid="compare-confirm-discard-local-approve-btn"
                      className="bg-red-700 text-white hover:bg-red-800"
                    >
                      {busyAction === "discard_local_approve"
                        ? "Reloading & Approving..."
                        : "Confirm: Discard Local Edits & Approve Draft"}
                    </Button>
                  )}
                </div>
              </div>
            </Alert>
          )}

          {actionError && (
            <Alert
              variant="error"
              className="mt-3"
              data-testid="compare-action-error"
            >
              {actionError}
            </Alert>
          )}
        </div>

        {/* Scrollable Comparison Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 text-xs sm:text-sm">
          {loading && !compareData ? (
            <div className="flex items-center justify-center gap-2 py-12 text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading authoritative revision comparison...</span>
            </div>
          ) : error ? (
            <Alert variant="error" data-testid="compare-load-error">
              {error}
            </Alert>
          ) : compareData && diff ? (
            <>
              {/* J. Legacy Baseline Limitation Notice or Snapshot / Rebase Warnings */}
              {!diff.baselineAvailable && (
                <Alert variant="warning" data-testid="compare-baseline-unavailable-alert">
                  <p className="font-semibold">Exact Baseline Snapshot Unavailable</p>
                  <p className="mt-1">
                    {diff.baselineUnavailableReason} Snapshot summary and proposal
                    lineage below remain available without fabricated before-state diffs.
                  </p>
                </Alert>
              )}

              {(compareData.review_metadata.warnings?.length ?? 0) > 0 ||
              (compareData.review_metadata.source_snapshot_warnings?.length ?? 0) > 0 ||
              compareData.review_metadata.stale_batch_rebase_used ||
              compareData.lineage_mismatch_warning ? (
                <Alert variant="info" data-testid="compare-warnings-banner">
                  <div className="space-y-1 text-xs">
                    <p className="font-semibold text-slate-900">
                      Snapshot &amp; Lineage Notes
                    </p>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {compareData.review_metadata.stale_batch_rebase_used && (
                        <li>
                          Explicitly rebased from older feedback batch baseline onto the
                          captured working baseline before draft creation.
                        </li>
                      )}
                      {compareData.lineage_mismatch_warning && (
                        <li>{compareData.lineage_mismatch_warning}</li>
                      )}
                      {Array.from(
                        new Set([
                          ...(compareData.review_metadata.source_snapshot_warnings ?? []),
                          ...(compareData.review_metadata.warnings ?? []),
                        ])
                      ).map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                </Alert>
              ) : null}

              {/* Revision Summary */}
              {compareData.review_metadata.revision_summary && (
                <div
                  className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3"
                  data-testid="compare-revision-summary"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Revision Summary
                  </p>
                  <p className="mt-1 text-sm font-medium text-slate-900">
                    {compareData.review_metadata.revision_summary}
                  </p>
                </div>
              )}

              {/* E. Readiness Comparison */}
              {diff.readiness && (
                <section
                  className="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
                  data-testid="compare-readiness-section"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Scope Readiness Comparison
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-slate-600">
                        Before:{" "}
                        <strong>
                          {diff.readiness.before.overall_score}/100 (
                          {diff.readiness.before.classification})
                        </strong>
                      </span>
                      <span className="text-slate-400">→</span>
                      <span className="text-slate-900">
                        Draft:{" "}
                        <strong>
                          {diff.readiness.after.overall_score}/100 (
                          {diff.readiness.after.classification})
                        </strong>
                      </span>
                      <Badge
                        variant={
                          diff.readiness.overallDelta >= 0 ? "confirmed" : "unclear"
                        }
                      >
                        {formatDelta(diff.readiness.overallDelta)} pts
                      </Badge>
                    </div>
                  </div>
                  {(diff.readiness.before.blocker_cap_applied ||
                    diff.readiness.after.blocker_cap_applied) && (
                    <p className="text-xs text-amber-800">
                      Blocker cap: {diff.readiness.before.blocker_cap_applied ? "Active" : "None"}{" "}
                      → {diff.readiness.after.blocker_cap_applied ? "Active" : "None"}
                    </p>
                  )}
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    {diff.readiness.dimensions.map((dim) => (
                      <div
                        key={dim.key}
                        className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-semibold text-slate-800">
                            {dim.label}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {dim.weightPercent}%
                          </span>
                        </div>
                        <p className="mt-1 font-medium text-slate-900">
                          {dim.beforeScore ?? "—"} → {dim.afterScore ?? "—"}{" "}
                          <span className="text-[11px] text-slate-600">
                            ({formatDelta(dim.delta)})
                          </span>
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* F & G. Decisions Requiring Reapproval & New Unresolved Decisions */}
              {(diff.decisions.reapprovalRequired.length > 0 ||
                diff.decisions.newlySuggestedUnresolved.length > 0) && (
                <section
                  className="grid gap-4 md:grid-cols-2"
                  data-testid="compare-decisions-section"
                >
                  {diff.decisions.reapprovalRequired.length > 0 && (
                    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50/50 p-4">
                      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-950">
                        <AlertTriangle className="h-4 w-4 text-amber-700" />
                        <span>
                          Decisions Requiring Client Re-approval (
                          {diff.decisions.reapprovalRequired.length})
                        </span>
                      </h3>
                      <p className="text-xs text-amber-900">
                        Original client confirmations remain preserved; explicit client
                        re-confirmation is required after approval.
                      </p>
                      <ul className="space-y-2">
                        {diff.decisions.reapprovalRequired.map((dec) => (
                          <li
                            key={dec.decisionId}
                            className="rounded border border-amber-200 bg-white p-2.5 text-xs"
                          >
                            <p className="font-semibold text-slate-900">
                              {dec.decisionId}: {dec.title}
                            </p>
                            <p className="mt-0.5 text-slate-700">{dec.reapprovalReason}</p>
                            {dec.originalClientResponse && (
                              <p className="mt-1 text-[11px] text-slate-500">
                                Original response preserved: “{dec.originalClientResponse}”
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {diff.decisions.newlySuggestedUnresolved.length > 0 && (
                    <div className="space-y-2 rounded-lg border border-indigo-200 bg-indigo-50/40 p-4">
                      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <ShieldAlert className="h-4 w-4 text-indigo-700" />
                        <span>
                          New Unresolved Decisions Suggested (
                          {diff.decisions.newlySuggestedUnresolved.length})
                        </span>
                      </h3>
                      <p className="text-xs text-slate-700">
                        Draft approval never auto-confirms decisions — client sign-off
                        is still required.
                      </p>
                      <ul className="space-y-2">
                        {diff.decisions.newlySuggestedUnresolved.map((dec) => (
                          <li
                            key={dec.decisionId}
                            className="rounded border border-indigo-200 bg-white p-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">
                                {dec.decisionId}: {dec.title}
                              </span>
                              <Badge variant="unclear">{dec.status}</Badge>
                            </div>
                            {dec.clarificationQuestion && (
                              <p className="mt-1 text-slate-700">
                                Q: {dec.clarificationQuestion}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}

              {/* D. Manual Edits Preserved & Merge Conflicts */}
              {(diff.manualEdits.preservedFieldKeys.length > 0 ||
                diff.manualEdits.newlyIntroducedConflicts.length > 0) && (
                <section
                  className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-4"
                  data-testid="compare-manual-conflicts-section"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Manual Edits &amp; Merge Conflict Preservation
                  </h3>
                  {diff.manualEdits.preservedFieldKeys.length > 0 && (
                    <p className="text-xs text-slate-600">
                      Preserved manually edited brief section(s):{" "}
                      <span className="font-mono">
                        {diff.manualEdits.preservedFieldKeys.join(", ")}
                      </span>
                    </p>
                  )}
                  {diff.manualEdits.newlyIntroducedConflicts.map(
                    ({ conflict, preservedManualContent }) => (
                      <div
                        key={conflict.id}
                        className="rounded-md border border-amber-300 bg-amber-50/40 p-3 text-xs"
                      >
                        <p className="font-semibold text-amber-950">
                          Conflict Preserved — {conflict.fieldLabel}
                        </p>
                        <p className="mt-0.5 text-amber-900">{conflict.message}</p>
                        <div className="mt-2 grid gap-2 md:grid-cols-2">
                          <div className="rounded border border-slate-200 bg-white p-2">
                            <p className="text-[11px] font-semibold uppercase text-slate-500">
                              Your Preserved Manual Text
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-slate-800">
                              {Array.isArray(preservedManualContent)
                                ? preservedManualContent.join("\n")
                                : preservedManualContent || "(Empty)"}
                            </p>
                          </div>
                          <div className="rounded border border-indigo-200 bg-white p-2">
                            <p className="text-[11px] font-semibold uppercase text-indigo-600">
                              Incoming Feedback Updates (Conflict Review)
                            </p>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-800">
                              {conflict.newlyConfirmedLines.map((line, i) => (
                                <li key={i}>{line}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </div>
                    )
                  )}
                </section>
              )}

              {/* B. Requirements Added / Modified / Removed & Traceability */}
              {diff.baselineAvailable && (
                <section
                  className="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
                  data-testid="compare-requirements-section"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Requirements Differences
                    </h3>
                    <span className="text-xs text-slate-500">
                      +{diff.requirements.added.length} added ·{" "}
                      {diff.requirements.modified.length} modified · -
                      {diff.requirements.removed.length} removed ·{" "}
                      {diff.requirements.unchangedCount} unchanged
                    </span>
                  </div>

                  {diff.requirements.added.length === 0 &&
                  diff.requirements.modified.length === 0 &&
                  diff.requirements.removed.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No requirement entries added, modified, or removed.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {diff.requirements.added.map((item) => (
                        <div
                          key={`add-${item.id}`}
                          className="rounded-md border border-emerald-200 bg-emerald-50/40 p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-emerald-950">
                              + {item.id}: {item.after?.title}
                            </span>
                            {item.provenance && (
                              <Badge variant="confirmed">
                                Proposal {item.provenance.proposalId} · Quote verified
                              </Badge>
                            )}
                          </div>
                          {item.after?.description && (
                            <p className="mt-1 text-slate-700">
                              {item.after.description}
                            </p>
                          )}
                          {item.provenance && (
                            <p className="mt-1 text-[11px] text-emerald-900">
                              Client quote ({item.provenance.sourceClientName}): “
                              {item.provenance.verbatimQuote}”
                            </p>
                          )}
                        </div>
                      ))}

                      {diff.requirements.modified.map((item) => (
                        <div
                          key={`mod-${item.id}`}
                          className="rounded-md border border-indigo-200 bg-indigo-50/30 p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              ~ {item.id}: {item.after?.title}
                            </span>
                            {item.provenance && (
                              <Badge variant="indigo">
                                Proposal {item.provenance.proposalId}
                              </Badge>
                            )}
                          </div>
                          <div className="mt-2 space-y-1.5">
                            {item.fieldDeltas.map((fd) => (
                              <div
                                key={fd.field}
                                className="grid gap-2 rounded border border-slate-200 bg-white p-2 md:grid-cols-2"
                              >
                                <div>
                                  <span className="text-[11px] font-semibold uppercase text-slate-500">
                                    Baseline {fd.field}
                                  </span>
                                  <p className="mt-0.5 text-slate-600 line-through">
                                    {fd.before || "(empty)"}
                                  </p>
                                </div>
                                <div>
                                  <span className="text-[11px] font-semibold uppercase text-indigo-700">
                                    Proposed {fd.field}
                                  </span>
                                  <p className="mt-0.5 font-medium text-slate-900">
                                    {fd.after || "(empty)"}
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}

                      {diff.requirements.removed.map((item) => (
                        <div
                          key={`rem-${item.id}`}
                          className="rounded-md border border-red-200 bg-red-50/40 p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-red-950 line-through">
                              - {item.id}: {item.before?.title}
                            </span>
                            <Badge variant="missing">
                              {item.tombstone
                                ? "Removed Scope Tombstone"
                                : "Removed Requirement"}
                            </Badge>
                          </div>
                          {item.tombstone?.rationale && (
                            <p className="mt-1 text-red-900">
                              Rationale: {item.tombstone.rationale}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {(diff.traceability.removedByRequirementCleanup.length > 0 ||
                    diff.traceability.removedExplicitLinks.length > 0 ||
                    diff.traceability.addedLinks.length > 0) && (
                    <div className="border-t border-slate-200 pt-2.5 text-xs text-slate-600">
                      <p className="font-semibold text-slate-800">
                        Traceability Link Updates
                      </p>
                      <p className="mt-0.5">
                        Added: {diff.traceability.addedLinks.length} · Side-effect cleanup
                        from removed requirement(s):{" "}
                        {diff.traceability.removedByRequirementCleanup.length} · Direct
                        link removals: {diff.traceability.removedExplicitLinks.length}
                      </p>
                    </div>
                  )}
                </section>
              )}

              {/* C. Deliverables & Checklist Differences */}
              {diff.baselineAvailable && (
                <section
                  className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-4"
                  data-testid="compare-deliverables-section"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Deliverables &amp; Checklist Differences
                    </h3>
                    <span className="text-xs text-slate-500">
                      +{diff.deliverables.added.length} added ·{" "}
                      {diff.deliverables.modified.length} modified · -
                      {diff.deliverables.removed.length} removed ·{" "}
                      {diff.deliverables.preservedCustomCount} custom item(s) preserved
                    </span>
                  </div>
                  {diff.deliverables.added.length === 0 &&
                  diff.deliverables.modified.length === 0 &&
                  diff.deliverables.removed.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No deliverables added, modified, or removed (positional ID shifts
                      excluded automatically).
                    </p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {diff.deliverables.added.map((d) => (
                        <li
                          key={d.stableKey}
                          className="rounded border border-emerald-200 bg-emerald-50/40 px-3 py-2"
                        >
                          <span className="font-semibold text-emerald-950">
                            + {d.after?.title}
                          </span>
                          {d.after?.estimated_hours !== undefined &&
                            d.after?.estimated_hours !== null && (
                              <span className="ml-2 text-slate-600">
                                ({d.after.estimated_hours}h)
                              </span>
                            )}
                          {d.provenance && (
                            <span className="ml-2 text-[11px] text-emerald-800">
                              · via {d.provenance.proposalId}
                            </span>
                          )}
                        </li>
                      ))}
                      {diff.deliverables.modified.map((d) => (
                        <li
                          key={d.stableKey}
                          className="rounded border border-indigo-200 bg-indigo-50/30 px-3 py-2"
                        >
                          <span className="font-semibold text-slate-900">
                            ~ {d.before?.title} → {d.after?.title}
                          </span>
                          <span className="ml-2 text-slate-600">
                            (Changed: {d.changedFields.join(", ")})
                          </span>
                        </li>
                      ))}
                      {diff.deliverables.removed.map((d) => (
                        <li
                          key={d.stableKey}
                          className="rounded border border-red-200 bg-red-50/40 px-3 py-2"
                        >
                          <span className="font-semibold text-red-950 line-through">
                            - {d.before?.title}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {/* A. Side-by-Side Brief Sections (Baseline vs Proposed Draft) */}
              {diff.baselineAvailable && (
                <section
                  className="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
                  data-testid="compare-brief-sections"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <FileDiff className="h-4 w-4 text-indigo-700" />
                      <span>Original Baseline vs. Proposed Brief</span>
                    </h3>
                    {diff.projectTitleChanged && (
                      <span className="text-xs text-slate-700">
                        Title: <span className="line-through">{diff.projectTitleBefore}</span>{" "}
                        → <strong>{diff.projectTitleAfter}</strong>
                      </span>
                    )}
                  </div>

                  <div className="space-y-3">
                    {diff.briefSections
                      .filter((sec) => showUnchanged || sec.hasChanges)
                      .map((sec) => (
                        <div
                          key={sec.field}
                          className="rounded-md border border-slate-200 p-3 text-xs"
                        >
                          <div className="mb-2 flex items-center justify-between">
                            <span className="font-semibold text-slate-900">
                              {sec.label}
                            </span>
                            <Badge variant={sec.hasChanges ? "indigo" : "neutral"}>
                              {sec.hasChanges ? "Changed" : "Unchanged"}
                            </Badge>
                          </div>
                          {sec.isOverview ? (
                            <div className="grid gap-3 md:grid-cols-2">
                              <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                                <p className="text-[11px] font-semibold uppercase text-slate-500">
                                  Baseline (Before)
                                </p>
                                <p className="mt-1 whitespace-pre-wrap text-slate-700">
                                  {sec.beforeOverview || "(Empty)"}
                                </p>
                              </div>
                              <div className="rounded border border-indigo-200 bg-indigo-50/30 p-2.5">
                                <p className="text-[11px] font-semibold uppercase text-indigo-700">
                                  Proposed (After)
                                </p>
                                <p className="mt-1 whitespace-pre-wrap text-slate-900">
                                  {sec.afterOverview || "(Empty)"}
                                </p>
                              </div>
                            </div>
                          ) : (
                            <div className="grid gap-3 md:grid-cols-2">
                              <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                                <p className="text-[11px] font-semibold uppercase text-slate-500">
                                  Removed / Prior Lines
                                </p>
                                {sec.removedLines.length === 0 ? (
                                  <p className="mt-1 text-slate-400">No lines removed</p>
                                ) : (
                                  <ul className="mt-1 list-disc space-y-1 pl-4 text-red-800">
                                    {sec.removedLines.map((l, i) => (
                                      <li key={i} className="line-through">
                                        {l}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                              <div className="rounded border border-indigo-200 bg-indigo-50/30 p-2.5">
                                <p className="text-[11px] font-semibold uppercase text-indigo-700">
                                  Added / Proposed Lines
                                </p>
                                {sec.addedLines.length === 0 ? (
                                  <p className="mt-1 text-slate-400">No lines added</p>
                                ) : (
                                  <ul className="mt-1 list-disc space-y-1 pl-4 text-emerald-900">
                                    {sec.addedLines.map((l, i) => (
                                      <li key={i}>{l}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </div>
                          )}
                          {showUnchanged && sec.unchangedLines.length > 0 && !sec.isOverview && (
                            <div className="mt-2 rounded border border-slate-100 bg-slate-50/60 p-2 text-[11px] text-slate-500">
                              <p className="font-semibold">
                                Unchanged ({sec.unchangedLines.length})
                              </p>
                              <ul className="mt-1 list-disc pl-4">
                                {sec.unchangedLines.map((l, i) => (
                                  <li key={i}>{l}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      ))}
                  </div>
                </section>
              )}

              {/* H & I. Applied & Skipped Proposal Provenance */}
              {(diff.proposals.applied.length > 0 ||
                diff.proposals.skipped.length > 0 ||
                diff.proposals.skippedOperations.length > 0) && (
                <section
                  className="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
                  data-testid="compare-proposals-section"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Feedback Proposal Provenance &amp; Skipped Items
                  </h3>
                  {diff.proposals.applied.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-emerald-900">
                        Applied Proposals ({diff.proposals.applied.length})
                      </p>
                      <ul className="space-y-2">
                        {diff.proposals.applied.map((p) => (
                          <li
                            key={p.proposalId}
                            className="rounded-md border border-emerald-200 bg-emerald-50/30 p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">
                                {p.effectiveTitle}
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant="confirmed">
                                  {p.ownerStatus === "edited" ? "Owner Edited" : "Accepted"}
                                </Badge>
                                <span className="font-mono text-[11px] text-slate-500">
                                  {p.proposalId} · Review #
                                  {p.sourceSnapshotHash.slice(0, 8)}
                                  {p.sourceSnapshotVersion !== null
                                    ? ` (v${p.sourceSnapshotVersion})`
                                    : ""}
                                </span>
                              </div>
                            </div>
                            <p className="mt-1 text-slate-700">
                              <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-emerald-700" />
                              Verified quote ({p.sourceClientName}):{" "}
                              <q>{p.verbatimQuote}</q>
                            </p>
                            {p.sourceComment && (
                              <p className="mt-1 text-[11px] text-slate-500">
                                Full source comment: {p.sourceComment}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {diff.proposals.skipped.length > 0 && (
                    <div
                      className="space-y-2"
                      data-testid="compare-skipped-proposals"
                    >
                      <p className="text-xs font-semibold text-slate-800">
                        Skipped Proposals ({diff.proposals.skipped.length})
                      </p>
                      <ul className="space-y-1.5">
                        {diff.proposals.skipped.map((sp) => (
                          <li
                            key={sp.proposalId}
                            className="rounded border border-slate-200 bg-slate-50 p-2.5 text-xs"
                          >
                            <span className="font-semibold text-slate-900">
                              {sp.title}
                            </span>{" "}
                            <span className="font-mono text-[11px] text-slate-500">
                              ({sp.proposalId} · {sp.code})
                            </span>
                            <p className="mt-0.5 text-slate-700">{sp.reason}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {diff.proposals.skippedOperations.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-slate-800">
                        Skipped Individual Operations (
                        {diff.proposals.skippedOperations.length})
                      </p>
                      <ul className="list-disc pl-4 text-xs text-slate-700">
                        {diff.proposals.skippedOperations.map((op, idx) => (
                          <li key={idx}>
                            <span className="font-mono">{op.proposal_id}</span> (
                            {op.operation_type}
                            {op.target_id ? ` → ${op.target_id}` : ""}): {op.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
