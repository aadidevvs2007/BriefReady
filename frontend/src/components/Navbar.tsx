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

const NAV_ITEMS = [
  { href: "/workspace", label: "Request Workspace", icon: FileText, requiresAnalysis: false },
  { href: "/dashboard", label: "Intelligence Dashboard", icon: LayoutDashboard, requiresAnalysis: true },
  { href: "/decisions", label: "Decision Ledger", icon: Scale, requiresAnalysis: true },
  { href: "/readiness", label: "Risk & Readiness", icon: Gauge, requiresAnalysis: true },
  { href: "/clarifications", label: "Clarifications", icon: MessageSquareMore, requiresAnalysis: true },
  { href: "/brief", label: "Project Brief", icon: CheckSquare, requiresAnalysis: true },
];

export function Navbar() {
  const pathname = usePathname();
  const { analysis, backendHealth, connectionState } = useAnalysis();

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Sparkles className="h-4 w-4" />
            </span>
            <span>BriefReady</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href;
              const disabled = item.requiresAnalysis && !analysis;
              return (
                <Link
                  key={item.href}
                  href={disabled ? "/workspace" : item.href}
                  aria-disabled={disabled}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-indigo-50 text-indigo-700"
                      : disabled
                      ? "cursor-not-allowed text-slate-400"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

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
              Gemini Ready{backendHealth.gemini_model ? ` (${backendHealth.gemini_model})` : ""}
            </Badge>
          ) : (
            <Badge variant="unclear">Gemini Key Unset</Badge>
          )}
        </div>
      </div>

      <nav
        aria-label="Mobile Navigation"
        className="flex items-center gap-1 overflow-x-auto border-t border-slate-100 px-4 py-2 md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.href;
          const disabled = item.requiresAnalysis && !analysis;
          return (
            <Link
              key={item.href}
              href={disabled ? "/workspace" : item.href}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium",
                isActive
                  ? "bg-indigo-50 text-indigo-700"
                  : disabled
                  ? "text-slate-400"
                  : "text-slate-600 hover:bg-slate-100"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
