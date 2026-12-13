"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  CheckSquare,
  FileText,
  Gauge,
  LayoutDashboard,
  MessageSquareMore,
  Scale,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { formatSyncStatusLabel } from "@/components/status/CapabilityStatusPanel";
import { cn } from "@/lib/utils";

export interface StageNavLink {
  href: string;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  requiresAnalysis: boolean;
}

export interface StageNavGroup {
  stage: string;
  items: StageNavLink[];
}

export const WORKSPACE_STAGE_GROUPS: StageNavGroup[] = [
  {
    stage: "1. Analyse",
    items: [
      {
        href: "/workspace",
        label: "Request Workspace",
        mobileLabel: "1. Workspace",
        icon: FileText,
        requiresAnalysis: false,
      },
      {
        href: "/dashboard",
        label: "Intelligence Dashboard",
        mobileLabel: "1. Dashboard",
        icon: LayoutDashboard,
        requiresAnalysis: true,
      },
    ],
  },
  {
    stage: "2. Clarify",
    items: [
      {
        href: "/clarifications",
        label: "Clarifications",
        mobileLabel: "2. Clarifications",
        icon: MessageSquareMore,
        requiresAnalysis: true,
      },
    ],
  },
  {
    stage: "3. Decide",
    items: [
      {
        href: "/decisions",
        label: "Decision Ledger",
        mobileLabel: "3. Decision Ledger",
        icon: Scale,
        requiresAnalysis: true,
      },
    ],
  },
  {
    stage: "4. Assess",
    items: [
      {
        href: "/readiness",
        label: "Risk & Readiness",
        mobileLabel: "4. Risk & Readiness",
        icon: Gauge,
        requiresAnalysis: true,
      },
    ],
  },
  {
    stage: "5. Deliver",
    items: [
      {
        href: "/brief",
        label: "Project Brief",
        mobileLabel: "5. Project Brief",
        icon: CheckSquare,
        requiresAnalysis: true,
      },
    ],
  },
];

export const FLAT_STAGE_LINKS: StageNavLink[] = WORKSPACE_STAGE_GROUPS.flatMap(
  (g) => g.items
);

