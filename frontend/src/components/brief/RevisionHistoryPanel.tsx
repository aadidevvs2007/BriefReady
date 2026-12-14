"use client";

import { useEffect, useState } from "react";
import { BookmarkPlus, Check, GitCompare, History, RotateCcw, X, XCircle } from "lucide-react";
import { RevisionComparisonDialog } from "@/components/brief/RevisionComparisonDialog";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ProjectRevisionSummary, RevisionKind } from "@/types/analysis";

function formatRevisionKindLabel(kind: RevisionKind): string {
  switch (kind) {
    case "initial":
      return "Initial Revision";
    case "manual_checkpoint":
      return "Manual Milestone";
    case "feedback_rerun":
      return "Feedback Re-run";
    case "restore":
      return "Restored Snapshot";
  }
}

export function RevisionHistoryPanel({
  onClose,
}: {
  onClose: () => void;
}) {
  const {
    analysis,
    isCloudAuthEnabled,
    activeCloudRevisionId,
    projectRevisions,
    revisionsLoading,
    revisionsError,
    refreshProjectRevisions,
    createManualCheckpoint,
    restoreHistoricalRevision,
    approveDraftRevision,
    discardDraftRevision,
    hasUnsavedCloudChanges,
    flushCloudSaveForRevisionAction,
  } = useAnalysis();
  const auth = useOptionalAuth();
  const isAuthenticatedCloud = Boolean(isCloudAuthEnabled && auth?.user);
  const accessToken = auth?.accessToken ?? "";

  const [checkpointLabel, setCheckpointLabel] = useState("");
  const [savingCheckpoint, setSavingCheckpoint] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [actingDraftId, setActingDraftId] = useState<string | null>(null);
  const [pendingDraftConfirmId, setPendingDraftConfirmId] = useState<
    string | null
  >(null);
  const [unsavedActionTarget, setUnsavedActionTarget] = useState<{
    mode: "approve" | "restore";
    rev: ProjectRevisionSummary;
  } | null>(null);
  const [confirmDiscardUnsaved, setConfirmDiscardUnsaved] = useState(false);
  const [compareRevisionId, setCompareRevisionId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!analysis || !isAuthenticatedCloud) return;
    void refreshProjectRevisions();
  }, [analysis?.analysis_id, isAuthenticatedCloud, refreshProjectRevisions]);

  if (!analysis) return null;

  const handleSaveCheckpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionMessage(null);
    setSavingCheckpoint(true);
    const result = await createManualCheckpoint(checkpointLabel);
    setSavingCheckpoint(false);
    if (result) {
      setCheckpointLabel("");
      setActionMessage(
        `Saved Revision #${result.revision.revision_number} (${result.revision.label || "Manual Milestone"}).`
      );
    }
  };

  const handleRestore = async (
    rev: ProjectRevisionSummary,
    replaceOpenDraft = false,
    discardUnsavedLocalChanges = false
  ) => {
    setActionMessage(null);
    setRestoringId(rev.id);
    const res = await restoreHistoricalRevision(rev.id, {
      replaceOpenDraft,
      discardUnsavedLocalChanges,
    });
    setRestoringId(null);
    if (res.ok && res.result) {
      setPendingDraftConfirmId(null);
      setUnsavedActionTarget(null);
      setConfirmDiscardUnsaved(false);
      setActionMessage(
        `Restored Revision #${rev.revision_number} as new approved Revision #${res.result.revision.revision_number}.`
      );
      return;
    }
    if (res.code === "UNSAVED_LOCAL_CHANGES") {
      setUnsavedActionTarget({ mode: "restore", rev });
      setConfirmDiscardUnsaved(false);
      return;
    }
    if (res.code === "OPEN_DRAFT_EXISTS") {
      setPendingDraftConfirmId(rev.id);
    }
  };

  const handleApproveDraft = async (
    rev: ProjectRevisionSummary,
    discardUnsavedLocalChanges = false
  ) => {
    setActionMessage(null);
    setActingDraftId(rev.id);
    const res = await approveDraftRevision(rev.id, {
      discardUnsavedLocalChanges,
    });
    setActingDraftId(null);
    if (res.ok && res.result) {
      setUnsavedActionTarget(null);
      setConfirmDiscardUnsaved(false);
      setActionMessage(
        `Approved Revision #${res.result.revision.revision_number} as current working brief.`
      );
      return;
    }
    if (res.code === "UNSAVED_LOCAL_CHANGES") {
      setUnsavedActionTarget({ mode: "approve", rev });
      setConfirmDiscardUnsaved(false);
    }
  };

  const handleSaveLocalEditsFromHistory = async () => {
    setActionMessage(null);
    const flushed = await flushCloudSaveForRevisionAction();
    if (!flushed.ok) return;
    setUnsavedActionTarget(null);
    setConfirmDiscardUnsaved(false);
    await refreshProjectRevisions();
    setActionMessage(
      "Saved local edits to cloud storage. Stale drafts must be regenerated before approval."
    );
  };

  const handleDiscardDraft = async (rev: ProjectRevisionSummary) => {
    setActionMessage(null);
    setActingDraftId(rev.id);
    const res = await discardDraftRevision(rev.id);
    setActingDraftId(null);
    if (res.ok) {
      setActionMessage(
        `Discarded draft Revision #${rev.revision_number}. Current working brief remains untouched.`
      );
    }
  };

  return (
    <Card
      className="mb-6 border-indigo-200 bg-indigo-50/20 print:hidden"
      data-testid="revision-history-panel"
    >
      <CardHeader className="flex flex-row items-start justify-between gap-4 py-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-indigo-700" />
            <span>Immutable Revision History</span>
          </CardTitle>
          <p className="mt-1 text-xs text-slate-600">
            Save named milestones from your current working brief or restore any
            historical approved revision as a new immutable revision.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close revision history panel"
          className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </CardHeader>

      <CardContent className="space-y-4">
        {!isAuthenticatedCloud ? (
          <Alert>
            Sign in with your cloud account to track immutable revision history,
            save milestones, and restore previous versions across devices.
          </Alert>
        ) : (
          <>
            <form
              onSubmit={handleSaveCheckpoint}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={checkpointLabel}
                onChange={(e) => setCheckpointLabel(e.target.value)}
                maxLength={200}
                placeholder="Optional milestone label (e.g., After Kickoff Call)"
                aria-label="Milestone checkpoint label"
                className="min-w-[220px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
              <Button
                type="submit"
                size="sm"
                disabled={savingCheckpoint}
                data-testid="save-revision-checkpoint-btn"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                <span>
                  {savingCheckpoint ? "Saving Milestone..." : "Save Milestone"}
                </span>
              </Button>
            </form>

            {actionMessage && (
              <Alert variant="success" data-testid="revision-action-message">
                {actionMessage}
              </Alert>
            )}

            {revisionsError && (
              <Alert variant="error" data-testid="revision-error-alert">
                {revisionsError}
              </Alert>
            )}

            {(unsavedActionTarget || hasUnsavedCloudChanges) && (
              <div
                className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
                data-testid="revision-unsaved-edits-banner"
              >
                <p className="font-semibold">
                  Unsaved local edits exist in this workspace.
                </p>
                <p className="mt-1">
                  BriefReady will never overwrite unsaved edits silently. Save your
                  edits first (saving updates the project version and marks any open
                  draft stale) or explicitly discard unsaved local edits.
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleSaveLocalEditsFromHistory()}
                    data-testid="history-save-local-edits-btn"
                  >
                    Save Local Changes
                  </Button>
                  {unsavedActionTarget && !confirmDiscardUnsaved ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirmDiscardUnsaved(true)}
                      data-testid="history-request-discard-local-btn"
                      className="text-red-700 hover:text-red-800"
                    >
                      Discard Unsaved Local Changes...
                    </Button>
                  ) : unsavedActionTarget ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        if (unsavedActionTarget.mode === "approve") {
                          void handleApproveDraft(unsavedActionTarget.rev, true);
                        } else {
                          void handleRestore(unsavedActionTarget.rev, false, true);
                        }
                      }}
                      data-testid="history-confirm-discard-local-btn"
                      className="bg-red-700 text-white hover:bg-red-800"
                    >
                      Confirm Discard Local &amp;{" "}
                      {unsavedActionTarget.mode === "approve"
                        ? "Approve"
                        : "Restore"}
                    </Button>
                  ) : null}
                </div>
              </div>
            )}

            {pendingDraftConfirmId && (
              <div
                className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
                data-testid="confirm-replace-draft-banner"
              >
                <p className="font-semibold">
                  An open draft revision already exists for this project.
                </p>
                <p className="mt-1">
                  BriefReady will never discard an open draft automatically.
                  Choose whether to discard the open draft and restore this
                  historical revision, or cancel.
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const target = projectRevisions.find(
                        (r) => r.id === pendingDraftConfirmId
                      );
                      if (target) {
                        void handleRestore(target, true);
                      }
                    }}
                    disabled={restoringId !== null}
                  >
                    Discard Open Draft &amp; Restore
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setPendingDraftConfirmId(null)}
                  >
                    Keep Open Draft
                  </Button>
                </div>
              </div>
            )}

            {revisionsLoading && projectRevisions.length === 0 ? (
              <p className="text-xs text-slate-600">Loading revisions...</p>
            ) : projectRevisions.length === 0 ? (
              <p className="text-xs text-slate-600">
                No cloud revisions recorded yet. Save a milestone or wait for
                cloud sync to initialize Revision 1.
              </p>
            ) : (
              <ul className="space-y-2" data-testid="revision-history-list">
                {projectRevisions.map((rev) => {
                  const isCurrent = rev.id === activeCloudRevisionId;
                  const canRestore = rev.status === "approved" && !isCurrent;
                  return (
                    <li
                      key={rev.id}
                      data-testid={`revision-row-${rev.revision_number}`}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            Rev #{rev.revision_number}
                          </span>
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
                          <Badge variant="neutral">
                            {formatRevisionKindLabel(rev.revision_kind)}
                          </Badge>
                          {isCurrent && (
                            <Badge variant="indigo">Current Approved</Badge>
                          )}
                        </div>
                        <p className="font-medium text-slate-800">
                          {rev.label || formatRevisionKindLabel(rev.revision_kind)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Snapshot {rev.snapshot_hash.slice(0, 8)} ·{" "}
                          {new Date(
                            rev.approved_at || rev.created_at
                          ).toLocaleString()}
                          {rev.restored_from_revision_id
                            ? ` · Restored from ${rev.restored_from_revision_id.slice(0, 12)}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {(rev.revision_kind !== "initial" || rev.status === "draft") &&
                          accessToken && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setCompareRevisionId(rev.id)}
                              data-testid={`review-revision-${rev.revision_number}-btn`}
                              className="gap-1"
                            >
                              <GitCompare className="h-3.5 w-3.5" />
                              <span>Review Changes</span>
                            </Button>
                          )}
                        {rev.status === "draft" && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              disabled={actingDraftId !== null}
                              onClick={() => void handleApproveDraft(rev)}
                              data-testid={`approve-revision-${rev.revision_number}-btn`}
                              className="gap-1"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>
                                {actingDraftId === rev.id ? "Working..." : "Approve"}
                              </span>
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={actingDraftId !== null}
                              onClick={() => void handleDiscardDraft(rev)}
                              data-testid={`discard-revision-${rev.revision_number}-btn`}
                              className="gap-1 text-red-700 hover:text-red-800"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>Discard</span>
                            </Button>
                          </>
                        )}
                        {canRestore && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={restoringId !== null}
                            onClick={() => void handleRestore(rev, false)}
                            data-testid={`restore-revision-${rev.revision_number}-btn`}
                            className="gap-1.5"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>
                              {restoringId === rev.id ? "Restoring..." : "Restore"}
                            </span>
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </CardContent>

      {accessToken && (
        <RevisionComparisonDialog
          projectId={analysis.analysis_id}
          revisionId={compareRevisionId}
          accessToken={accessToken}
          isOpen={Boolean(compareRevisionId)}
          onClose={() => setCompareRevisionId(null)}
          onApproved={(revNum) =>
            setActionMessage(
              `Approved Revision #${revNum} as current working brief.`
            )
          }
          onDiscarded={(revNum) =>
            setActionMessage(
              `Discarded draft Revision #${revNum}. Current working brief remains untouched.`
            )
          }
        />
      )}
    </Card>
  );
}
