import React from "react";
import {
  Calculator,
  Cpu,
  FileEdit,
  ListChecks,
  MessageSquareMore,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type IntelligenceProvenanceKind =
  | "gemini_analysis"
  | "evidence_verified"
  | "ai_question"
  | "ai_options_guardrail"
  | "human_confirmed"
  | "deterministic_scope"
  | "manually_edited";

const PROVENANCE_CONFIG: Record<
  IntelligenceProvenanceKind,
  {
    label: string;
    description: string;
    className: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  gemini_analysis: {
    label: "Gemini AI Analysis",
    description: "Candidate extraction produced by Google Gemini.",
    className: "border-indigo-200 bg-indigo-50 text-indigo-800",
    icon: Cpu,
  },
  evidence_verified: {
    label: "Source Evidence Verified",
    description: "Quoted phrase verified character-for-character against client input.",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
    icon: ShieldCheck,
  },
  ai_question: {
    label: "AI Suggested Question",
    description: "Targeted prompt drafted from extracted gaps; client reply still required.",
    className: "border-indigo-200 bg-indigo-50/80 text-indigo-800",
    icon: MessageSquareMore,
  },
  ai_options_guardrail: {
    label: "AI Suggested Options — Client Confirmation Required",
    description: "Non-binding draft options only; cannot confirm decisions automatically.",
    className: "border-amber-200 bg-amber-50 text-amber-900",
    icon: ListChecks,
  },
  human_confirmed: {
    label: "Human Confirmed",
    description: "Explicitly approved with recorded client confirmation.",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
    icon: UserCheck,
  },
  deterministic_scope: {
    label: "Deterministic Scope Assessment",
    description: "Computed deterministically from verified inputs without a fresh Gemini call.",
    className: "border-slate-200 bg-slate-100 text-slate-800",
    icon: Calculator,
  },
  manually_edited: {
    label: "Manually Edited",
    description: "Customized by your team and preserved across brief rebuilds.",
    className: "border-indigo-200 bg-indigo-50 text-indigo-800",
    icon: FileEdit,
  },
};

export function IntelligenceLabel({
  kind,
  className,
}: {
  kind: IntelligenceProvenanceKind;
  className?: string;
}) {
  const cfg = PROVENANCE_CONFIG[kind];
  const Icon = cfg.icon;
  return (
    <span
      title={cfg.description}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-tight",
        cfg.className,
        className
      )}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{cfg.label}</span>
    </span>
  );
}