export function WorkspaceSidebar() {
  const pathname = usePathname();
  const {
    analysis,
    projectTitle,
    clarificationResponses,
    decisionLedger,
    readinessAssessment,
    checklist,
    isCloudAuthEnabled,
    cloudSyncStatus,
  } = useAnalysis();

  const reqCount = analysis?.requirements.length ?? 0;
  const openClarifications = analysis
    ? analysis.clarification_questions.filter(
        (q) => !clarificationResponses[q.id]?.confirmedByClient
      ).length
    : 0;
  const confirmedDecisions = decisionLedger.filter(
    (d) => d.status === "Confirmed"
  ).length;
  const completedDeliverables = checklist.filter((c) => c.completed).length;
  const syncInfo = formatSyncStatusLabel(cloudSyncStatus, isCloudAuthEnabled);

    const stageItems = [
      {
        stage: "1. Analyse",
        href: analysis ? "/dashboard" : "/workspace",
        matchPaths: ["/workspace", "/dashboard"],
        label: analysis ? "Analyse & Review" : "Analyse Request",
        mobileLabel: "1. Analyse",
        icon: analysis ? LayoutDashboard : FileText,
        requiresAnalysis: false,
        meta: analysis ? `${reqCount} reqs` : "Start here",
      },
      {
        stage: "2. Clarify",
        href: "/clarifications",
        matchPaths: ["/clarifications"],
        label: "Clarifications",
        mobileLabel: "2. Clarify",
        icon: MessageSquareMore,
        requiresAnalysis: true,
        meta: !analysis
          ? "—"
          : openClarifications === 0
          ? "Answered"
          : `${openClarifications} open`,
      },
      {
        stage: "3. Decide",
        href: "/decisions",
        matchPaths: ["/decisions"],
        label: "Decision Ledger",
        mobileLabel: "3. Decide",
        icon: Scale,
        requiresAnalysis: true,
        meta: !analysis
          ? "—"
          : `${confirmedDecisions}/${decisionLedger.length}`,
      },
      {
        stage: "4. Assess",
        href: "/readiness",
        matchPaths: ["/readiness"],
        label: "Risk & Readiness",
        mobileLabel: "4. Assess",
        icon: Gauge,
        requiresAnalysis: true,
        meta: !analysis
          ? "—"
          : readinessAssessment
          ? `${readinessAssessment.overall_score}/100`
          : null,
      },
      {
        stage: "5. Deliver",
        href: "/brief",
        matchPaths: ["/brief"],
        label: "Project Brief",
        mobileLabel: "5. Deliver",
        icon: CheckSquare,
        requiresAnalysis: true,
        meta: !analysis
          ? "—"
          : `${completedDeliverables}/${checklist.length}`,
      },
    ];

  return (
    <>
      {/* Desktop persistent compact sidebar (5 clear stages) */}
      <aside className="hidden w-60 shrink-0 border-r border-slate-200 bg-white md:flex md:flex-col print:hidden">
        <div className="border-b border-slate-100 p-4">
          <Link
            href="/projects"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-indigo-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Project Library
          </Link>
          <div className="mt-2.5">
            <p className="truncate text-sm font-semibold text-slate-900">
              {analysis
                ? projectTitle || analysis.project_type || "Untitled Project"
                : "New Scoping Project"}
            </p>
            <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
              <span className="truncate">
                {analysis ? analysis.project_type : "Draft workspace"}
              </span>
              {analysis && (
                <span
                  className={cn(
                    "font-medium",
                    syncInfo.tone === "emerald"
                      ? "text-emerald-700"
                      : syncInfo.tone === "rose"
                      ? "text-rose-700"
                      : syncInfo.tone === "amber"
                      ? "text-amber-700"
                      : "text-slate-600"
                  )}
                >
                  {syncInfo.label}
                </span>
              )}
            </div>
          </div>
        </div>

        <nav
          aria-label="Primary"
          className="flex-1 space-y-1.5 overflow-y-auto p-3"
        >
          {stageItems.map((item) => {
            const Icon = item.icon;
            const isActive = pathname ? item.matchPaths.includes(pathname) : false;
            const disabled = item.requiresAnalysis && !analysis;

            return (
              <div key={item.stage} className="space-y-0.5">
                <p className="px-2.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {item.stage}
                </p>
                <Link
                  href={disabled ? "/workspace" : item.href}
                  aria-disabled={disabled}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors",
                    isActive
                      ? "bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200"
                      : disabled
                      ? "cursor-not-allowed text-slate-400"
                      : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                  )}
                >
                  <span className="flex items-center gap-2 truncate">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.meta && (
                    <span
                      className={cn(
                        "shrink-0 text-[10px] font-medium",
                        isActive ? "text-indigo-700" : "text-slate-400"
                      )}
                    >
                      {item.meta}
                    </span>
                  )}
                </Link>
              </div>
            );
          })}
        </nav>
      </aside>

      {/* Mobile horizontal stage switcher */}
      <nav
        aria-label="Mobile Navigation"
        className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 md:hidden print:hidden"
      >
        <Link
          href="/projects"
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700"
        >
          <ArrowLeft className="h-3 w-3" />
          Library
        </Link>
        {stageItems.map((item) => {
          const Icon = item.icon;
          const isActive = pathname ? item.matchPaths.includes(pathname) : false;
          const disabled = item.requiresAnalysis && !analysis;
          return (
            <Link
              key={item.stage}
              href={disabled ? "/workspace" : item.href}
              aria-disabled={disabled}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium",
                isActive
                  ? "bg-indigo-600 text-white"
                  : disabled
                  ? "text-slate-400"
                  : "text-slate-600 hover:bg-slate-100"
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{item.mobileLabel}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
