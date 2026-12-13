"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  X,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { Button } from "@/components/ui/button";

interface GuideStep {
  number: number;
  title: string;
  body: string;
  detail: string;
  href: string;
  ctaLabel: string;
}

const GUIDE_STEPS: GuideStep[] = [
  {
    number: 1,
    title: "What BriefReady Does",
    body: "BriefReady turns informal client emails, chat transcripts, or discovery notes into verifiable requirements, tracked decisions, measurable readiness, and an editable brief.",
    detail:
      "Every extracted requirement stays linked to exact verbatim wording from the original request so nothing is assumed without visibility.",
    href: "/projects",
    ctaLabel: "Open Project Library",
  },
  {
    number: 2,
    title: "Start or Reopen a Project",
    body: "Your Project Library holds saved scoping projects, archive state, portable backups, and deterministic Example Projects.",
    detail:
      "Reopening a project loads the complete request, Decision Ledger, and edited brief directly without making a fresh Gemini request.",
    href: "/projects",
    ctaLabel: "Go to Project Library",
  },
  {
    number: 3,
    title: "Paste or Import a Client Request",
    body: "In Stage 1 (Analyse), paste the raw client email or import a .txt, .md, .docx, or text-based .pdf transcript.",
    detail:
      "Review and edit imported wording first. Gemini only runs when you explicitly click Analyse Request.",
    href: "/workspace",
    ctaLabel: "Go to Request Workspace",
  },
  {
    number: 4,
    title: "Inspect Evidence-Backed Extraction",
    body: "Requirements are categorised as Confirmed, Unclear, or Missing and checked deterministically against exact substrings.",
    detail:
      "Click any requirement to highlight the supporting phrase inside the original message, and inspect detected ambiguities or contradictions.",
    href: "/dashboard",
    ctaLabel: "Go to Analysis Review",
  },
  {
    number: 5,
    title: "Prepare Clarifications",
    body: "Stage 2 (Clarify) turns unclear requirements and missing information into prioritised client questions.",
    detail:
      "Copy client-ready wording, keep internal team notes separate, and record client answers as they arrive.",
    href: "/clarifications",
    ctaLabel: "Go to Clarifications",
  },
  {
    number: 6,
    title: "Track Accountable Decisions",
    body: "Stage 3 (Decide) logs every open scope decision across six statuses: Unresolved, Question Prepared, Awaiting Client, Confirmed, Rejected, or Deferred.",
    detail:
      "AI suggestions cannot auto-confirm a decision—marking a decision Confirmed strictly requires non-empty client confirmation text.",
    href: "/decisions",
    ctaLabel: "Go to Decision Ledger",
  },
  {
    number: 7,
    title: "Assess Scope Completeness",
    body: "Stage 4 (Assess) calculates a deterministic 0–100 score across Scope Clarity (35%), Decision Completeness (30%), Dependency Resolution (20%), and Delivery Definition (15%).",
    detail:
      "Important: The readiness score measures scope completeness and closure—never the probability of project success.",
    href: "/readiness",
    ctaLabel: "Go to Risk & Readiness",
  },
  {
    number: 8,
    title: "Edit & Export the Project Brief",
    body: "Stage 5 (Deliver) combines confirmed decisions into an editable brief and deliverables checklist while protecting manual edits.",
    detail:
      "Export briefs or complete project reports (.pdf print, .docx, .md, .txt) or download a restorable .briefready.json backup.",
    href: "/brief",
    ctaLabel: "Go to Project Brief",
  },
];

export function OnboardingGuideModal() {
  const { onboardingOpen, setOnboardingOpen, dismissOnboarding } = useAnalysis();
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (!onboardingOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dismissOnboarding();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onboardingOpen, dismissOnboarding]);

  if (!onboardingOpen) return null;

  const current = GUIDE_STEPS[stepIdx];
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === GUIDE_STEPS.length - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-guide-title"
      data-testid="onboarding-guide-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
              <BookOpen className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                BriefReady Walkthrough · Step {current.number} of{" "}
                {GUIDE_STEPS.length}
              </p>
              <h2
                id="onboarding-guide-title"
                className="text-base font-semibold text-slate-900"
              >
                {current.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close walkthrough"
            onClick={() => setOnboardingOpen(false)}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Minimal clickable step index */}
        <div className="mt-3 flex flex-wrap gap-1">
          {GUIDE_STEPS.map((step, i) => (
            <button
              key={step.number}
              type="button"
              onClick={() => setStepIdx(i)}
              aria-label={`Go to step ${step.number}: ${step.title}`}
              className={`h-2 flex-1 rounded-full transition-colors ${
                i === stepIdx
                  ? "bg-indigo-600"
                  : i < stepIdx
                  ? "bg-indigo-200"
                  : "bg-slate-200"
              }`}
            />
          ))}
        </div>

        <div className="mt-5 space-y-3 text-sm leading-relaxed text-slate-700">
          <p className="font-medium text-slate-900">{current.body}</p>
          <p className="text-xs text-slate-600">{current.detail}</p>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={dismissOnboarding}
            >
              Skip Guide
            </Button>
            <Link
              href={current.href}
              onClick={() => setOnboardingOpen(false)}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
            >
              {current.ctaLabel} →
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isFirst}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              className="gap-1"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </Button>
            {isLast ? (
              <Button
                type="button"
                size="sm"
                onClick={dismissOnboarding}
              >
                Finish Guide
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  setStepIdx((i) => Math.min(GUIDE_STEPS.length - 1, i + 1))
                }
                className="gap-1"
              >
                Next
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
