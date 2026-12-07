"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  HelpCircle,
  Lock,
  SearchCheck,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BackendConnectionStatus } from "@/components/status/BackendConnectionStatus";

export function LandingView() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
      {/* Hero */}
      <section className="mx-auto max-w-3xl text-center">
        <Badge variant="indigo" className="mb-4">
          Evidence-Grounded Project Scoping Intelligence
        </Badge>
        <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Understand the request before building the project.
        </h1>
        <p className="mt-5 text-lg leading-relaxed text-slate-600">
          Freelancers and small teams routinely receive informal client requests
          like{" "}
          <span className="font-medium text-slate-800">
            &ldquo;Build a modern e-commerce website quickly with payment
            integration.&rdquo;
          </span>{" "}
          BriefReady separates what the client explicitly confirmed from what is
          ambiguous or missing—so AI assumptions never masquerade as agreed scope.
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
          <Link href="/workspace">
            <Button size="lg" className="gap-2">
              <span>Analyse a Project Request</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>

        <div className="mx-auto mt-6 max-w-2xl">
          <BackendConnectionStatus />
        </div>
      </section>

      {/* Three-step how-it-works */}
      <section className="mt-16">
        <div className="mb-6 text-center">
          <h2 className="text-2xl font-semibold text-slate-900">
            How BriefReady Works
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Three disciplined steps from messy client message to an agreed,
            evidence-backed brief.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          <Card>
            <CardContent className="pt-6">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <SearchCheck className="h-5 w-5" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
                Step 1
              </p>
              <h3 className="mt-1 text-base font-semibold text-slate-900">
                Extract &amp; Verify Evidence
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Paste an original client message or email. Gemini identifies
                candidate requirements, and BriefReady verifies the extracted
                evidence against the original wording.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
                Step 2
              </p>
              <h3 className="mt-1 text-base font-semibold text-slate-900">
                Expose Gaps &amp; Assess Scope Readiness
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                BriefReady identifies unclear requirements, missing decisions,
                dependencies, contradictions, and potential risks, then uses the
                Scope Risk &amp; Readiness Meter to assess how complete the
                project scope is.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <FileCheck2 className="h-5 w-5" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
                Step 3
              </p>
              <h3 className="mt-1 text-base font-semibold text-slate-900">
                Clarify, Track Decisions &amp; Export Brief
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Prepare clarification questions, track actual client decisions
                through stages in the Decision Ledger until confirmed, rejected,
                or deferred, and produce an editable project brief.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Classification system */}
      <section className="mt-14">
        <div className="mb-6 text-center">
          <h2 className="text-2xl font-semibold text-slate-900">
            Evidence Classification System
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Never present an AI-generated assumption as a client-confirmed
            requirement.
          </p>
        </div>

        <div className="grid gap-5 md:grid-cols-3">
          <Card className="border-emerald-200 bg-emerald-50/40">
            <CardContent className="pt-6">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                <Badge variant="confirmed">CONFIRMED</Badge>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-700">
                Explicitly stated in the client&apos;s request and verified by
                an exact verbatim quotation in the original text.
              </p>
            </CardContent>
          </Card>

          <Card className="border-amber-200 bg-amber-50/40">
            <CardContent className="pt-6">
              <div className="flex items-center gap-2">
                <HelpCircle className="h-5 w-5 text-amber-700" />
                <Badge variant="unclear">UNCLEAR</Badge>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-700">
                Mentioned in the request, but lacks measurable criteria,
                boundaries, or technical specificity (e.g., &ldquo;modern&rdquo;,
                &ldquo;ASAP&rdquo;, or &ldquo;payment integration&rdquo;).
              </p>
            </CardContent>
          </Card>

          <Card className="border-red-200 bg-red-50/40">
            <CardContent className="pt-6">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-red-700" />
                <Badge variant="missing">MISSING</Badge>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-700">
                Critical scope, delivery, or ownership decisions absent from the
                request—reported without fabricated quotations.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Privacy & AI processing disclosure */}
      <section className="mt-14">
        <Card className="border-slate-200 bg-slate-50">
          <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-start">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-slate-700" />
            <div className="text-sm leading-relaxed text-slate-700">
              <p className="font-semibold text-slate-900">
                Privacy &amp; AI Processing Disclosure
              </p>
              <p className="mt-1">
                Your project request will be processed using the{" "}
                <strong>Google Gemini API</strong>. When using the Gemini Free
                Tier, submitted content may be used by Google to improve its
                products. Do not submit confidential client information unless
                you have permission to share it. BriefReady does not store
                submitted requests in a persistent database, avoids logging
                raw request text, and never exposes Gemini API credentials to
                the browser.
              </p>
            </div>
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
