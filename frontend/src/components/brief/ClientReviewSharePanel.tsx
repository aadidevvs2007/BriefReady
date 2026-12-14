"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { useOptionalAuth } from "@/contexts/AuthContext";
import {
  ApiError,
  createProjectReviewLink,
  listProjectReviewLinks,
  markReviewResponseApplied,
  previewProjectReviewLink,
  revokeProjectReviewLink,
} from "@/lib/api";
import { ClientFeedbackIntelligencePanel } from "@/components/brief/ClientFeedbackIntelligencePanel";
import { ScopeSnapshotDocument } from "@/components/review/ScopeSnapshotDocument";
import { useClipboard } from "@/hooks/useClipboard";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type {
  ClientReviewResponseItem,
  OwnerReviewLinkRecord,
  ReviewLinkEffectiveStatus,
  ReviewLinkPreviewResponse,
} from "@/types/analysis";

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

function statusBadgeMeta(status: ReviewLinkEffectiveStatus): {
  label: string;
  variant: "confirmed" | "unclear" | "missing" | "neutral";
} {
  switch (status) {
    case "approved":
      return { label: "Approved", variant: "confirmed" };
    case "changes_requested":
      return { label: "Changes Requested", variant: "missing" };
    case "commented":
      return { label: "Commented", variant: "unclear" };
    case "expired":
      return { label: "Expired", variant: "missing" };
    case "revoked":
      return { label: "Revoked", variant: "neutral" };
    default:
      return { label: "Pending Review", variant: "unclear" };
  }
}

