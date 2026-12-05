"use client";

import { GitBranch, Layers } from "lucide-react";
import type { DependencyEdge, MissingDecision } from "@/types/analysis";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function priorityBadgeVariant(priority: "HIGH" | "MEDIUM" | "LOW") {
  if (priority === "HIGH") return "missing";
  if (priority === "MEDIUM") return "unclear";
  return "neutral";
}

export function DecisionsView({
  missingDecisions,
  dependencies,
  unclearCount,
}: {
  missingDecisions: MissingDecision[];
  dependencies: DependencyEdge[];
  unclearCount: number;
}) {
  const totalUnresolved = missingDecisions.length + unclearCount;

  return (
    <div className="space-y-6">
      <Card className="border-slate-200 bg-slate-50/70">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Unresolved Decision Accumulation (Decision Debt)
            </p>
            <p className="mt-1 text-sm text-slate-700">
              <strong>{totalUnresolved}</strong> total unresolved scoping
              item(s): {missingDecisions.length} missing decision(s) and{" "}
              {unclearCount} unclear requirement(s).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="missing">
              High: {missingDecisions.filter((d) => d.priority === "HIGH").length}
            </Badge>
            <Badge variant="unclear">
              Medium:{" "}
              {missingDecisions.filter((d) => d.priority === "MEDIUM").length}
            </Badge>
            <Badge variant="neutral">
              Low: {missingDecisions.filter((d) => d.priority === "LOW").length}
            </Badge>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-indigo-600" />
          <h3 className="text-sm font-semibold text-slate-900">
            Missing Decisions ({missingDecisions.length})
          </h3>
        </div>

        {missingDecisions.length === 0 ? (
          <Card>
            <CardContent className="pt-5 text-sm text-slate-600">
              No domain-specific missing decisions detected for this request.
            </CardContent>
          </Card>
        ) : (
          missingDecisions.map((dec) => (
            <Card key={dec.id}>
              <CardContent className="space-y-2 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-500">
                      {dec.id}
                    </span>
                    <h4 className="text-sm font-semibold text-slate-900">
                      {dec.title}
                    </h4>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="neutral">{dec.category}</Badge>
                    <Badge variant={priorityBadgeVariant(dec.priority)}>
                      {dec.priority}
                    </Badge>
                  </div>
                </div>
                <p className="text-sm text-slate-700">{dec.reason}</p>
                <p className="text-xs text-slate-600">
                  <strong>Why priority matters:</strong> {dec.priority_reason}
                </p>
                <div className="rounded-md bg-slate-50 p-2.5 text-xs text-slate-700">
                  <strong>Suggested question:</strong> {dec.suggested_question}
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-indigo-600" />
          <h3 className="text-sm font-semibold text-slate-900">
            Decision Dependencies ({dependencies.length})
          </h3>
        </div>

        {dependencies.length === 0 ? (
          <Card>
            <CardContent className="pt-5 text-sm text-slate-600">
              No cross-decision dependency chains detected.
            </CardContent>
          </Card>
        ) : (
          dependencies.map((dep) => (
            <Card key={dep.id}>
              <CardHeader className="py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm">{dep.relationship}</CardTitle>
                  <span className="font-mono text-xs text-slate-500">
                    {dep.id}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-1.5 pt-3.5 text-sm text-slate-700">
                <p>{dep.impact_explanation}</p>
                <p className="text-xs text-slate-500">
                  Linked: {dep.source_id} ({dep.source_label}) &rarr;{" "}
                  {dep.target_id} ({dep.target_label})
                </p>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
