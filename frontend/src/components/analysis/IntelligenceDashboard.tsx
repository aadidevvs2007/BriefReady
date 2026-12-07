"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileWarning,
  HelpCircle,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { EvidenceHighlighter } from "@/components/evidence/EvidenceHighlighter";
import { DecisionsView } from "@/components/decisions/DecisionsView";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntelligenceLabel } from "@/components/ui/IntelligenceLabel";
import { WorkflowStageHeader } from "@/components/ui/WorkflowStageHeader";
import type { ClassificationStatus, Requirement } from "@/types/analysis";

type DashboardTab =
  | "overview"
  | "requirements"
  | "evidence"
  | "decisions"
  | "contradictions";

const TABS: Array<{ id: DashboardTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "requirements", label: "Requirements" },
  { id: "evidence", label: "Evidence" },
  { id: "decisions", label: "Decisions" },
  { id: "contradictions", label: "Contradictions" },
];

function statusBadge(status: ClassificationStatus) {
  if (status === "CONFIRMED") return "confirmed";
  if (status === "UNCLEAR") return "unclear";
  return "missing";
}

function RequirementCard({
  req,
  isActive,
  isFocused,
  isBackendReady,
  onSelect,
  onManualReview,
}: {
  req: Requirement;
  isActive: boolean;
  isFocused?: boolean;
  isBackendReady: boolean;
  onSelect: () => void;
  onManualReview: (next: ClassificationStatus) => void;
}) {
  return (
    <Card
      id={`req-card-${req.id}`}
      data-testid={`req-card-${req.id}`}
      className={`transition-colors ${
        isActive || isFocused
          ? "border-indigo-500 ring-2 ring-indigo-200"
          : "hover:border-slate-300"
      }`}
    >
      <CardContent className="space-y-3 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <button
            type="button"
            onClick={onSelect}
            className="text-left focus:outline-none"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-slate-500">
                {req.id}
              </span>
              <h4 className="text-sm font-semibold text-slate-900 hover:text-indigo-700">
                {req.title}
              </h4>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="neutral">{req.category}</Badge>
            {req.priority && <Badge variant="indigo">{req.priority}</Badge>}
            <Badge variant={statusBadge(req.status)}>{req.status}</Badge>
            {req.evidence_verified && (
              <IntelligenceLabel kind="evidence_verified" />
            )}
            {req.manually_reviewed && req.status === "CONFIRMED" && (
              <IntelligenceLabel kind="human_confirmed" />
            )}
            {req.manually_reviewed && (
              <Badge variant="indigo">Reviewed</Badge>
            )}
          </div>
        </div>

        <p className="text-sm text-slate-700">{req.description}</p>

        {/* Evidence quotation & verification */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-700">
              Source Quotation:
            </span>
            {req.evidence_verified ? (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" />
                Verified verbatim ({req.evidence_matches.length}{" "}
                {req.evidence_matches.length === 1 ? "location" : "locations"})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-medium text-red-700">
                <ShieldAlert className="h-3.5 w-3.5" />
                Unverified — requires review
              </span>
            )}
          </div>

          {req.evidence_quote ? (
            <button
              type="button"
              onClick={onSelect}
              className="mt-1.5 block text-left font-mono text-xs text-slate-800 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-700"
            >
              &ldquo;{req.evidence_quote}&rdquo;
            </button>
          ) : (
            <p className="mt-1 text-slate-500">No source quotation provided.</p>
          )}

          {req.verification_note && (
            <p className="mt-1.5 text-amber-800">{req.verification_note}</p>
          )}
        </div>

        <p className="text-xs leading-relaxed text-slate-600">
          <strong>Reasoning:</strong> {req.explanation}
        </p>

        {/* Explicit manual review action */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <span className="text-xs text-slate-500">
            Explicit Review Override:
            {req.proposed_status !== req.status && (
              <span className="ml-1">
                (Original candidate: {req.proposed_status})
              </span>
            )}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={req.status === "CONFIRMED" ? "default" : "outline"}
              disabled={!isBackendReady || (!req.evidence_verified && req.status !== "CONFIRMED")}
              title={
                !isBackendReady
                  ? "Demo server is still connecting"
                  : !req.evidence_verified
                    ? "Unverified quotations cannot be marked Confirmed without verified evidence"
                    : "Mark requirement Confirmed"
              }
              onClick={() => onManualReview("CONFIRMED")}
            >
              Mark Confirmed
            </Button>
            <Button
              type="button"
              size="sm"
              variant={req.status === "UNCLEAR" ? "secondary" : "outline"}
              disabled={!isBackendReady}
              onClick={() => onManualReview("UNCLEAR")}
            >
              Mark Unclear
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function IntelligenceDashboard() {
  const {
    analysis,
    activeEvidence,
    setActiveEvidence,
    selectRequirementEvidence,
    reviewRequirementClassification,
    decisionLedger,
    readinessAssessment,
    setSelectedDecisionId,
    focusedRequirementId,
    setFocusedRequirementId,
    connectionState,
  } = useAnalysis();
  const isBackendReady = connectionState === "ready";
  const [activeTab, setActiveTab] = useState<DashboardTab>("overview");
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "CONFIRMED" | "UNCLEAR"
  >("ALL");

  const lastConsumedFocusRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab");
      const reqParam = params.get("req");
      if (tabParam === "requirements" || reqParam) {
        setActiveTab("requirements");
        setStatusFilter("ALL");
      }
      if (reqParam) {
        setFocusedRequirementId(reqParam);
      }
    }
  }, [setFocusedRequirementId]);

  useEffect(() => {
    if (!focusedRequirementId) {
      lastConsumedFocusRef.current = null;
      return;
    }
    if (!analysis || lastConsumedFocusRef.current === focusedRequirementId) {
      return;
    }
    lastConsumedFocusRef.current = focusedRequirementId;
    setActiveTab("requirements");
    setStatusFilter("ALL");
    const targetReq = analysis.requirements.find(
      (r) => r.id === focusedRequirementId
    );
    if (targetReq) {
      selectRequirementEvidence(targetReq);
    }
    if (typeof document !== "undefined") {
      const el = document.getElementById(`req-card-${focusedRequirementId}`);
      el?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    }
  }, [focusedRequirementId, analysis, selectRequirementEvidence]);

  const clickablePhrases = useMemo(() => {
    if (!analysis) return [];
    const items: Array<{
      id: string;
      label: string;
      quote: string;
      matches: Requirement["evidence_matches"];
    }> = [];
    for (const req of analysis.requirements) {
      if (req.evidence_verified && req.evidence_quote && req.evidence_matches.length > 0) {
        items.push({
          id: req.id,
          label: `${req.id}: ${req.title}`,
          quote: req.evidence_quote,
          matches: req.evidence_matches,
        });
      }
    }
    return items;
  }, [analysis]);

  if (!analysis) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <Card>
          <CardContent className="space-y-4 py-10 text-center">
            <h1 className="text-xl font-semibold text-slate-900">
              No Active Project Analysis
            </h1>
            <p className="text-sm text-slate-600">
              Submit a client project request in the workspace to inspect
              evidence-backed requirements, gaps, and conflicts.
            </p>
            <Link href="/workspace">
              <Button>Go to Project Request Workspace</Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  const filteredRequirements = analysis.requirements.filter((req) =>
    statusFilter === "ALL" ? true : req.status === statusFilter
  );

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <WorkflowStageHeader
        stage={1}
        title="Intelligence Dashboard"
        description={analysis.project_summary}
        badges={<Badge variant="indigo">{analysis.project_type}</Badge>}
        provenance={
          analysis.mode === "live_gemini"
            ? ["gemini_analysis", "evidence_verified", "deterministic_scope"]
            : ["evidence_verified", "deterministic_scope"]
        }
        actions={
          <>
            <Link href="/decisions">
              <Button variant="outline" size="sm">
                Decision Ledger ({decisionLedger.length})
              </Button>
            </Link>
            <Link href="/readiness">
              <Button variant="outline" size="sm">
                Readiness:{" "}
                {readinessAssessment
                  ? `${readinessAssessment.overall_score}/100`
                  : "—"}
              </Button>
            </Link>
            <Link href="/clarifications">
              <Button variant="outline" size="sm">
                Clarification Questions ({analysis.clarification_questions.length})
              </Button>
            </Link>
            <Link href="/brief">
              <Button size="sm" className="gap-1.5">
                <span>Editable Project Brief</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </>
        }
      />

      {analysis.analysis_warnings.length > 0 && (
        <Alert variant="warning" className="mb-5 space-y-1">
          {analysis.analysis_warnings.map((warn, i) => (
            <p key={i} className="text-xs sm:text-sm">
              {warn}
            </p>
          ))}
        </Alert>
      )}

      {/* Real count bar — no fabricated confidence or financial percentages */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="border-emerald-200 bg-emerald-50/40">
          <CardContent className="flex items-center justify-between pt-4 pb-4">
            <div>
              <p className="text-xs font-medium text-emerald-800">
                Confirmed Requirements
              </p>
              <p
                data-testid="count-confirmed"
                className="mt-1 text-2xl font-bold text-emerald-900"
              >
                {analysis.counts.confirmed_requirements}
              </p>
            </div>
            <CheckCircle2 className="h-6 w-6 text-emerald-600" />
          </CardContent>
        </Card>

        <Card className="border-amber-200 bg-amber-50/40">
          <CardContent className="flex items-center justify-between pt-4 pb-4">
            <div>
              <p className="text-xs font-medium text-amber-800">
                Unclear Requirements
              </p>
              <p
                data-testid="count-unclear"
                className="mt-1 text-2xl font-bold text-amber-900"
              >
                {analysis.counts.unclear_requirements}
              </p>
            </div>
            <HelpCircle className="h-6 w-6 text-amber-600" />
          </CardContent>
        </Card>

        <Card className="border-red-200 bg-red-50/40">
          <CardContent className="flex items-center justify-between pt-4 pb-4">
            <div>
              <p className="text-xs font-medium text-red-800">
                Missing Decisions
              </p>
              <p
                data-testid="count-missing"
                className="mt-1 text-2xl font-bold text-red-900"
              >
                {analysis.counts.missing_decisions}
              </p>
            </div>
            <AlertTriangle className="h-6 w-6 text-red-600" />
          </CardContent>
        </Card>

        <Card className="border-red-200 bg-white">
          <CardContent className="flex items-center justify-between pt-4 pb-4">
            <div>
              <p className="text-xs font-medium text-slate-700">
                Potential Contradictions
              </p>
              <p
                data-testid="count-contradictions"
                className="mt-1 text-2xl font-bold text-slate-900"
              >
                {analysis.counts.potential_contradictions}
              </p>
            </div>
            <FileWarning className="h-6 w-6 text-red-600" />
          </CardContent>
        </Card>
      </div>

      {/* Split-view workspace */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* LEFT PANEL: Original Request & Evidence Highlighting */}
        <div className="lg:col-span-5">
          <EvidenceHighlighter
            originalRequest={analysis.original_request}
            activeEvidence={activeEvidence}
            clickablePhrases={clickablePhrases}
            onSelectPhrase={setActiveEvidence}
          />
        </div>

        {/* RIGHT PANEL: Tabs & Structured Intelligence */}
        <div className="space-y-4 lg:col-span-7">
          <div
            role="tablist"
            aria-label="Dashboard sections"
            className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1"
          >
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={active}
                  type="button"
                  onClick={() => {
                    setFocusedRequirementId(null);
                    setActiveTab(tab.id);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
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

          {activeTab === "overview" && (
            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Vague Language Analysis ({analysis.vague_terms.length})</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {analysis.vague_terms.length === 0 ? (
                    <p className="text-sm text-slate-600">
                      No unclarified vague terms detected.
                    </p>
                  ) : (
                    analysis.vague_terms.map((vt) => (
                      <div
                        key={vt.id}
                        className="rounded-lg border border-slate-200 p-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setActiveEvidence({
                                id: vt.id,
                                label: `${vt.id}: "${vt.term}"`,
                                matches: vt.evidence_matches,
                              })
                            }
                            className="font-semibold text-indigo-700 hover:underline"
                          >
                            &ldquo;{vt.term}&rdquo;
                          </button>
                          <Badge
                            variant={
                              vt.needs_clarification ? "unclear" : "confirmed"
                            }
                          >
                            {vt.needs_clarification
                              ? "Needs Clarification"
                              : "Qualified in Context"}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-slate-700">{vt.reason}</p>
                        <p className="mt-1 text-xs text-slate-500">
                          <strong>Next step:</strong> {vt.suggested_clarification}
                        </p>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>
                    Top Prioritised Clarification Questions (
                    {analysis.clarification_questions.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {analysis.clarification_questions.slice(0, 4).map((q) => (
                    <div
                      key={q.id}
                      className="rounded-lg border border-slate-200 p-3 text-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs text-slate-500">
                          {q.id}
                        </span>
                        <Badge
                          variant={
                            q.priority === "HIGH"
                              ? "missing"
                              : q.priority === "MEDIUM"
                              ? "unclear"
                              : "neutral"
                          }
                        >
                          {q.priority}
                        </Badge>
                      </div>
                      <p className="mt-1 font-medium text-slate-900">
                        {q.question}
                      </p>
                    </div>
                  ))}
                  <div className="pt-1">
                    <Link href="/clarifications">
                      <Button variant="outline" size="sm">
                        Open Client Clarification Workspace
                      </Button>
                    </Link>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {activeTab === "requirements" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {(["ALL", "CONFIRMED", "UNCLEAR"] as const).map((filter) => (
                  <Button
                    key={filter}
                    type="button"
                    size="sm"
                    variant={statusFilter === filter ? "default" : "outline"}
                    onClick={() => setStatusFilter(filter)}
                  >
                    {filter === "ALL"
                      ? `All (${analysis.requirements.length})`
                      : filter === "CONFIRMED"
                      ? `Confirmed (${analysis.counts.confirmed_requirements})`
                      : `Unclear (${analysis.counts.unclear_requirements})`}
                  </Button>
                ))}
              </div>

              <div className="space-y-3">
                {filteredRequirements.map((req) => (
                  <RequirementCard
                    key={req.id}
                    req={req}
                    isActive={activeEvidence?.id === req.id}
                    isFocused={focusedRequirementId === req.id}
                    isBackendReady={isBackendReady}
                    onSelect={() => selectRequirementEvidence(req)}
                    onManualReview={(next) =>
                      reviewRequirementClassification(req.id, next)
                    }
                  />
                ))}
              </div>
            </div>
          )}

          {activeTab === "evidence" && (
            <Card>
              <CardHeader>
                <CardTitle>Evidence Verification Audit Table</CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">ID</th>
                      <th className="py-2 pr-3 font-semibold">Requirement</th>
                      <th className="py-2 pr-3 font-semibold">Quoted Span</th>
                      <th className="py-2 pr-3 font-semibold">Offsets</th>
                      <th className="py-2 font-semibold">Verified</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.requirements.map((req) => (
                      <tr
                        key={req.id}
                        className="border-b border-slate-100 align-top"
                      >
                        <td className="py-2.5 pr-3 font-mono text-xs text-slate-600">
                          {req.id}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-slate-900">
                          {req.title}
                        </td>
                        <td className="py-2.5 pr-3">
                          {req.evidence_quote ? (
                            <button
                              type="button"
                              onClick={() => selectRequirementEvidence(req)}
                              className="text-left font-mono text-xs text-indigo-700 hover:underline"
                            >
                              &ldquo;{req.evidence_quote}&rdquo;
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-xs text-slate-600">
                          {req.evidence_matches.length > 0
                            ? req.evidence_matches
                                .map((m) => `[${m.start}:${m.end}]`)
                                .join(", ")
                            : "None"}
                        </td>
                        <td className="py-2.5">
                          <Badge
                            variant={
                              req.evidence_verified ? "confirmed" : "missing"
                            }
                          >
                            {req.evidence_verified ? "Verified" : "Unverified"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}

          {activeTab === "decisions" && (
            <DecisionsView
              missingDecisions={analysis.missing_decisions}
              dependencies={analysis.dependencies}
              unclearCount={analysis.counts.unclear_requirements}
              decisionLedger={decisionLedger}
              onSelectLedgerDecision={setSelectedDecisionId}
            />
          )}

          {activeTab === "contradictions" && (
            <div className="space-y-3">
              {analysis.contradictions.length === 0 ? (
                <Card>
                  <CardContent className="pt-5 text-sm text-slate-600">
                    No potential contradictions detected between extracted
                    requirements.
                  </CardContent>
                </Card>
              ) : (
                analysis.contradictions.map((con) => (
                  <Card key={con.id} className="border-red-200">
                    <CardHeader className="bg-red-50/50 py-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-red-700">
                            {con.id}
                          </span>
                          <Badge variant="missing">{con.status_label}</Badge>
                        </div>
                        <span className="text-xs text-slate-600">
                          Requirements: {con.requirement_ids.join(", ") || "N/A"}
                        </span>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3 pt-4 text-sm">
                      <p className="font-medium text-slate-900">
                        {con.description}
                      </p>

                      <div className="grid gap-2 sm:grid-cols-2">
                        {con.supporting_evidence.map((ev, idx) => (
                          <button
                            key={`${con.id}-ev-${idx}`}
                            type="button"
                            onClick={() =>
                              setActiveEvidence({
                                id: `${con.id}-${idx}`,
                                label: `${con.id} (${ev.requirement_id})`,
                                matches: ev.evidence_matches,
                              })
                            }
                            className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-left hover:border-indigo-400"
                          >
                            <p className="text-xs font-semibold text-slate-600">
                              Evidence ({ev.requirement_id})
                            </p>
                            <p className="mt-1 font-mono text-xs text-slate-900">
                              &ldquo;{ev.quote}&rdquo;
                            </p>
                          </button>
                        ))}
                      </div>

                      <div className="rounded-md bg-amber-50 p-3 text-xs text-amber-950">
                        <strong>Suggested Clarification Question:</strong>{" "}
                        {con.suggested_resolution_question}
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
