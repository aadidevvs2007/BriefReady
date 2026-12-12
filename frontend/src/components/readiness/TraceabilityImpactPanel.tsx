"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  GitBranch,
  History,
  Link2,
  Plus,
  Trash2,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { simulateScopeChange } from "@/lib/traceability";
import type {
  ClassificationStatus,
  ScopeChangeImpactPreview,
  TraceabilityEdgeOrigin,
  UserTraceabilityLink,
} from "@/types/analysis";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

type PanelTab = "traceability" | "simulator" | "history";

function originBadge(origin: TraceabilityEdgeOrigin) {
  if (origin === "explicit") {
    return <Badge variant="confirmed">Explicit</Badge>;
  }
  if (origin === "user_approved") {
    return <Badge variant="indigo">User Approved</Badge>;
  }
  return <Badge variant="unclear">Unapproved Suggestion</Badge>;
}

export function TraceabilityImpactPanel() {
  const {
    analysis,
    editableBrief,
    decisionLedger,
    checklist,
    readinessAssessment,
    traceabilityLinks,
    traceabilityGraph,
    scopeChangeHistory,
    addUserTraceabilityLink,
    removeUserTraceabilityLink,
    applyScopeChange,
    setSelectedDecisionId,
    connectionState,
  } = useAnalysis();

  const [activeTab, setActiveTab] = useState<PanelTab>("traceability");
  const [selectedReqId, setSelectedReqId] = useState<string>("");

  // Optional user-approved traceability link drawer state
  const [showAddLink, setShowAddLink] = useState(false);
  const [linkTargetType, setLinkTargetType] =
    useState<UserTraceabilityLink["targetType"]>("deliverable");
  const [linkTargetId, setLinkTargetId] = useState("");
  const [linkRationale, setLinkRationale] = useState("");

  // Scope change simulator form state (draft-only until explicitly applied)
  const [simTitle, setSimTitle] = useState("");
  const [simDescription, setSimDescription] = useState("");
  const [simStatus, setSimStatus] = useState<ClassificationStatus>("UNCLEAR");
  const [simSummary, setSimSummary] = useState("");
  const [preview, setPreview] = useState<ScopeChangeImpactPreview | null>(null);
  const [confirmApplyChecked, setConfirmApplyChecked] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [applyNotice, setApplyNotice] = useState<string | null>(null);

  const requirements = analysis?.requirements ?? [];
  const activeReqId = useMemo(() => {
    if (selectedReqId && requirements.some((r) => r.id === selectedReqId)) {
      return selectedReqId;
    }
    return requirements[0]?.id ?? "";
  }, [requirements, selectedReqId]);

  const activeReq = useMemo(
    () => requirements.find((r) => r.id === activeReqId) ?? null,
    [requirements, activeReqId]
  );

  // Sync simulator draft when switching selected requirement while no active preview
  useEffect(() => {
    if (!activeReq) return;
    setSimTitle(activeReq.title);
    setSimDescription(activeReq.description);
    setSimStatus("UNCLEAR");
    setSimSummary("");
    setPreview(null);
    setConfirmApplyChecked(false);
  }, [activeReqId, activeReq?.title, activeReq?.description]);

  // Default target option when switching linkTargetType
  const availableTargets = useMemo(() => {
    if (!analysis) return [];
    if (linkTargetType === "deliverable") {
      return checklist.map((d) => ({ id: d.id, label: `${d.id}: ${d.title}` }));
    }
    if (linkTargetType === "decision") {
      return decisionLedger.map((d) => ({
        id: d.id,
        label: `${d.id}: ${d.title}`,
      }));
    }
    return analysis.requirements
      .filter((r) => r.id !== activeReqId)
      .map((r) => ({ id: r.id, label: `${r.id}: ${r.title}` }));
  }, [analysis, checklist, decisionLedger, linkTargetType, activeReqId]);

  useEffect(() => {
    setLinkTargetId(availableTargets[0]?.id ?? "");
  }, [linkTargetType, availableTargets]);

  if (!analysis || !traceabilityGraph || !readinessAssessment) {
    return null;
  }

  const activeTrace = activeReqId
    ? traceabilityGraph.tracesByRequirementId[activeReqId] ?? null
    : null;

  const isBackendReady = connectionState === "ready";
  const effectiveBrief = editableBrief ?? analysis.generated_brief;

  const handlePreviewSimulation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReq) return;
    setApplyNotice(null);
    setConfirmApplyChecked(false);
    const result = simulateScopeChange({
      requirementId: activeReq.id,
      proposedTitle: simTitle,
      proposedDescription: simDescription,
      proposedStatus: simStatus,
      changeSummary: simSummary,
      analysis,
      decisions: decisionLedger,
      checklist,
      brief: effectiveBrief,
      traceabilityLinks,
      readinessBefore: readinessAssessment,
    });
    setPreview(result);
  };

  const handleCancelPreview = () => {
    setPreview(null);
    setConfirmApplyChecked(false);
    setApplyNotice(null);
    if (activeReq) {
      setSimTitle(activeReq.title);
      setSimDescription(activeReq.description);
      setSimStatus("UNCLEAR");
      setSimSummary("");
    }
  };

  const handleConfirmApplyChange = async () => {
    if (!preview || !confirmApplyChecked) return;
    setIsApplying(true);
    setApplyNotice(null);
    try {
      const record = await applyScopeChange(preview);
      if (record) {
        setPreview(null);
        setConfirmApplyChecked(false);
        setApplyNotice(
          `Applied scope change ${record.id} to ${record.requirementId}. Change history updated without altering client confirmations.`
        );
        setActiveTab("history");
      }
    } finally {
      setIsApplying(false);
    }
  };

  const handleCreateUserLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReqId || !linkTargetId) return;
    const created = addUserTraceabilityLink({
      requirementId: activeReqId,
      targetType: linkTargetType,
      targetId: linkTargetId,
      rationale: linkRationale,
    });
    if (created) {
      setLinkRationale("");
      setShowAddLink(false);
    }
  };

  return (
    <Card className="mt-8" data-testid="traceability-impact-panel">
      <CardHeader className="py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-indigo-600" />
              <CardTitle>Requirement Traceability &amp; Scope Impact</CardTitle>
            </div>
            <p className="text-xs text-slate-600">
              Inspect deterministic evidence-to-deliverable paths, add explicit
              links where traceability is incomplete, and simulate downstream
              effort or readiness ripple effects before changing scope. Zero Gemini
              calls.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Traceability and scope change views"
            className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1"
          >
            {(
              [
                { id: "traceability", label: "Traceability" },
                { id: "simulator", label: "Simulate Change" },
                {
                  id: "history",
                  label: `Change History (${scopeChangeHistory.length})`,
                },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "bg-white text-indigo-700 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 pt-4">
        {applyNotice && (
          <Alert variant="info" data-testid="scope-change-applied-notice">
            <div className="flex items-start gap-2 text-xs">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>{applyNotice}</span>
            </div>
          </Alert>
        )}

        {/* Shared Requirement Selector for Traceability and Simulator */}
        {activeTab !== "history" && requirements.length > 0 && (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <div className="flex min-w-0 w-full flex-1 flex-wrap items-center gap-2.5 sm:w-auto">
              <label
                htmlFor="trace-req-select"
                className="shrink-0 text-xs font-semibold text-slate-700"
              >
                Inspect Requirement
              </label>
              <select
                id="trace-req-select"
                aria-label="Inspect Requirement"
                value={activeReqId}
                onChange={(e) => setSelectedReqId(e.target.value)}
                className="w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-indigo-600 focus:outline-none sm:max-w-md"
              >
                {requirements.map((r) => {
                  const incomplete =
                    traceabilityGraph.tracesByRequirementId[r.id]
                      ?.hasIncompleteTraceability;
                  return (
                    <option key={r.id} value={r.id}>
                      {r.id}: {r.title} ({r.status}
                      {incomplete ? " — Incomplete Trace" : ""})
                    </option>
                  );
                })}
              </select>
            </div>

            {activeTrace && activeTab === "traceability" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowAddLink((v) => !v)}
                className="gap-1 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Trace Link</span>
              </Button>
            )}
          </div>
        )}

        {/* TAB 1: TRACEABILITY */}
        {activeTab === "traceability" && activeReq && activeTrace && (
          <div className="space-y-4" data-testid="traceability-graph-view">
            {showAddLink && (
              <form
                onSubmit={handleCreateUserLink}
                className="space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/30 p-3.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">
                    Add User-Approved Traceability Link from {activeReq.id}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAddLink(false)}
                    className="text-slate-500 hover:text-slate-800"
                  >
                    Close
                  </button>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="link-target-type"
                      className="mb-1 block font-medium text-slate-700"
                    >
                      Target Type
                    </label>
                    <select
                      id="link-target-type"
                      value={linkTargetType}
                      onChange={(e) =>
                        setLinkTargetType(
                          e.target.value as UserTraceabilityLink["targetType"]
                        )
                      }
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="deliverable">Deliverable</option>
                      <option value="decision">Decision Ledger</option>
                      <option value="requirement">Downstream Requirement</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="link-target-id"
                      className="mb-1 block font-medium text-slate-700"
                    >
                      Target Record
                    </label>
                    <select
                      id="link-target-id"
                      value={linkTargetId}
                      onChange={(e) => setLinkTargetId(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {availableTargets.length === 0 ? (
                        <option value="">No eligible records available</option>
                      ) : (
                        availableTargets.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label="Trace link rationale"
                    value={linkRationale}
                    onChange={(e) => setLinkRationale(e.target.value)}
                    placeholder="Reason for this traceability relationship (optional)..."
                    className="min-w-[200px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!linkTargetId}
                  >
                    Approve &amp; Save Link
                  </Button>
                </div>
              </form>
            )}

            {/* Structured Multi-Column Visual Flow (Responsive on Desktop, Stacked on Mobile) */}
            <div className="grid gap-3 md:grid-cols-3">
              {/* Column 1: Requirement & Verbatim Evidence */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-xs space-y-2">
                <p className="font-semibold uppercase tracking-wider text-slate-500">
                  1. Requirement &amp; Source
                </p>
                <div className="rounded-md border border-slate-200 bg-white p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-700">
                      {activeReq.id}
                    </span>
                    <Badge
                      variant={
                        activeReq.status === "CONFIRMED"
                          ? "confirmed"
                          : "unclear"
                      }
                    >
                      {activeReq.status}
                    </Badge>
                  </div>
                  <p className="font-semibold text-slate-900">
                    {activeReq.title}
                  </p>
                  <p className="text-slate-600">{activeReq.description}</p>
                  {activeReq.evidence_quote ? (
                    <p className="rounded border border-slate-100 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700">
                      &ldquo;{activeReq.evidence_quote}&rdquo; (
                      {activeReq.evidence_verified ? "Verified" : "Unverified"})
                    </p>
                  ) : (
                    <p className="text-[11px] text-amber-800">
                      No verbatim quotation linked.
                    </p>
                  )}
                </div>
              </div>

              {/* Column 2: Decisions, Clarifications & Risks */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-xs space-y-2">
                <p className="font-semibold uppercase tracking-wider text-slate-500">
                  2. Decisions, Gaps &amp; Risks
                </p>
                {activeTrace.linkedDecisionIds.length === 0 &&
                activeTrace.linkedQuestionIds.length === 0 &&
                activeTrace.linkedRiskIds.length === 0 &&
                activeTrace.linkedContradictionIds.length === 0 ? (
                  <p className="rounded-md border border-dashed border-slate-300 bg-white p-3 text-slate-500">
                    No explicit decisions, clarifications, or open risks linked.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {activeTrace.linkedDecisionIds.map((decId) => {
                      const dec = decisionLedger.find((d) => d.id === decId);
                      return (
                        <li
                          key={decId}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Link
                              href="/decisions"
                              onClick={() => setSelectedDecisionId(decId)}
                              className="font-mono font-semibold text-indigo-700 hover:underline"
                            >
                              {decId}
                            </Link>
                            <Badge variant="neutral">
                              {dec?.status ?? "Decision"}
                            </Badge>
                          </div>
                          {dec && (
                            <p className="mt-0.5 text-slate-700">{dec.title}</p>
                          )}
                        </li>
                      );
                    })}
                    {activeTrace.linkedQuestionIds.map((qid) => (
                      <li
                        key={qid}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-2"
                      >
                        <Link
                          href="/clarifications"
                          className="font-mono font-semibold text-indigo-700 hover:underline"
                        >
                          {qid}
                        </Link>
                        <span className="ml-1.5 text-slate-600">
                          Clarification question
                        </span>
                      </li>
                    ))}
                    {activeTrace.linkedRiskIds.map((rskId) => (
                      <li
                        key={rskId}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-2"
                      >
                        <span className="font-mono font-semibold text-slate-800">
                          {rskId}
                        </span>
                        <span className="ml-1.5 text-slate-600">Scope risk</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Column 3: Downstream Requirements & Deliverables */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-xs space-y-2">
                <p className="font-semibold uppercase tracking-wider text-slate-500">
                  3. Deliverables &amp; Downstream
                </p>
                {activeTrace.linkedDeliverableIds.length === 0 &&
                activeTrace.downstreamRequirementIds.length === 0 ? (
                  <p className="rounded-md border border-dashed border-amber-300 bg-amber-50/40 p-3 text-amber-900">
                    Traceability incomplete: no deliverable checklist item is
                    linked to {activeReq.id} yet.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {activeTrace.linkedDeliverableIds.map((delId) => {
                      const del = checklist.find((c) => c.id === delId);
                      return (
                        <li
                          key={delId}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-slate-800">
                              {delId}
                            </span>
                            {del && (
                              <Badge
                                variant={
                                  del.confirmed ? "confirmed" : "unclear"
                                }
                              >
                                {del.status_label}
                              </Badge>
                            )}
                          </div>
                          {del && (
                            <p className="mt-0.5 text-slate-700">
                              {del.title}
                              {typeof del.estimated_hours === "number"
                                ? ` · ${del.estimated_hours} est. hrs`
                                : ""}
                            </p>
                          )}
                        </li>
                      );
                    })}
                    {activeTrace.downstreamRequirementIds.map((downId) => (
                      <li
                        key={downId}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedReqId(downId)}
                          className="inline-flex items-center gap-1 font-mono font-semibold text-indigo-700 hover:underline"
                        >
                          <ArrowRight className="h-3 w-3" />
                          <span>Downstream: {downId}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Accessible Textual Edge List (Distinguishing Explicit vs User-Approved vs Unapproved) */}
            <div className="space-y-2 rounded-lg border border-slate-200 p-3.5 text-xs">
              <h3 className="font-semibold text-slate-900">
                Verified Relationships for {activeReq.id} (
                {activeTrace.edges.length})
              </h3>
              {activeTrace.edges.length === 0 ? (
                <p className="text-slate-500">
                  No traceability relationships recorded for {activeReq.id} yet.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {activeTrace.edges.map((edge) => {
                    const userLinkMatch =
                      edge.origin === "user_approved"
                        ? traceabilityLinks.find(
                            (l) => `edge-user-${l.id}` === edge.id
                          )
                        : null;
                    return (
                      <li
                        key={edge.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50/70 px-3 py-2"
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-slate-800">
                              {edge.sourceId} &rarr; {edge.targetId}
                            </span>
                            {originBadge(edge.origin)}
                            <span className="text-slate-500">
                              ({edge.relationship})
                            </span>
                          </div>
                          <p className="text-slate-600">{edge.targetLabel}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          {edge.origin === "unapproved_suggestion" &&
                            edge.targetType === "deliverable" && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  addUserTraceabilityLink({
                                    requirementId: activeReq.id,
                                    targetType: "deliverable",
                                    targetId: edge.targetId,
                                    rationale:
                                      "Explicitly approved suggested deliverable link.",
                                  })
                                }
                              >
                                Approve Link
                              </Button>
                            )}
                          {userLinkMatch && (
                            <button
                              type="button"
                              aria-label={`Remove link ${userLinkMatch.id}`}
                              onClick={() =>
                                removeUserTraceabilityLink(userLinkMatch.id)
                              }
                              className="rounded p-1 text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Honest Disclosure of Unlinked Records & Dangling References */}
            {(traceabilityGraph.unlinkedDeliverables.length > 0 ||
              traceabilityGraph.unlinkedRequirements.length > 0 ||
              traceabilityGraph.danglingReferences.length > 0) && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs space-y-2">
                <p className="font-semibold text-slate-800">
                  Traceability Completeness Audit
                </p>
                {traceabilityGraph.unlinkedRequirements.length > 0 && (
                  <p className="text-slate-700">
                    <strong>Unlinked requirements:</strong>{" "}
                    {traceabilityGraph.unlinkedRequirements
                      .map((r) => r.id)
                      .join(", ")}
                  </p>
                )}
                {traceabilityGraph.unlinkedDeliverables.length > 0 && (
                  <p className="text-slate-700">
                    <strong>Unlinked deliverables:</strong>{" "}
                    {traceabilityGraph.unlinkedDeliverables
                      .map((d) => `${d.id} (${d.title})`)
                      .join(", ")}
                  </p>
                )}
                {traceabilityGraph.danglingReferences.length > 0 && (
                  <div className="space-y-1 text-amber-900">
                    <p className="font-semibold">
                      Dangling references detected:
                    </p>
                    <ul className="list-disc pl-4">
                      {traceabilityGraph.danglingReferences.map((d) => (
                        <li key={d.id}>{d.detail}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: SCOPE CHANGE IMPACT SIMULATOR */}
        {activeTab === "simulator" && activeReq && (
          <div className="space-y-5" data-testid="scope-change-simulator">
            <form
              onSubmit={handlePreviewSimulation}
              className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/50 p-4 text-xs"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="sim-title"
                    className="mb-1 block font-semibold text-slate-700"
                  >
                    Proposed Requirement Title
                  </label>
                  <input
                    id="sim-title"
                    type="text"
                    required
                    value={simTitle}
                    onChange={(e) => setSimTitle(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sim-status"
                    className="mb-1 block font-semibold text-slate-700"
                  >
                    Post-Change Classification
                  </label>
                  <select
                    id="sim-status"
                    value={simStatus}
                    onChange={(e) =>
                      setSimStatus(e.target.value as ClassificationStatus)
                    }
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                  >
                    <option value="UNCLEAR">
                      UNCLEAR (Requires client re-clarification)
                    </option>
                    <option value="CONFIRMED">
                      CONFIRMED (Explicitly revised wording)
                    </option>
                    <option value="MISSING">MISSING</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="sim-desc"
                  className="mb-1 block font-semibold text-slate-700"
                >
                  Proposed Requirement Scope / Description
                </label>
                <Textarea
                  id="sim-desc"
                  rows={2}
                  value={simDescription}
                  onChange={(e) => setSimDescription(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="sim-summary"
                  className="mb-1 block font-semibold text-slate-700"
                >
                  Scope Change Summary / Reason
                </label>
                <input
                  id="sim-summary"
                  type="text"
                  value={simSummary}
                  onChange={(e) => setSimSummary(e.target.value)}
                  placeholder="e.g., Client asked to add multi-currency support to checkout..."
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="submit"
                  size="sm"
                  data-testid="simulate-scope-change-btn"
                >
                  Preview Scope Impact
                </Button>
                {preview && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleCancelPreview}
                  >
                    Cancel Proposal
                  </Button>
                )}
              </div>
            </form>

            {preview && (
              <div
                data-testid="scope-impact-preview"
                className="space-y-4 rounded-lg border border-indigo-200 bg-white p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <Badge variant="unclear">Proposed — Not Yet Applied</Badge>
                    <h3 className="mt-1 text-sm font-semibold text-slate-900">
                      Downstream Impact Preview for {preview.requirementId}
                    </h3>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-500">Projected Readiness:</span>{" "}
                    <strong className="font-mono text-slate-900">
                      {preview.readinessBefore.overall_score}/100 &rarr;{" "}
                      {preview.readinessAfter.overall_score}/100
                    </strong>
                    <p className="text-[11px] text-slate-500">
                      {preview.readinessBefore.classification} &rarr;{" "}
                      {preview.readinessAfter.classification}
                    </p>
                  </div>
                </div>

                {/* Impact Counts & Effort Summary */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                    <p className="text-slate-500">Affected Deliverables</p>
                    <p
                      data-testid="impact-deliverables-count"
                      className="mt-0.5 text-base font-bold text-slate-900"
                    >
                      {preview.impactedDeliverableIds.length}
                    </p>
                  </div>
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                    <p className="text-slate-500">Impacted Decisions</p>
                    <p className="mt-0.5 text-base font-bold text-slate-900">
                      {preview.impactedDecisionIds.length}
                    </p>
                  </div>
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                    <p className="text-slate-500">Risks &amp; Clarifications</p>
                    <p className="mt-0.5 text-base font-bold text-slate-900">
                      {preview.impactedRiskIds.length +
                        preview.impactedClarificationIds.length}
                    </p>
                  </div>
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                    <p className="text-slate-500">
                      Affected Workload (Existing Est.)
                    </p>
                    <p
                      data-testid="impact-effort-summary"
                      className="mt-0.5 text-base font-bold text-slate-900"
                    >
                      {preview.effortImpact.totalEstimatedHours !== null
                        ? `${preview.effortImpact.totalEstimatedHours} est. hrs`
                        : "Unknown"}
                    </p>
                  </div>
                </div>

                <p className="text-slate-700">{preview.effortImpact.note}</p>

                {preview.ripplePaths.length > 0 && (
                  <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/70 p-3">
                    <p className="font-semibold text-slate-800">
                      Dependency Ripple Sequence
                    </p>
                    <ul className="space-y-1 font-mono text-[11px] text-slate-700">
                      {preview.ripplePaths.map((rp, idx) => (
                        <li key={idx}>{rp}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {preview.confirmedDecisionsRequiringReapproval.length > 0 && (
                  <Alert variant="warning">
                    <div className="flex items-start gap-2 text-xs">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" />
                      <div>
                        <p className="font-semibold">
                          Existing Confirmed Decisions Affected (
                          {preview.confirmedDecisionsRequiringReapproval.join(
                            ", "
                          )}
                          )
                        </p>
                        <p className="mt-0.5">
                          Applying this change preserves original client answers
                          and flags these decisions as requiring client
                          re-approval rather than silently altering or falsifying
                          prior consent.
                        </p>
                      </div>
                    </div>
                  </Alert>
                )}

                {/* Explicit confirmation guardrail before mutation */}
                <div className="space-y-3 border-t border-slate-200 pt-3">
                  <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={confirmApplyChecked}
                      onChange={(e) => setConfirmApplyChecked(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    <span>
                      I confirm applying this scope change to{" "}
                      <strong>{preview.requirementId}</strong>, recording a
                      permanent history entry, and flagging affected confirmed
                      decisions for review.
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        !confirmApplyChecked || isApplying || !isBackendReady
                      }
                      onClick={() => void handleConfirmApplyChange()}
                      data-testid="confirm-apply-scope-change-btn"
                    >
                      {isApplying
                        ? "Applying..."
                        : "Confirm & Apply Scope Change"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleCancelPreview}
                    >
                      Cancel
                    </Button>
                    {!isBackendReady && (
                      <span className="text-[11px] text-amber-800">
                        Waiting on backend readiness before rebuilding brief.
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: APPLIED SCOPE CHANGE HISTORY */}
        {activeTab === "history" && (
          <div className="space-y-3" data-testid="scope-change-history-list">
            {scopeChangeHistory.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                No scope changes have been applied to this project yet. Use
                Simulate Change to preview downstream impacts first.
              </p>
            ) : (
              scopeChangeHistory.map((item) => (
                <div
                  key={item.id}
                  data-testid={`scope-change-record-${item.id}`}
                  className="space-y-2 rounded-lg border border-slate-200 bg-white p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-700">
                        {item.id}
                      </span>
                      <Badge variant="confirmed">{item.status}</Badge>
                      <span className="font-mono text-indigo-700">
                        {item.requirementId}
                      </span>
                    </div>
                    <span className="text-slate-500">
                      <History className="mr-1 inline h-3 w-3" />
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <p className="font-semibold text-slate-900">
                    {item.changeSummary}
                  </p>

                  <div className="grid gap-2 rounded-md bg-slate-50 p-2.5 sm:grid-cols-2">
                    <div>
                      <span className="font-semibold text-slate-500">
                        Previous ({item.previousStatus}):
                      </span>{" "}
                      <span className="text-slate-800">
                        {item.previousTitle}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500">
                        Applied ({item.proposedStatus}):
                      </span>{" "}
                      <span className="text-slate-800">
                        {item.proposedTitle}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-slate-600">
                    <span>
                      Deliverables affected:{" "}
                      <strong>{item.affectedDeliverableIds.length}</strong>
                    </span>
                    <span>
                      Affected workload (est.):{" "}
                      <strong>
                        {item.effortImpact.totalEstimatedHours !== null
                          ? `${item.effortImpact.totalEstimatedHours} est. hrs`
                          : "Unknown"}
                      </strong>
                    </span>
                    <span>
                      Readiness:{" "}
                      <strong className="font-mono">
                        {item.readinessScoreBefore} &rarr;{" "}
                        {item.readinessScoreAfter}
                      </strong>
                    </span>
                    {item.reapprovalDecisionIds.length > 0 && (
                      <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                        <Link2 className="h-3.5 w-3.5" />
                        Re-approval flagged:{" "}
                        {item.reapprovalDecisionIds.join(", ")}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
