"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CheckSquare,
  FileText,
  Gauge,
  LayoutDashboard,
  MessageSquareMore,
  Scale,
  Sparkles,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

interface NavDestination {
  href: string;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  requiresAnalysis: boolean;
}

interface NavStageGroup {
  stage: string;
  items: NavDestination[];
}

const NAV_STAGE_GROUPS: NavStageGroup[] = [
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

const FLAT_NAV_ITEMS: NavDestination[] = NAV_STAGE_GROUPS.flatMap(
  (group) => group.items
);

export function Navbar() {
  const pathname = usePathname();
  const { analysis, backendHealth, connectionState } = useAnalysis();

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
      {/* Row 1: Brand Identity + Runtime Status Badges */}
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Sparkles className="h-4 w-4" />
          </span>
          <span>BriefReady</span>
        </Link>

        <div className="flex items-center gap-2">
          {analysis?.mode === "sample_demo" && (
            <Badge variant="unclear">Sample Demo Mode</Badge>
          )}
          {analysis?.mode === "live_gemini" && (
            <Badge variant="confirmed">Live Gemini Analysis</Badge>
          )}
          {backendHealth === null ? (
            <Badge variant="neutral">
              {connectionState === "connecting" ? "Waking API..." : "API Offline"}
            </Badge>
          ) : backendHealth.gemini_configured ? (
            <Badge variant="indigo">
              Gemini Ready
              {backendHealth.gemini_model
                ? ` (${backendHealth.gemini_model})`
                : ""}
            </Badge>
          ) : (
            <Badge variant="unclear">Gemini Key Unset</Badge>
          )}
        </div>
      </div>

      {/* Row 2 (Desktop): 5 Clear Workflow Stages */}
      <div className="hidden border-t border-slate-100 bg-slate-50/60 md:block">
        <nav
          aria-label="Primary"
          className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-1.5 sm:px-6"
        >
          {NAV_STAGE_GROUPS.map((group) => {
            const stageActive = group.items.some(
              (item) => pathname === item.href
            );
            return (
              <div
                key={group.stage}
                className={cn(
                  "flex items-center gap-1 rounded-lg border px-2 py-1",
                  stageActive
                    ? "border-indigo-200 bg-white shadow-sm"
                    : "border-slate-200/80 bg-white/70"
                )}
              >
                <span className="px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  {group.stage}
                </span>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = pathname === item.href;
                  const disabled = item.requiresAnalysis && !analysis;
                  return (
                    <Link
                      key={item.href}
                      href={disabled ? "/workspace" : item.href}
                      aria-disabled={disabled}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors",
                        isActive
                          ? "bg-indigo-600 text-white shadow-sm"
                          : disabled
                          ? "cursor-not-allowed text-slate-400"
                          : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                      )}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>
      </div>

      <nav
        aria-label="Mobile Navigation"
        className="flex items-center gap-1 overflow-x-auto border-t border-slate-100 px-4 py-2 md:hidden"
      >
        {FLAT_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.href;
          const disabled = item.requiresAnalysis && !analysis;
          return (
            <Link
              key={item.href}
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
    </header>
  );
}
