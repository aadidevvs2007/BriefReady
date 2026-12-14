"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck2,
  Lock,
  MessageSquare,
  Send,
  ShieldAlert,
} from "lucide-react";
import { useOptionalAnalysis } from "@/contexts/AnalysisContext";
import {
  ApiError,
  inspectPublicClientReview,
  submitPublicClientReview,
} from "@/lib/api";
import { TurnstileWidget } from "@/components/intake/TurnstileWidget";
import { ScopeSnapshotDocument } from "@/components/review/ScopeSnapshotDocument";
import { MaintenanceScreen } from "@/components/status/MaintenanceScreen";
import { isFrontendMaintenanceMode } from "@/lib/maintenance";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type {
  PublicClientReviewResponseItem,
  PublicReviewInspectResponse,
  ReviewLinkStoredStatus,
  ReviewResponseType,
  ReviewTargetType,
} from "@/types/analysis";

const REVIEW_SESSION_STORAGE_KEY = "briefready:review_session_token";
const REVIEW_TURNSTILE_ACTION = "briefready_review";

function parseFragmentToken(): string | null {
  if (typeof window === "undefined") return null;
  const rawHash = window.location.hash || "";
  if (rawHash && rawHash.length >= 2) {
    const clean = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
    let extracted: string | null = null;
    if (clean.includes("token=")) {
      const params = new URLSearchParams(clean);
      const val = params.get("token")?.trim();
      extracted = val && val.length >= 16 ? val : null;
    } else {
      const direct = clean.trim();
      extracted = direct.length >= 16 ? direct : null;
    }
    if (extracted) {
      try {
        window.sessionStorage.setItem(REVIEW_SESSION_STORAGE_KEY, extracted);
      } catch {
        // Session storage unavailable; keep token only in memory
      }
      // Remove capability token from address bar & browser history immediately after extraction
      try {
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}`
        );
      } catch {
        // Ignore history restriction in non-standard test hosts
      }
      return extracted;
    }
  }
  try {
    const saved = window.sessionStorage.getItem(REVIEW_SESSION_STORAGE_KEY)?.trim();
    return saved && saved.length >= 16 ? saved : null;
  } catch {
    return null;
  }
}

function makeSubmissionKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `sub_${crypto.randomUUID()}`;
  }
  return `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function formatReviewDate(iso: string): string {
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

function reviewLinkStatusMeta(status: ReviewLinkStoredStatus): {
  label: string;
  variant: "confirmed" | "unclear" | "missing";
} {
  switch (status) {
    case "approved":
      return { label: "Approved Snapshot", variant: "confirmed" };
    case "changes_requested":
      return { label: "Changes Requested", variant: "missing" };
    case "commented":
      return { label: "Commented", variant: "unclear" };
    default:
      return { label: "Awaiting Your Review", variant: "unclear" };
  }
}

export function ClientReviewPortal() {
  if (isFrontendMaintenanceMode()) {
    return <MaintenanceScreen />;
  }
  return <ClientReviewPortalContent />;
}

function ClientReviewPortalContent() {
  const analysisCtx = useOptionalAnalysis();
  const isBackendReady = analysisCtx ? analysisCtx.coreBackendReady : true;
  const turnstileEnabled = Boolean(
    analysisCtx?.backendHealth?.turnstile_enabled
  );
  const turnstileSiteKey =
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || "";
  const turnstileBlockedByMissingSiteKey =
    turnstileEnabled && !turnstileSiteKey;

  const [token, setToken] = useState<string | null>(null);
  const [tokenChecked, setTokenChecked] = useState(false);

  const [review, setReview] = useState<PublicReviewInspectResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [responseType, setResponseType] =
    useState<ReviewResponseType>("approve_scope");
  const [clientDisplayName, setClientDisplayName] = useState("");
  const [comment, setComment] = useState("");
  const [targetValue, setTargetValue] = useState<string>("overall:");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitReceipt, setSubmitReceipt] = useState<{
    duplicate: boolean;
    item: PublicClientReviewResponseItem;
  } | null>(null);

  // Hold one submissionKey per composed response attempt so retries do not create duplicates.
  const pendingSubmissionKeyRef = useRef<string | null>(null);
  const activeTokenRef = useRef<string | null>(null);
  const inspectSeqRef = useRef(0);
  const responseCardRef = useRef<HTMLDivElement | null>(null);
  const commentInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const readHash = () => {
      const nextToken = parseFragmentToken();
      if (nextToken !== activeTokenRef.current) {
        activeTokenRef.current = nextToken;
        inspectSeqRef.current += 1;
        setReview(null);
        setLoadError(null);
      }
      setToken(nextToken);
      setTokenChecked(true);
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  const loadReview = useCallback(async () => {
    if (!tokenChecked || !token || !isBackendReady) return;
    const reqSeq = ++inspectSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await inspectPublicClientReview(token);
      if (reqSeq !== inspectSeqRef.current) return;
      setReview(data);
    } catch (err) {
      if (reqSeq !== inspectSeqRef.current) return;
      if (err instanceof ApiError && err.status === 404) {
        try {
          window.sessionStorage.removeItem(REVIEW_SESSION_STORAGE_KEY);
        } catch {
          // Ignore storage error
        }
      }
      setReview(null);
      setLoadError(
        err instanceof ApiError
          ? err.message
          : "Unable to load this client review link right now."
      );
    } finally {
      if (reqSeq === inspectSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isBackendReady, token, tokenChecked]);

  useEffect(() => {
    void loadReview();
  }, [loadReview]);

  const targetOptions = useMemo(() => {
    if (!review) return [];
    const items: Array<{ value: string; label: string }> = [
      { value: "overall:", label: "Overall Project Snapshot" },
    ];
    for (const dec of review.snapshot_payload.decisions_for_review) {
      items.push({
        value: `decision:${dec.id}`,
        label: `Decision ${dec.id}: ${dec.title}`,
      });
    }
    for (const req of review.snapshot_payload.requirements) {
      items.push({
        value: `requirement:${req.id}`,
        label: `Requirement ${req.id}: ${req.title}`,
      });
    }
    for (const del of review.snapshot_payload.deliverables) {
      items.push({
        value: `deliverable:${del.id}`,
        label: `Deliverable ${del.id}: ${del.title}`,
      });
    }
    return items;
  }, [review]);

  // Reset idempotency key only when the user meaningfully changes their submission payload
  useEffect(() => {
    pendingSubmissionKeyRef.current = null;
  }, [responseType, comment, targetValue, clientDisplayName]);

  const handleQuickTarget = useCallback((value: string) => {
    setTargetValue(value);
    setResponseType((prev) =>
      prev === "approve_scope" ? "comment" : prev
    );
    responseCardRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
    window.setTimeout(() => {
      commentInputRef.current?.focus();
    }, 150);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !review || submitting || !isBackendReady) return;
    setSubmitError(null);

    if (turnstileBlockedByMissingSiteKey) {
      setSubmitError(
        "Human verification is required before submitting feedback, but it is not configured on this page. Please contact the project owner."
      );
      return;
    }

    if (turnstileEnabled && turnstileSiteKey && !turnstileToken) {
      setSubmitError(
        "Please complete the human verification check before submitting."
      );
      return;
    }

    const trimmedComment = comment.trim();
    if (
      (responseType === "request_changes" || responseType === "comment") &&
      trimmedComment.length < 3
    ) {
      setSubmitError(
        responseType === "request_changes"
          ? "Please explain what changes are needed before submitting."
          : "Please enter a comment or question (at least 3 characters)."
      );
      return;
    }

    const [rawType, rawId] = targetValue.split(":", 2);
    const targetItemType = (rawType || "overall") as ReviewTargetType;
    const targetItemId = rawId ? rawId : null;

    if (!pendingSubmissionKeyRef.current) {
      pendingSubmissionKeyRef.current = makeSubmissionKey();
    }

    let attemptedNetworkSubmit = false;
    setSubmitting(true);
    try {
      attemptedNetworkSubmit = true;
      const res = await submitPublicClientReview({
        token,
        response_type: responseType,
        client_display_name: clientDisplayName.trim(),
        comment: trimmedComment,
        target_item_type: targetItemType,
        target_item_id: targetItemId,
        submission_key: pendingSubmissionKeyRef.current,
        turnstile_token: turnstileToken,
      });

      setSubmitReceipt({
        duplicate: res.duplicate,
        item: res.response,
      });
      setReview((prev) =>
        prev
          ? {
              ...prev,
              status: res.review_status,
              responses: prev.responses.some((r) => r.id === res.response.id)
                ? prev.responses
                : [...prev.responses, res.response],
            }
          : prev
      );
      if (responseType !== "approve_scope") {
        setComment("");
      }
      pendingSubmissionKeyRef.current = null;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        try {
          window.sessionStorage.removeItem(REVIEW_SESSION_STORAGE_KEY);
        } catch {
          // Ignore storage error
        }
        pendingSubmissionKeyRef.current = null;
      }
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : "Network error while saving your response. You can safely retry."
      );
    } finally {
      if (turnstileEnabled && attemptedNetworkSubmit) {
        setTurnstileToken(null);
        setTurnstileResetSignal((c) => c + 1);
      }
      setSubmitting(false);
    }
  };

  const reviewBadge = review ? reviewLinkStatusMeta(review.status) : null;
  const requiresVerificationCheck = turnstileEnabled && Boolean(turnstileSiteKey);
  const submitDisabled =
    submitting ||
    !isBackendReady ||
    turnstileBlockedByMissingSiteKey ||
    (requiresVerificationCheck && !turnstileToken);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Standalone minimal client header — never exposes owner workspace navigation */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <FileCheck2 className="h-4 w-4" />
            </div>
            <div>
              <span className="text-sm font-bold tracking-tight text-slate-900">
                BriefReady
              </span>
              <span className="ml-2 text-xs font-medium text-slate-500">
                Client Scope Review
              </span>
            </div>
          </div>
          {review && (
            <span className="font-mono text-xs text-slate-500">
              Snapshot v{review.snapshot_version} · #
              {review.snapshot_hash.slice(0, 8)}
            </span>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {!tokenChecked ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-slate-600">
              Preparing review session...
            </CardContent>
          </Card>
        ) : !token ? (
          <Card data-testid="review-unavailable-card">
            <CardContent className="space-y-3 py-10 text-center">
              <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
              <h1 className="text-lg font-semibold text-slate-900">
                Review Link Unavailable
              </h1>
              <p className="mx-auto max-w-md text-sm text-slate-600">
                This client review link is missing its access token or is no
                longer valid. Ask the project owner for an updated link.
              </p>
            </CardContent>
          </Card>
        ) : loading || (!isBackendReady && !loadError) || (token && !review && !loadError) ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-slate-600">
              Loading shared project snapshot...
            </CardContent>
          </Card>
        ) : loadError || !review ? (
          <Card data-testid="review-unavailable-card">
            <CardContent className="space-y-3 py-10 text-center">
              <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
              <h1 className="text-lg font-semibold text-slate-900">
                Review Link Unavailable
              </h1>
              <p className="mx-auto max-w-md text-sm text-slate-600">
                {loadError ||
                  "This client review link is invalid, expired, or has been revoked."}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6" data-testid="public-client-review-portal">
            {/* A. Review Header */}
            <section
              aria-labelledby="client-review-title"
              className="space-y-4 rounded-xl border border-slate-200 bg-white p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-indigo-700">
                    Project scope review
                  </span>
                  <Badge variant="neutral">
                    {review.snapshot_payload.project_type}
                  </Badge>
                  {reviewBadge && (
                    <Badge
                      variant={reviewBadge.variant}
                      data-testid="public-review-status-badge"
                    >
                      {reviewBadge.label}
                    </Badge>
                  )}
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                  <Clock className="h-3.5 w-3.5" />
                  Shared {formatReviewDate(review.created_at)} · Expires{" "}
                  {formatReviewDate(review.expires_at)}
                </span>
              </div>

              <div className="space-y-2">
                <h1
                  id="client-review-title"
                  className="text-2xl font-bold tracking-tight text-slate-950"
                >
                  {review.snapshot_payload.project_title}
                </h1>
                <p className="text-sm leading-relaxed text-slate-600">
                  Please review the proposed project scope prepared from{" "}
                  <span className="font-mono font-semibold text-slate-800">
                    Snapshot v{review.snapshot_version} (#
                    {review.snapshot_hash.slice(0, 8)})
                  </span>
                  . Review link status reflects feedback submitted on this link
                  only and is tracked separately from final approval of the full
                  project.
                </p>
              </div>

              {/* Client Trust & Security Notice */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600">
                <p className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <Lock className="h-3.5 w-3.5 text-slate-600" />
                  <span>Frozen Snapshot &amp; Private Link Notice</span>
                </p>
                <ul className="mt-1.5 list-disc space-y-1 pl-5">
                  <li>
                    You are reviewing a frozen snapshot (v
                    {review.snapshot_version}); comments and approvals apply
                    strictly to this version.
                  </li>
                  <li>
                    This private link is intended for the designated recipient
                    and should not be forwarded. Possession of the link grants
                    view and response access without independent identity
                    verification.
                  </li>
                  <li>
                    This is a scoping review record, not a legally verified
                    electronic signature or binding contract.
                  </li>
                </ul>
              </div>

              {!review.snapshot_is_latest && (
                <Alert
                  variant="warning"
                  data-testid="client-outdated-snapshot-alert"
                >
                  <div className="flex items-start gap-2 text-xs">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <span>
                      <strong>Newer revision exists:</strong> The project owner
                      made updates after this snapshot was shared. This page
                      displays frozen v{review.snapshot_version} (#
                      {review.snapshot_hash.slice(0, 8)}), not the latest
                      project scope; ask the owner for an updated link if you
                      need to review newer changes.
                    </span>
                  </div>
                </Alert>
              )}
            </section>

            {/* B–F. Shared Project Scope Document */}
            <ScopeSnapshotDocument
              snapshot={review.snapshot_payload}
              snapshotVersion={review.snapshot_version}
              onSelectTarget={handleQuickTarget}
            />

            {/* G. Client Response Area */}
            <div ref={responseCardRef}>
            <Card className="border-indigo-200">
              <CardHeader className="border-b border-slate-100 py-4">
                <CardTitle className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-indigo-600" />
                  <span>Submit Your Review Response</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 pt-4 text-sm">
                {submitReceipt && (
                  <Alert variant="info" data-testid="client-submit-receipt">
                    <div className="flex items-start gap-2 text-xs">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                      <div>
                        <p className="font-semibold text-emerald-950">
                          {submitReceipt.duplicate
                            ? "Response already recorded cleanly."
                            : "Thank you — your review response has been saved."}
                        </p>
                        <p className="mt-0.5 text-slate-700">
                          Receipt ID: {submitReceipt.item.id} · Snapshot #
                          {submitReceipt.item.snapshot_hash.slice(0, 8)}
                        </p>
                      </div>
                    </div>
                  </Alert>
                )}

                {submitError && (
                  <Alert variant="error" data-testid="client-submit-error">
                    <div className="flex items-start gap-2 text-xs">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{submitError}</span>
                    </div>
                  </Alert>
                )}

                {turnstileBlockedByMissingSiteKey && (
                  <Alert
                    variant="warning"
                    data-testid="review-turnstile-config-warning"
                  >
                    <div className="flex items-start gap-2 text-xs">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <span>
                        Human verification is required before sending feedback,
                        but verification is not configured on this page right
                        now. You can continue reading the full project scope
                        above; please ask the project owner to verify the site
                        configuration.
                      </span>
                    </div>
                  </Alert>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div
                    role="group"
                    aria-label="Review response action"
                    className="grid gap-2.5 sm:grid-cols-3"
                  >
                    {(
                      [
                        {
                          value: "approve_scope",
                          label: "Approve scope",
                          desc: `Confirms this frozen v${review.snapshot_version} snapshot as written`,
                        },
                        {
                          value: "request_changes",
                          label: "Request changes",
                          desc: "Flags adjustments needed before kickoff (note required)",
                        },
                        {
                          value: "comment",
                          label: "Leave a comment",
                          desc: "Asks a question or answers a specific item (note required)",
                        },
                      ] as const
                    ).map((opt) => {
                      const active = responseType === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          data-testid={`review-choice-${opt.value}`}
                          onClick={() => setResponseType(opt.value)}
                          className={`rounded-lg border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
                            active
                              ? "border-indigo-600 bg-indigo-50/70"
                              : "border-slate-200 bg-white hover:bg-slate-50"
                          }`}
                        >
                          <p className="text-xs font-semibold text-slate-900">
                            {opt.label}
                          </p>
                          <p className="mt-1 text-xs leading-snug text-slate-600">
                            {opt.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="client-display-name"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        Your Name or Role (Optional)
                      </label>
                      <input
                        id="client-display-name"
                        type="text"
                        maxLength={100}
                        value={clientDisplayName}
                        onChange={(e) => setClientDisplayName(e.target.value)}
                        placeholder="e.g., Priya Nair (Project Sponsor)"
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="client-target-item"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        Related Scope Item (Optional)
                      </label>
                      <select
                        id="client-target-item"
                        value={targetValue}
                        onChange={(e) => setTargetValue(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      >
                        {targetOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="client-review-comment"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      {responseType === "approve_scope"
                        ? "Optional Approval Note"
                        : responseType === "request_changes"
                        ? "Requested Changes Explanation (Required)"
                        : "Comment or Question (Required)"}
                    </label>
                    <Textarea
                      ref={commentInputRef}
                      id="client-review-comment"
                      rows={3}
                      maxLength={4000}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder={
                        responseType === "approve_scope"
                          ? "Optional note confirming this scope snapshot..."
                          : "Describe your feedback, requested scope adjustment, or answer clearly..."
                      }
                    />
                  </div>

                  {turnstileEnabled && turnstileSiteKey && (
                    <div className="space-y-1.5">
                      <TurnstileWidget
                        siteKey={turnstileSiteKey}
                        action={REVIEW_TURNSTILE_ACTION}
                        resetSignal={turnstileResetSignal}
                        onTokenChange={setTurnstileToken}
                      />
                      {!turnstileToken && (
                        <p className="text-xs text-slate-600">
                          Complete the verification check above to enable
                          submission.
                        </p>
                      )}
                    </div>
                  )}

                  <Button
                    type="submit"
                    data-testid="submit-client-review-btn"
                    disabled={submitDisabled}
                    className="gap-2"
                  >
                    <Send className="h-4 w-4" />
                    <span>
                      {submitting
                        ? "Submitting Response..."
                        : responseType === "approve_scope"
                        ? "Approve Scope"
                        : responseType === "request_changes"
                        ? "Request Changes"
                        : "Leave Comment"}
                    </span>
                  </Button>
                </form>
              </CardContent>
            </Card>
            </div>

            {/* Recorded Feedback History on This Link */}
            {review.responses.length > 0 && (
              <Card data-testid="public-review-response-history">
                <CardHeader className="py-4">
                  <CardTitle className="text-sm">
                    Recorded Review Activity ({review.responses.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {review.responses.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {item.response_type === "approve_scope"
                              ? "Approved Scope"
                              : item.response_type === "request_changes"
                              ? "Requested Changes"
                              : "Comment"}
                          </span>
                          {item.client_display_name && (
                            <span className="text-slate-600">
                              by {item.client_display_name}
                            </span>
                          )}
                          {item.target_item_id && (
                            <Badge variant="neutral">
                              {item.target_item_type}: {item.target_item_id}
                            </Badge>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {new Date(item.created_at).toLocaleString()}
                        </span>
                      </div>
                      {item.comment && (
                        <p className="mt-1.5 whitespace-pre-wrap text-slate-700">
                          {item.comment}
                        </p>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
