"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck2,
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
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type {
  PublicClientReviewResponseItem,
  PublicReviewInspectResponse,
  ReviewResponseType,
  ReviewTargetType,
} from "@/types/analysis";

const REVIEW_SESSION_STORAGE_KEY = "briefready:review_session_token";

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

export function ClientReviewPortal() {
  const analysisCtx = useOptionalAnalysis();
  const isBackendReady = (analysisCtx?.connectionState ?? "ready") === "ready";
  const turnstileEnabled = Boolean(
    analysisCtx?.backendHealth?.turnstile_enabled
  );
  const turnstileSiteKey =
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || "";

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

  useEffect(() => {
    const readHash = () => {
      setToken(parseFragmentToken());
      setTokenChecked(true);
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  const loadReview = useCallback(async () => {
    if (!tokenChecked || !token || !isBackendReady) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await inspectPublicClientReview(token);
      setReview(data);
    } catch (err) {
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
      setLoading(false);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !review || submitting || !isBackendReady) return;
    setSubmitError(null);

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

    if (turnstileEnabled && turnstileSiteKey && !turnstileToken) {
      setSubmitError(
        "Please complete the human verification check before submitting."
      );
      return;
    }

    const [rawType, rawId] = targetValue.split(":", 2);
    const targetItemType = (rawType || "overall") as ReviewTargetType;
    const targetItemId = rawId ? rawId : null;

    if (!pendingSubmissionKeyRef.current) {
      pendingSubmissionKeyRef.current = makeSubmissionKey();
    }

    setSubmitting(true);
    try {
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
      if (turnstileEnabled) {
        setTurnstileToken(null);
        setTurnstileResetSignal((c) => c + 1);
      }
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Standalone minimal client header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3.5 sm:px-6">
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
        ) : loading ? (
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
            {/* Project Snapshot Header */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="neutral">
                    {review.snapshot_payload.project_type}
                  </Badge>
                  <Badge
                    variant={
                      review.status === "approved"
                        ? "confirmed"
                        : review.status === "changes_requested"
                        ? "missing"
                        : "unclear"
                    }
                    data-testid="public-review-status-badge"
                  >
                    {review.status === "approved"
                      ? "Approved"
                      : review.status === "changes_requested"
                      ? "Changes Requested"
                      : review.status === "commented"
                      ? "Commented"
                      : "Awaiting Your Review"}
                  </Badge>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                  <Clock className="h-3.5 w-3.5" />
                  Expires{" "}
                  {new Date(review.expires_at).toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  })}
                </span>
              </div>

              <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                {review.snapshot_payload.project_title}
              </h1>

              <p className="text-sm leading-relaxed text-slate-600">
                You are reviewing snapshot{" "}
                <span className="font-mono font-semibold text-slate-800">
                  v{review.snapshot_version} (#
                  {review.snapshot_hash.slice(0, 8)})
                </span>
                . Submitting feedback records your response on this exact
                snapshot for the project team — this is a recorded review
                workflow and does not serve as a legally binding electronic
                signature or contract.
              </p>

              {review.snapshot_payload.review_instructions && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 text-xs text-indigo-950">
                  <strong className="font-semibold">Owner Note: </strong>
                  {review.snapshot_payload.review_instructions}
                </div>
              )}

              {!review.snapshot_is_latest && (
                <Alert variant="warning" data-testid="client-outdated-snapshot-alert">
                  <div className="flex items-start gap-2 text-xs">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <span>
                      <strong>Newer revision exists:</strong> The project owner
                      made updates after this snapshot was shared. Any approval
                      or comments submitted here apply strictly to this v
                      {review.snapshot_version} snapshot (#
                      {review.snapshot_hash.slice(0, 8)}).
                    </span>
                  </div>
                </Alert>
              )}
            </div>

            {/* Project Overview & Objectives */}
            <Card>
              <CardHeader className="py-4">
                <CardTitle>1. Project Overview</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm leading-relaxed text-slate-700">
                <p>{review.snapshot_payload.project_overview}</p>
                {review.snapshot_payload.project_objectives.length > 0 && (
                  <div className="pt-1">
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Project Objectives
                    </p>
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                      {review.snapshot_payload.project_objectives.map((obj, idx) => (
                        <li key={idx}>{obj}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Shared Requirements */}
            <Card>
              <CardHeader className="py-4">
                <CardTitle>
                  2. Shared Scope &amp; Requirements (
                  {review.snapshot_payload.requirements.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {review.snapshot_payload.requirements.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No individual requirements selected for this review package.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {review.snapshot_payload.requirements.map((req) => (
                      <div
                        key={req.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            <span className="mr-1.5 font-mono text-xs text-slate-500">
                              {req.id}
                            </span>
                            {req.title}
                          </span>
                          <Badge
                            variant={
                              req.status === "CONFIRMED"
                                ? "confirmed"
                                : req.status === "MISSING"
                                ? "missing"
                                : "unclear"
                            }
                          >
                            {req.status}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-slate-700">
                          {req.description}
                        </p>
                        {req.evidence_quote && (
                          <p className="mt-1.5 border-l-2 border-indigo-300 pl-2 text-xs italic text-slate-600">
                            &ldquo;{req.evidence_quote}&rdquo;
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Shared Deliverables */}
            <Card>
              <CardHeader className="py-4">
                <CardTitle>
                  3. Shared Deliverables (
                  {review.snapshot_payload.deliverables.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {review.snapshot_payload.deliverables.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No deliverables included in this review snapshot.
                  </p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {review.snapshot_payload.deliverables.map((del) => (
                      <li
                        key={del.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3.5 py-2.5"
                      >
                        <div>
                          <span className="mr-1.5 font-mono text-xs text-slate-500">
                            {del.id}
                          </span>
                          <span className="font-medium text-slate-900">
                            {del.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {typeof del.estimated_hours === "number" && (
                            <span className="text-xs text-slate-600">
                              {del.estimated_hours} est. hrs
                            </span>
                          )}
                          <Badge
                            variant={del.confirmed ? "confirmed" : "unclear"}
                          >
                            {del.status_label}
                          </Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {/* Decisions for Client Input */}
            {review.snapshot_payload.decisions_for_review.length > 0 && (
              <Card>
                <CardHeader className="py-4">
                  <CardTitle>
                    4. Decisions Requiring Confirmation (
                    {review.snapshot_payload.decisions_for_review.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {review.snapshot_payload.decisions_for_review.map((dec) => (
                    <div
                      key={dec.id}
                      className="rounded-lg border border-slate-200 p-3.5 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          <span className="mr-1.5 font-mono text-xs text-slate-500">
                            {dec.id}
                          </span>
                          {dec.title}
                        </span>
                        <Badge
                          variant={
                            dec.status === "Confirmed" ? "confirmed" : "unclear"
                          }
                        >
                          {dec.status}
                        </Badge>
                      </div>
                      {dec.clarification_question && (
                        <p className="mt-1 text-xs text-slate-700">
                          <strong>Question:</strong> {dec.clarification_question}
                        </p>
                      )}
                      {dec.client_response && (
                        <p className="mt-1 text-xs text-emerald-900">
                          <strong>Recorded Response:</strong>{" "}
                          {dec.client_response}
                        </p>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* Client Response Form */}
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

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="grid gap-2 sm:grid-cols-3">
                    {(
                      [
                        {
                          value: "approve_scope",
                          label: "Approve Scope",
                          desc: `Confirms exact v${review.snapshot_version} snapshot`,
                        },
                        {
                          value: "request_changes",
                          label: "Request Changes",
                          desc: "Requires written explanation",
                        },
                        {
                          value: "comment",
                          label: "Comment / Question",
                          desc: "General or item feedback",
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        data-testid={`review-choice-${opt.value}`}
                        onClick={() => setResponseType(opt.value)}
                        className={`rounded-lg border p-3 text-left transition-colors ${
                          responseType === opt.value
                            ? "border-indigo-600 bg-indigo-50/70"
                            : "border-slate-200 bg-white hover:bg-slate-50"
                        }`}
                      >
                        <p className="text-xs font-semibold text-slate-900">
                          {opt.label}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          {opt.desc}
                        </p>
                      </button>
                    ))}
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
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="client-target-item"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        Related Item (Optional)
                      </label>
                      <select
                        id="client-target-item"
                        value={targetValue}
                        onChange={(e) => setTargetValue(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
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
                    <TurnstileWidget
                      siteKey={turnstileSiteKey}
                      resetSignal={turnstileResetSignal}
                      onTokenChange={setTurnstileToken}
                    />
                  )}

                  <Button
                    type="submit"
                    data-testid="submit-client-review-btn"
                    disabled={submitting || !isBackendReady}
                    className="gap-2"
                  >
                    <Send className="h-4 w-4" />
                    <span>
                      {submitting
                        ? "Submitting Response..."
                        : responseType === "approve_scope"
                        ? "Submit Scope Approval"
                        : responseType === "request_changes"
                        ? "Submit Change Request"
                        : "Submit Comment"}
                    </span>
                  </Button>
                </form>
              </CardContent>
            </Card>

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
                        <span className="text-slate-500">
                          {new Date(item.created_at).toLocaleString()}
                        </span>
                      </div>
                      {item.comment && (
                        <p className="mt-1 text-slate-700">{item.comment}</p>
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