export function ClientReviewSharePanel({
  onClose,
}: {
  onClose?: () => void;
}) {
  const auth = useOptionalAuth();
  const {
    analysis,
    projectTitle,
    checklist,
    decisionLedger,
    backendHealth,
    coreBackendReady,
    isCloudAuthEnabled,
    activeCloudVersion,
    cloudSyncStatus,
    saveCurrentProjectToCloud,
    applyClientReviewResponseToDecision,
  } = useAnalysis();
  const { copiedKey, copyText } = useClipboard();

  const isBackendReady = coreBackendReady;
  const accessToken = auth?.accessToken ?? null;
  const isAuthenticatedCloudOwner = Boolean(
    isCloudAuthEnabled && auth?.user && accessToken
  );
  const isSavedInCloud = isAuthenticatedCloudOwner && activeCloudVersion !== null;

  const [reviewLinks, setReviewLinks] = useState<OwnerReviewLinkRecord[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [expiresInDays, setExpiresInDays] = useState<number>(14);
  const [reviewInstructions, setReviewInstructions] = useState("");
  const [includeEffortEstimates, setIncludeEffortEstimates] = useState(false);
  const [selectedReqIds, setSelectedReqIds] = useState<string[]>([]);
  const [selectedDelIds, setSelectedDelIds] = useState<string[]>([]);
  const [selectedDecisionIds, setSelectedDecisionIds] = useState<string[]>([]);
  const [showPreviewCustomization, setShowPreviewCustomization] = useState(false);
  const [previewData, setPreviewData] =
    useState<ReviewLinkPreviewResponse | null>(null);
  const [showClientSnapshotPreview, setShowClientSnapshotPreview] =
    useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewStale, setPreviewStale] = useState(false);

  const [isCreating, setIsCreating] = useState(false);
  const [savingToCloudFirst, setSavingToCloudFirst] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [applyingResponseId, setApplyingResponseId] = useState<string | null>(null);
  const [newlyIssuedShareUrl, setNewlyIssuedShareUrl] = useState<string | null>(
    null
  );

  useEffect(() => {
    if (!analysis) return;
    setSelectedReqIds(analysis.requirements.map((r) => r.id));
    setSelectedDelIds(checklist.map((d) => d.id));
    setSelectedDecisionIds(
      decisionLedger
        .filter((d) => d.status !== "Rejected")
        .map((d) => d.id)
    );
  }, [analysis?.analysis_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadLinks = useCallback(async () => {
    if (!analysis || !accessToken || !isSavedInCloud || !isBackendReady) return;
    setLoadingLinks(true);
    setPanelError(null);
    try {
      const res = await listProjectReviewLinks(
        accessToken,
        analysis.analysis_id
      );
      setReviewLinks(res.review_links);
    } catch (err) {
      setPanelError(
        err instanceof ApiError
          ? err.message
          : "Unable to load shared client review links."
      );
    } finally {
      setLoadingLinks(false);
    }
  }, [accessToken, analysis, isBackendReady, isSavedInCloud]);

  useEffect(() => {
    void loadLinks();
  }, [loadLinks]);

  useEffect(() => {
    if (previewData) {
      setPreviewStale(true);
    }
  }, [
    selectedReqIds,
    selectedDelIds,
    selectedDecisionIds,
    includeEffortEstimates,
    reviewInstructions,
    activeCloudVersion,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeLinksCount = useMemo(
    () =>
      reviewLinks.filter(
        (l) =>
          l.effective_status !== "revoked" && l.effective_status !== "expired"
      ).length,
    [reviewLinks]
  );

  if (!analysis) return null;

  const ensureCloudSynced = async (): Promise<boolean> => {
    if (cloudSyncStatus === "conflict") {
      setPanelError(
        "Your latest project edits could not be synchronized because of a cloud version conflict. Resolve the sync conflict above before previewing or issuing a review link."
      );
      return false;
    }
    if (
      cloudSyncStatus === "pending" ||
      cloudSyncStatus === "offline" ||
      cloudSyncStatus === "error" ||
      cloudSyncStatus === "saving"
    ) {
      const saved = await saveCurrentProjectToCloud();
      if (!saved) {
        setPanelError(
          "Your latest project edits could not be synchronized to cloud storage. Retry saving before previewing or creating a review link."
        );
        return false;
      }
    }
    return true;
  };

  const handleSaveCloudNow = async () => {
    setSavingToCloudFirst(true);
    setPanelError(null);
    try {
      await saveCurrentProjectToCloud();
    } finally {
      setSavingToCloudFirst(false);
    }
  };

  const handleLoadClientPreview = async (forceOpen = false) => {
    if (!accessToken || !isSavedInCloud || !isBackendReady || loadingPreview || isCreating) return;
    if (showClientSnapshotPreview && !previewStale && !forceOpen) {
      setShowClientSnapshotPreview(false);
      return;
    }
    setLoadingPreview(true);
    setPanelError(null);
    try {
      if (!(await ensureCloudSynced())) {
        return;
      }
      const res = await previewProjectReviewLink(
        accessToken,
        analysis.analysis_id,
        {
          expires_in_days: expiresInDays,
          review_instructions: reviewInstructions.trim(),
          included_requirement_ids: selectedReqIds,
          included_deliverable_ids: selectedDelIds,
          included_decision_ids: selectedDecisionIds,
          include_effort_estimates: includeEffortEstimates,
        }
      );
      setPreviewData(res);
      setPreviewStale(false);
      setShowClientSnapshotPreview(true);
    } catch (err) {
      setPanelError(
        err instanceof ApiError
          ? err.message
          : "Unable to load client snapshot preview."
      );
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleIssueLink = async (revokeExistingActive: boolean) => {
    if (!accessToken || !isSavedInCloud || !isBackendReady || isCreating || loadingPreview) return;
    setIsCreating(true);
    setPanelError(null);
    setActionNotice(null);
    try {
      if (!(await ensureCloudSynced())) {
        return;
      }
      const res = await createProjectReviewLink(
        accessToken,
        analysis.analysis_id,
        {
          expires_in_days: expiresInDays,
          review_instructions: reviewInstructions.trim(),
          included_requirement_ids: selectedReqIds,
          included_deliverable_ids: selectedDelIds,
          included_decision_ids: selectedDecisionIds,
          include_effort_estimates: includeEffortEstimates,
          revoke_existing_active: revokeExistingActive,
        }
      );
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const fullShareUrl = `${origin}${res.share_fragment_path}`;
      setNewlyIssuedShareUrl(fullShareUrl);
      setActionNotice(
        revokeExistingActive
          ? "Issued replacement review link and revoked prior active links."
          : "Client review link issued. Copy and share it now — the raw link will not be shown again."
      );
      await loadLinks();
    } catch (err) {
      setPanelError(
        err instanceof ApiError
          ? err.message
          : "Failed to generate client review link."
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleRevoke = async (reviewId: string) => {
    if (!accessToken || !isBackendReady) return;
    setRevokingId(reviewId);
    setPanelError(null);
    setActionNotice(null);
    try {
      await revokeProjectReviewLink(accessToken, analysis.analysis_id, reviewId);
      setActionNotice("Review link revoked immediately.");
      await loadLinks();
    } catch (err) {
      setPanelError(
        err instanceof ApiError ? err.message : "Failed to revoke review link."
      );
    } finally {
      setRevokingId(null);
    }
  };

  const handleApplyResponseToDecision = async (
    link: OwnerReviewLinkRecord,
    resp: ClientReviewResponseItem
  ) => {
    if (
      !accessToken ||
      !isBackendReady ||
      resp.target_item_type !== "decision" ||
      !resp.target_item_id ||
      !resp.comment.trim()
    ) {
      return;
    }
    setApplyingResponseId(resp.id);
    setPanelError(null);
    setActionNotice(null);
    try {
      const applyRes = await applyClientReviewResponseToDecision({
        decisionId: resp.target_item_id,
        clientResponseText: resp.comment,
        snapshotHash: link.snapshot_hash,
        responseId: resp.id,
      });
      if (!applyRes.ok) {
        setPanelError(
          applyRes.error ?? "Unable to apply client response to Decision Ledger."
        );
        return;
      }
      await markReviewResponseApplied(
        accessToken,
        analysis.analysis_id,
        link.id,
        resp.id
      );
      setActionNotice(
        `Recorded client confirmation into Decision Ledger (${resp.target_item_id}) with snapshot provenance #${link.snapshot_hash.slice(0, 8)}.`
      );
      await loadLinks();
    } catch (err) {
      setPanelError(
        err instanceof ApiError
          ? err.message
          : "Failed to record response into Decision Ledger."
      );
    } finally {
      setApplyingResponseId(null);
    }
  };

  const toggleSelection = (
    list: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    id: string
  ) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  return (
    <Card
      className="mb-6 border-indigo-200 bg-white print:hidden"
      data-testid="client-review-share-panel"
    >
      <CardHeader className="border-b border-slate-100 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-indigo-600" />
              <span>Share for Client Review</span>
            </CardTitle>
            <p className="text-xs text-slate-600">
              Generate a read-scoped link to share an allowlisted snapshot of{" "}
              <strong>{projectTitle || analysis.project_type}</strong> without
              requiring client login.
            </p>
          </div>
          {onClose && (
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4 text-xs sm:text-sm">
        {!isAuthenticatedCloudOwner ? (
          <Alert variant="warning" data-testid="review-share-auth-required">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                <strong>Local-only session:</strong> Client review links require
                an authenticated cloud project so responses can be stored and
                retrieved across devices. Local projects cannot issue review
                links.
              </span>
              <Link
                href="/login?redirectTo=/brief"
                className="font-semibold text-indigo-700 underline"
              >
                Sign in to save &amp; share
              </Link>
            </div>
          </Alert>
        ) : !isSavedInCloud ? (
          <Alert variant="warning" data-testid="review-share-cloud-required">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                Save this project to your authenticated cloud workspace before
                issuing a client review link.
              </span>
              <Button
                type="button"
                size="sm"
                disabled={!isBackendReady || savingToCloudFirst}
                onClick={() => void handleSaveCloudNow()}
              >
                {savingToCloudFirst ? "Saving..." : "Save to Cloud Now"}
              </Button>
            </div>
          </Alert>
        ) : (
          <>
            {panelError && (
              <Alert variant="error">
                <div className="flex items-start gap-2 text-xs">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{panelError}</span>
                </div>
              </Alert>
            )}

            {actionNotice && (
              <Alert variant="info" data-testid="review-share-notice">
                <div className="flex items-start gap-2 text-xs">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                  <span>{actionNotice}</span>
                </div>
              </Alert>
            )}

            {newlyIssuedShareUrl && (
              <div
                data-testid="newly-issued-review-link-box"
                className="space-y-2 rounded-lg border border-emerald-300 bg-emerald-50/70 p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-emerald-950">
                    One-Time Client Review Link Ready
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid="copy-review-link-btn"
                      onClick={() =>
                        void copyText(newlyIssuedShareUrl, "client-review-url")
                      }
                      className="gap-1.5 bg-white"
                    >
                      {copiedKey === "client-review-url" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {copiedKey === "client-review-url"
                          ? "Copied"
                          : "Copy Link"}
                      </span>
                    </Button>
                    <a
                      href={newlyIssuedShareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <span>Open Preview</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
                <p className="break-all rounded bg-white/90 px-2 py-1.5 font-mono text-[11px] text-slate-800">
                  {newlyIssuedShareUrl}
                </p>
                <p className="text-[11px] text-emerald-900">
                  Security note: only the SHA-256 hash is stored in the database.
                  If you misplace this link later, revoke it and issue a
                  replacement.
                </p>
              </div>
            )}

            {/* Shared Snapshot Preview & Link Controls */}
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900">
                    Snapshot Preview (Cloud v{activeCloudVersion})
                  </p>
                  <p className="text-slate-600">
                    Includes {selectedReqIds.length} requirement(s),{" "}
                    {selectedDelIds.length} deliverable(s), and{" "}
                    {selectedDecisionIds.length} decision(s). Excluded: risk
                    analysis, contradictions, vague terms, internal notes, AI
                    suggestions, history, re-approval flags, traceability
                    graphs, and owner metadata.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    data-testid="preview-client-snapshot-btn"
                    disabled={loadingPreview || !isBackendReady}
                    onClick={() => void handleLoadClientPreview(false)}
                    className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline disabled:opacity-50"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>
                      {loadingPreview
                        ? "Loading Preview..."
                        : showClientSnapshotPreview
                        ? previewStale
                          ? "Refresh Client Preview"
                          : "Hide Client Preview"
                        : "Preview Client View"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPreviewCustomization((v) => !v)}
                    className="font-semibold text-indigo-700 hover:underline"
                  >
                    {showPreviewCustomization
                      ? "Hide snapshot options"
                      : "Select shared items"}
                  </button>
                </div>
              </div>

              {showPreviewCustomization && (
                <div className="space-y-3 border-t border-slate-200 pt-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="review-expiry-select"
                        className="mb-1 block font-semibold text-slate-700"
                      >
                        Link Expiration
                      </label>
                      <select
                        id="review-expiry-select"
                        value={expiresInDays}
                        onChange={(e) =>
                          setExpiresInDays(Number(e.target.value))
                        }
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value={7}>7 days</option>
                        <option value={14}>14 days (Default)</option>
                        <option value={30}>30 days</option>
                      </select>
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={includeEffortEstimates}
                          onChange={(e) =>
                            setIncludeEffortEstimates(e.target.checked)
                          }
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                        />
                        <span>Include deliverable hour estimates (optional)</span>
                      </label>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="review-instructions-input"
                      className="mb-1 block font-semibold text-slate-700"
                    >
                      Client Review Instructions (Optional)
                    </label>
                    <Textarea
                      id="review-instructions-input"
                      rows={2}
                      value={reviewInstructions}
                      onChange={(e) => setReviewInstructions(e.target.value)}
                      placeholder="e.g., Please review confirmed checkout scope and leave your response on DEC-001."
                    />
                  </div>

                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="rounded border border-slate-200 bg-white p-2.5">
                      <p className="mb-1.5 font-semibold text-slate-700">
                        Requirements ({selectedReqIds.length}/
                        {analysis.requirements.length})
                      </p>
                      <div className="max-h-28 space-y-1 overflow-y-auto">
                        {analysis.requirements.map((r) => (
                          <label
                            key={r.id}
                            className="flex cursor-pointer items-start gap-1.5"
                          >
                            <input
                              type="checkbox"
                              checked={selectedReqIds.includes(r.id)}
                              onChange={() =>
                                toggleSelection(
                                  selectedReqIds,
                                  setSelectedReqIds,
                                  r.id
                                )
                              }
                            />
                            <span className="truncate">
                              {r.id}: {r.title}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="rounded border border-slate-200 bg-white p-2.5">
                      <p className="mb-1.5 font-semibold text-slate-700">
                        Deliverables ({selectedDelIds.length}/{checklist.length})
                      </p>
                      <div className="max-h-28 space-y-1 overflow-y-auto">
                        {checklist.map((d) => (
                          <label
                            key={d.id}
                            className="flex cursor-pointer items-start gap-1.5"
                          >
                            <input
                              type="checkbox"
                              checked={selectedDelIds.includes(d.id)}
                              onChange={() =>
                                toggleSelection(
                                  selectedDelIds,
                                  setSelectedDelIds,
                                  d.id
                                )
                              }
                            />
                            <span className="truncate">{d.title}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="rounded border border-slate-200 bg-white p-2.5">
                      <p className="mb-1.5 font-semibold text-slate-700">
                        Decisions ({selectedDecisionIds.length}/
                        {decisionLedger.length})
                      </p>
                      <div className="max-h-28 space-y-1 overflow-y-auto">
                        {decisionLedger.map((dec) => (
                          <label
                            key={dec.id}
                            className="flex cursor-pointer items-start gap-1.5"
                          >
                            <input
                              type="checkbox"
                              checked={selectedDecisionIds.includes(dec.id)}
                              onChange={() =>
                                toggleSelection(
                                  selectedDecisionIds,
                                  setSelectedDecisionIds,
                                  dec.id
                                )
                              }
                            />
                            <span className="truncate">
                              {dec.id}: {dec.title}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  data-testid="create-review-link-btn"
                  disabled={isCreating || !isBackendReady}
                  onClick={() => void handleIssueLink(false)}
                  className="gap-1.5"
                >
                  {isCreating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isCreating
                      ? "Generating Link..."
                      : `Create Review Link (${expiresInDays}-day expiry)`}
                  </span>
                </Button>

                {activeLinksCount > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="replace-review-link-btn"
                    disabled={isCreating || !isBackendReady}
                    onClick={() => void handleIssueLink(true)}
                  >
                    Issue Replacement Link &amp; Revoke Prior
                  </Button>
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void loadLinks()}
                  disabled={loadingLinks || !isBackendReady}
                  className="ml-auto gap-1 text-slate-600"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${loadingLinks ? "animate-spin" : ""}`}
                  />
                  <span>Refresh Status</span>
                </Button>
              </div>
            </div>

            {showClientSnapshotPreview && previewData && (
              <div
                data-testid="owner-client-snapshot-preview"
                className="space-y-3 rounded-lg border border-indigo-200 bg-slate-50 p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                  <div>
                    <p className="font-semibold text-slate-900">
                      Exact Client View Preview —{" "}
                      {previewData.snapshot_payload.project_title}
                    </p>
                    <p className="text-slate-600">
                      Snapshot v{previewData.snapshot_version} · #
                      {previewData.snapshot_hash.slice(0, 8)} · Built by the
                      same server allowlist used for public links (
                      {previewData.snapshot_payload.requirements.length}{" "}
                      requirement(s),{" "}
                      {previewData.snapshot_payload.deliverables.length}{" "}
                      deliverable(s),{" "}
                      {previewData.snapshot_payload.decisions_for_review.length}{" "}
                      decision(s)).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {previewStale && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={loadingPreview || !isBackendReady}
                        onClick={() => void handleLoadClientPreview(true)}
                      >
                        Refresh Preview
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowClientSnapshotPreview(false)}
                    >
                      Close Preview
                    </Button>
                  </div>
                </div>

                {previewStale && (
                  <Alert variant="warning" className="text-xs">
                    Selection or project edits changed since this preview loaded.
                    Click Refresh Preview to sync before creating the link.
                  </Alert>
                )}

                <ScopeSnapshotDocument
                  snapshot={previewData.snapshot_payload}
                  snapshotVersion={previewData.snapshot_version}
                  headingLevel="h3"
                />
              </div>
            )}

            {/* Persisted Review Links & Client Feedback */}
            <div className="space-y-2.5" data-testid="owner-review-links-list">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Issued Review Links &amp; Client Feedback ({reviewLinks.length})
              </h4>

              {loadingLinks && reviewLinks.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Loading review links...
                </p>
              ) : reviewLinks.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  No client review links have been created for this cloud
                  project yet.
                </p>
              ) : (
                reviewLinks.map((link) => {
                  const badge = statusBadgeMeta(link.effective_status);
                  const canRevoke =
                    link.effective_status !== "revoked" &&
                    link.effective_status !== "expired";
                  return (
                    <div
                      key={link.id}
                      data-testid={`owner-review-card-${link.id}`}
                      className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                          <span className="font-mono text-slate-700">
                            Snapshot v{link.snapshot_version} · #
                            {link.snapshot_hash.slice(0, 8)}
                          </span>
                          {!link.snapshot_is_latest && (
                            <Badge
                              variant="unclear"
                              data-testid={`outdated-snapshot-badge-${link.id}`}
                            >
                              Outdated Snapshot (Project now v
                              {activeCloudVersion})
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            Created {formatShortDate(link.created_at)} · Expires{" "}
                            {formatShortDate(link.expires_at)}
                          </span>
                          {canRevoke && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={
                                revokingId === link.id || !isBackendReady
                              }
                              onClick={() => void handleRevoke(link.id)}
                              className="h-7 gap-1 px-2 text-xs text-red-700 hover:text-red-800"
                            >
                              <ShieldOff className="h-3 w-3" />
                              <span>
                                {revokingId === link.id ? "Revoking..." : "Revoke"}
                              </span>
                            </Button>
                          )}
                        </div>
                      </div>

                      {link.responses.length === 0 ? (
                        <p className="text-slate-500">
                          Awaiting client review response.
                        </p>
                      ) : (
                        <ul className="space-y-2 border-t border-slate-100 pt-2.5">
                          {link.responses.map((resp) => (
                            <li
                              key={resp.id}
                              className="rounded-md border border-slate-100 bg-slate-50/80 px-3 py-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-slate-900">
                                    {resp.response_type === "approve_scope"
                                      ? "Approved Scope"
                                      : resp.response_type === "request_changes"
                                      ? "Requested Changes"
                                      : "Client Comment"}
                                  </span>
                                  {resp.client_display_name && (
                                    <span className="text-slate-600">
                                      by {resp.client_display_name}
                                    </span>
                                  )}
                                  {resp.target_item_id && (
                                    <Badge variant="neutral">
                                      {resp.target_item_type}:{" "}
                                      {resp.target_item_id}
                                    </Badge>
                                  )}
                                </div>
                                <span className="text-[11px] text-slate-500">
                                  {new Date(resp.created_at).toLocaleString()}
                                </span>
                              </div>
                              {resp.comment && (
                                <p className="mt-1 text-slate-700">
                                  {resp.comment}
                                </p>
                              )}
                              {resp.target_item_type === "decision" &&
                                resp.target_item_id &&
                                resp.comment.trim() && (
                                  <div className="mt-2 flex items-center gap-2">
                                    {resp.applied_to_ledger ? (
                                      <Badge variant="confirmed">
                                        Applied to Decision Ledger
                                      </Badge>
                                    ) : (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={
                                          applyingResponseId === resp.id ||
                                          !isBackendReady
                                        }
                                        onClick={() =>
                                          void handleApplyResponseToDecision(
                                            link,
                                            resp
                                          )
                                        }
                                        className="h-7 px-2 text-xs"
                                      >
                                        {applyingResponseId === resp.id
                                          ? "Applying..."
                                          : `Record into Decision Ledger (${resp.target_item_id})`}
                                      </Button>
                                    )}
                                  </div>
                                )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {isSavedInCloud && accessToken && (
              <ClientFeedbackIntelligencePanel
                projectId={analysis.analysis_id}
                accessToken={accessToken}
                isBackendReady={isBackendReady}
                turnstileEnabled={Boolean(backendHealth?.turnstile_enabled)}
                reviewLinks={reviewLinks}
                loadingLinks={loadingLinks}
                projectVersion={activeCloudVersion}
              />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
