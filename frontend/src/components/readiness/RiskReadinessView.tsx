"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Scale,
  ShieldAlert,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import type { RiskSeverity, ScopeRiskItem } from "@/types/analysis";
import { ReadinessGauge } from "@/components/readiness/ReadinessGauge";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function severityBadgeVariant(severity: RiskSeverity) {
  if (severity === "HIGH") return "missing";
  if (severity === "MEDIUM") return "unclear";
  return "neutral";
}

function riskStatusBadgeVariant(status: ScopeRiskItem["status"]) {
  if (status === "RESOLVED") return "confirmed";
  if (status === "MONITORING") return "indigo";
  return "missing";
}

function dimensionBarColor(score: number | null) {
  if (score === null) return "bg-slate-300";
  if (score >= 85) return "bg-emerald-600";
  if (score >= 70) return "bg-indigo-600";
  if (score >= 40) return "bg-amber-500";
  return "bg-red-600";
}

export function RiskReadinessView() {
  const {
    analysis,
    readinessAssessment,
    setSelectedDecisionId,
    decisionLedger,
    focusRequirementInDashboard,
    createDecisionFromRisk,
  } = useAnalysis();
  const [severityFilter, setSeverityFilter] = useState<"ALL" | RiskSeverity>(
    "ALL"
  );
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "OPEN" | "RESOLVED"
  >("ALL");

  const filteredRisks = useMemo(() => {
    if (!readinessAssessment) return [];
    return readinessAssessment.risks.filter((r) => {
      const sevOk =
        severityFilter === "ALL" ? true : r.severity === severityFilter;
      const stOk =
        statusFilter === "ALL"
          ? true
          : statusFilter === "OPEN"
            ? r.status === "OPEN" || r.status === "MONITORING"
            : r.status === "RESOLVED";
      return sevOk && stOk;
    });
  }, [readinessAssessment, severityFilter, statusFilter]);

  if (!analysis || !readinessAssessment) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <Card>
          <CardContent className="space-y-4 py-10 text-center">
            <h1 className="text-xl font-semibold text-slate-900">
              No Scope Risk &amp; Readiness Assessment Yet
            </h1>
            <p className="text-sm text-slate-600">
              Analyse a project request first to evaluate readiness dimensions,
              critical blockers, and Decision Ledger risks.
            </p>
            <Link href="/workspace">
              <Button>Go to Request Workspace</Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      {/* Page Header */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Scope Risk &amp; Readiness Analysis
            </h1>
            <Badge variant="indigo">{analysis.project_type}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Deterministic readiness evaluation derived from verified scope
            clarity, confirmed Decision Ledger items, dependency resolution, and
            delivery definition.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/decisions">
            <Button variant="outline" size="sm" className="gap-1.5">
              <Scale className="h-3.5 w-3.5" />
              <span>Decision Ledger ({decisionLedger.length})</span>
            </Button>
          </Link>
          <Link href="/brief">
            <Button size="sm" className="gap-1.5">
              <span>Editable Project Brief</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      </div>

      {/* Critical Blocker Cap Banner */}
      {readinessAssessment.blocker_cap_applied &&
        readinessAssessment.blocker_reasons.length > 0 && (
          <Alert
            variant="warning"
            data-testid="readiness-blocker-notice"
            className="mb-6"
          >
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" />
              <div className="space-y-1 text-xs sm:text-sm">
                <p className="font-semibold">
                  Critical Blocker Guardrail Active
                </p>
                {readinessAssessment.blocker_reasons.map((reason, idx) => (
                  <p key={idx}>{reason}</p>
                ))}
              </div>
            </div>
          </Alert>
        )}

      {/* Gauge + Weighted Dimensions Grid */}
      <div className="mb-8 grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader className="py-4">
            <CardTitle>Overall Readiness Score</CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            <ReadinessGauge
              score={readinessAssessment.overall_score}
              rawScore={readinessAssessment.raw_score}
              classification={readinessAssessment.classification}
              insufficientlyAssessed={readinessAssessment.insufficiently_assessed}
              blockerCapApplied={readinessAssessment.blocker_cap_applied}
            />

            <div className="mt-5 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-4 text-xs">
              <div className="rounded-lg bg-slate-50 p-2.5">
                <span className="text-slate-500">Open High Risks</span>
                <p
                  data-testid="open-high-risks-count"
                  className="mt-0.5 text-lg font-bold text-red-700"
                >
                  {readinessAssessment.open_high_risks}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-2.5">
                <span className="text-slate-500">Unclosed Decisions</span>
                <p
                  data-testid="readiness-unresolved-decisions"
                  className="mt-0.5 text-lg font-bold text-amber-700"
                >
                  {readinessAssessment.unresolved_decisions_count}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-2.5">
                <span className="text-slate-500">Open Medium / Low</span>
                <p className="mt-0.5 text-lg font-bold text-slate-800">
                  {readinessAssessment.open_medium_risks +
                    readinessAssessment.open_low_risks}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-2.5">
                <span className="text-slate-500">Confirmed Decisions</span>
                <p
                  data-testid="readiness-confirmed-decisions"
                  className="mt-0.5 text-lg font-bold text-emerald-700"
                >
                  {readinessAssessment.confirmed_decisions_count}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 4 Weighted Dimensions Breakdown */}
        <Card className="lg:col-span-7">
          <CardHeader className="py-4">
            <CardTitle>Weighted Readiness Breakdown</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pt-5">
            {readinessAssessment.dimensions.map((dim) => (
              <div
                key={dim.key}
                data-testid={`dimension-${dim.key}`}
                className="rounded-xl border border-slate-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {dim.label}
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
                      Weight {Math.round(dim.weight * 100)}%
                    </span>
                  </div>
                  {dim.status === "Insufficiently Assessed" ||
                  dim.score === null ? (
                    <Badge variant="neutral">Insufficiently Assessed</Badge>
                  ) : (
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {dim.score}/100
                    </span>
                  )}
                </div>

                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${dimensionBarColor(
                      dim.score
                    )}`}
                    style={{ width: `${dim.score ?? 0}%` }}
                  />
                </div>

                <p className="mt-2 text-xs text-slate-600">{dim.summary}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Linked Risk Register */}
      <Card>
        <CardHeader className="py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <CardTitle>
                Scope Risks Linked to Decision Ledger (
                {readinessAssessment.risks.length})
              </CardTitle>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(["ALL", "OPEN", "RESOLVED"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                    statusFilter === st
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {st}
                </button>
              ))}
              <span className="text-slate-300">|</span>
              {(["ALL", "HIGH", "MEDIUM", "LOW"] as const).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                    severityFilter === sev
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {sev}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-3 pt-4">
          {filteredRisks.length === 0 ? (
            <p className="text-sm text-slate-600">
              No risks match the active filters.
            </p>
          ) : (
            filteredRisks.map((risk) => (
              <div
                key={risk.id}
                data-testid={`risk-card-${risk.id}`}
                className={`rounded-xl border p-4 transition-colors ${
                  risk.status === "RESOLVED"
                    ? "border-emerald-200 bg-emerald-50/30"
                    : risk.severity === "HIGH"
                      ? "border-red-200 bg-red-50/20"
                      : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-500">
                      {risk.id}
                    </span>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {risk.title}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="neutral">{risk.category}</Badge>
                    <Badge variant={severityBadgeVariant(risk.severity)}>
                      {risk.severity}
                    </Badge>
                    <Badge variant={riskStatusBadgeVariant(risk.status)}>
                      {risk.status}
                    </Badge>
                  </div>
                </div>

                <p className="mt-2 text-sm text-slate-700">
                  {risk.description}
                </p>

                {risk.evidence_quote && (
                  <p className="mt-1.5 font-mono text-xs text-slate-600">
                    Evidence: &ldquo;{risk.evidence_quote}&rdquo;
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-slate-600">
                    {risk.status === "RESOLVED" && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    )}
                    {risk.mitigation_note}
                  </span>

                  {risk.linked_decision_id ? (
                    <Link
                      href="/decisions"
                      onClick={() =>
                        setSelectedDecisionId(risk.linked_decision_id)
                      }
                      className="font-semibold text-indigo-700 hover:underline"
                    >
                      Open {risk.linked_decision_id} in Decision Ledger &rarr;
                    </Link>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3">
                      {risk.linked_requirement_ids.length > 0 && (
                        <Link
                          href={`/dashboard?tab=requirements&req=${encodeURIComponent(
                            risk.linked_requirement_ids[0]
                          )}`}
                          onClick={() =>
                            focusRequirementInDashboard(
                              risk.linked_requirement_ids[0]
                            )
                          }
                          className="font-semibold text-indigo-700 hover:underline"
                        >
                          Inspect {risk.linked_requirement_ids[0]} in Requirements &rarr;
                        </Link>
                      )}
                      <Link
                        href="/decisions"
                        onClick={() => createDecisionFromRisk(risk)}
                        className="font-semibold text-slate-700 hover:text-indigo-700 hover:underline"
                      >
                        Create Decision Entry &rarr;
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </main>
  );
}
