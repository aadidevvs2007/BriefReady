import React from "react";
import type { IntelligenceProvenanceKind } from "@/components/ui/IntelligenceLabel";

export type WorkflowStageNumber = 1 | 2 | 3 | 4 | 5;

const WORKFLOW_STAGE_LABELS: Record<WorkflowStageNumber, string> = {
  1: "Analyse",
  2: "Clarify",
  3: "Decide",
  4: "Assess",
  5: "Deliver",
};

export function WorkflowStageHeader({
  stage,
  title,
  description,
  badges,
  actions,
}: {
  stage: WorkflowStageNumber;
  title: string;
  description: string;
  badges?: React.ReactNode;
  provenance?: IntelligenceProvenanceKind[];
  actions?: React.ReactNode;
}) {
  const activeLabel = WORKFLOW_STAGE_LABELS[stage];

  return (
    <div className="mb-6 space-y-2 border-b border-slate-200 pb-4">
      <div className="text-xs font-medium text-slate-500">
        Stage {stage} of 5 · <span className="text-slate-800">{activeLabel}</span>
      </div>

      {/* Consistent Page Heading & Primary Action Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {title}
            </h1>
            {badges}
          </div>
          <p className="text-sm leading-relaxed text-slate-600">{description}</p>
        </div>

        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
    </div>
  );
}
