import React from "react";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  IntelligenceLabel,
  type IntelligenceProvenanceKind,
} from "@/components/ui/IntelligenceLabel";

export type WorkflowStageNumber = 1 | 2 | 3 | 4 | 5;

const WORKFLOW_STAGES: Array<{
  num: WorkflowStageNumber;
  key: string;
  label: string;
}> = [
  { num: 1, key: "analyse", label: "Analyse" },
  { num: 2, key: "clarify", label: "Clarify" },
  { num: 3, key: "decide", label: "Decide" },
  { num: 4, key: "assess", label: "Assess" },
  { num: 5, key: "deliver", label: "Deliver" },
];

export function WorkflowStageHeader({
  stage,
  title,
  description,
  badges,
  provenance = [],
  actions,
}: {
  stage: WorkflowStageNumber;
  title: string;
  description: string;
  badges?: React.ReactNode;
  provenance?: IntelligenceProvenanceKind[];
  actions?: React.ReactNode;
}) {
  const activeStage = WORKFLOW_STAGES[stage - 1];

  return (
    <div className="mb-6 space-y-4">
      {/* Compact non-link workflow progression indicator */}
      <div
        aria-label="Workflow Stage Progress"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm"
      >
        <div className="flex items-center gap-2 text-xs font-semibold text-indigo-700">
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span>BriefReady Intelligence</span>
          <span className="text-slate-300">·</span>
          <span className="text-slate-600">
            Stage {stage} of 5: {activeStage.label}
          </span>
        </div>

        <ol className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {WORKFLOW_STAGES.map((step, index) => {
            const isCompleted = step.num < stage;
            const isCurrent = step.num === stage;
            return (
              <React.Fragment key={step.key}>
                <li
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
                    isCurrent
                      ? "bg-indigo-600 text-white"
                      : isCompleted
                      ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                      : "bg-slate-100 text-slate-500"
                  )}
                >
                  <span className="font-mono text-[11px]">{step.num}</span>
                  <span>{step.label}</span>
                </li>
                {index < WORKFLOW_STAGES.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="hidden text-xs text-slate-300 sm:inline"
                  >
                    →
                  </span>
                )}
              </React.Fragment>
            );
          })}
        </ol>
      </div>

      {/* Consistent Page Heading, Contextual Provenance & Primary Action Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {title}
            </h1>
            {badges}
          </div>
          <p className="text-sm leading-relaxed text-slate-600">{description}</p>
          {provenance.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {provenance.map((kind) => (
                <IntelligenceLabel key={kind} kind={kind} />
              ))}
            </div>
          )}
        </div>

        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
    </div>
  );
}
