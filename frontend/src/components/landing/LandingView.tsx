"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  ChevronRight,
  FileCheck2,
  FolderKanban,
  Gauge,
  HelpCircle,
  Lock,
  LogIn,
  MessageSquareMore,
  Scale,
  SearchCheck,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { IntelligenceLabel } from "@/components/ui/IntelligenceLabel";
import { BackendConnectionStatus } from "@/components/status/BackendConnectionStatus";
import { ReadinessGauge } from "@/components/readiness/ReadinessGauge";

const WORKFLOW_OVERVIEW = [
  {
    step: "1",
    stage: "Analyse",
    icon: SearchCheck,
    summary:
      "Extract candidate requirements with Gemini and verify every quote against original client wording.",
  },
  {
    step: "2",
    stage: "Clarify",
    icon: MessageSquareMore,
    summary:
      "Prepare targeted client questions for vague terms, missing decisions, and conflicting requests.",
  },
  {
    step: "3",
    stage: "Decide",
    icon: Scale,
    summary:
      "Track decisions through explicit lifecycle stages until Confirmed, Rejected, or Deferred.",
  },
  {
    step: "4",
    stage: "Assess",
    icon: Gauge,
    summary:
      "Measure scope completeness deterministically across four weighted dimensions and open blockers.",
  },
  {
    step: "5",
    stage: "Deliver",
    icon: CheckSquare,
    summary:
      "Build and export an editable brief that preserves manual edits and flags remaining open items.",
  },
];

export function LandingView() {
  const auth = useOptionalAuth();
  const cloudMode = Boolean(auth?.isSupabaseEnabled);
  const signedIn = Boolean(auth?.user);

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-14">
      {/* A. HERO */}
      <section className="mx-auto max-w-3xl text-center">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-indigo-700">
          BriefReady Intelligence
        </p>
        <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Understand the request before building the project.
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-slate-600">
          BriefReady transforms informal client requests into evidence-backed
          requirements, tracked decisions and measurable project scope.
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          {cloudMode && !signedIn ? (
            <>
              <Link href="/login">
                <Button size="lg" className="gap-2">
                  <LogIn className="h-4 w-4" />
                  <span>Sign In</span>
                </Button>
              </Link>
              <Link href="/signup">
                <Button size="lg" variant="outline" className="gap-2 bg-white">
                  <UserPlus className="h-4 w-4" />
                  <span>Create Account</span>
                </Button>
              </Link>
              <Link href="/login?redirectTo=%2Fprojects">
                <Button size="lg" variant="ghost" className="gap-1.5 text-indigo-700">
                  <span>Explore Demo / Example Project</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </>
          ) : cloudMode && signedIn ? (
            <>
              <Link href="/projects" prefetch={false}>
                <Button size="lg" className="gap-2">
                  <FolderKanban className="h-4 w-4" />
                  <span>Open Project Library</span>
                </Button>
              </Link>
              <Link href="/workspace" prefetch={false}>
                <Button size="lg" variant="outline" className="gap-2 bg-white">
                  <span>Start New Request</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </>
          ) : (
            <>
              <Link href="/workspace" prefetch={false}>
                <Button size="lg" className="gap-2">
                  <span>Start a Project</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link href="/workspace?sample=sample-vague-ecommerce" prefetch={false}>
                <Button size="lg" variant="outline" className="gap-2 bg-white">
                  <span>Try an Example</span>
                </Button>
              </Link>
            </>
          )}
        </div>

        <div className="mx-auto mt-6 max-w-2xl">
          <BackendConnectionStatus />
        </div>
      </section>

      {/* B. HOW IT WORKS — 5-Stage Workflow */}
      <section className="mt-16">
        <div className="mb-6 text-center">
          <h2 className="text-2xl font-semibold text-slate-900">
            How BriefReady Works
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Five structured workflow stages from raw client message to
            estimation-ready scope.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {WORKFLOW_OVERVIEW.map((item, idx) => {
            const Icon = item.icon;
            return (
              <Card key={item.stage} className="relative flex flex-col">
                <CardContent className="flex flex-1 flex-col pt-5">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                      <Icon className="h-4 w-4" />
                    </div>
                    {idx < WORKFLOW_OVERVIEW.length - 1 && (
                      <ChevronRight
                        aria-hidden="true"
                        className="hidden h-4 w-4 text-slate-300 lg:block"
                      />
                    )}
                  </div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600">
                    Stage {item.step}
                  </p>
                  <h3 className="mt-0.5 text-base font-semibold text-slate-900">
                    {item.stage}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">
                    {item.summary}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      {/* C. CORE DIFFERENTIATORS */}
      <section className="mt-14">
        <div className="mb-6 text-center">
          <h2 className="text-2xl font-semibold text-slate-900">
            Built for Scoping Accuracy
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Clear separation between AI extraction, verbatim client evidence,
            human confirmation, and deterministic checks.
          </p>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Differentiator 1: Evidence-First AI Analysis */}
          <Card className="flex flex-col">
            <CardContent className="flex flex-1 flex-col pt-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <IntelligenceLabel kind="evidence_verified" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-900">
                Evidence-First AI Analysis
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Gemini extracts candidate requirements, but BriefReady checks
                every supporting quotation character-for-character against the
                client&apos;s raw wording—flagging unverified claims, vague
                phrases, and conflicting statements.
              </p>
              <details className="mt-auto pt-4 text-xs text-slate-600">
                <summary className="cursor-pointer font-semibold text-indigo-700 hover:underline">
                  How provenance verification works
                </summary>
                <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 leading-relaxed">
                  Unverified AI text can never pass silently as confirmed scope.
                  Requirements stay marked Unclear or Missing until matched to
                  exact source offsets or confirmed by a client answer.
                </p>
              </details>
            </CardContent>
          </Card>

          {/* Differentiator 2: Decision Ledger */}
          <Card className="flex flex-col">
            <CardContent className="flex flex-1 flex-col pt-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <Scale className="h-5 w-5" />
                </div>
                <IntelligenceLabel kind="human_confirmed" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-900">
                Decision Ledger
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                A traceable register linking open gaps and questions directly to
                requirements—preserving evidence, client answers, notes, owners,
                and chronological history across six explicit lifecycle stages.
              </p>
              <details className="mt-auto pt-4 text-xs text-slate-600">
                <summary className="cursor-pointer font-semibold text-indigo-700 hover:underline">
                  View all 6 lifecycle stages &amp; confirmation rules
                </summary>
                <div className="mt-2 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 leading-relaxed">
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="neutral">1. Unresolved</Badge>
                    <Badge variant="indigo">2. Question Prepared</Badge>
                    <Badge variant="unclear">3. Awaiting Client</Badge>
                    <Badge variant="confirmed">4. Confirmed</Badge>
                    <Badge variant="missing">5. Rejected</Badge>
                    <Badge variant="neutral">6. Deferred</Badge>
                  </div>
                  <p>
                    AI options are non-binding. A decision can only become{" "}
                    <strong>Confirmed</strong> when an explicit non-empty
                    client response is recorded.
                  </p>
                </div>
              </details>
            </CardContent>
          </Card>

          {/* Differentiator 3: Scope Risk & Readiness Meter */}
          <Card className="flex flex-col">
            <CardContent className="flex flex-1 flex-col pt-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <Gauge className="h-5 w-5" />
                </div>
                <IntelligenceLabel kind="deterministic_scope" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-900">
                Scope Risk &amp; Readiness Meter
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Scores scope completeness from 0 to 100 using deterministic
                application logic (no extra Gemini calls) across four weighted
                dimensions, enforcing explicit caps for open risks and missing
                assessment data.
              </p>
              <details className="mt-auto pt-4 text-xs text-slate-600">
                <summary className="cursor-pointer font-semibold text-indigo-700 hover:underline">
                  View dimension weights &amp; readiness bands
                </summary>
                <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 leading-relaxed">
                  <p>
                    <strong>Weights:</strong> Scope Clarity (35%), Decision
                    Completeness (30%), Dependency Resolution (20%), Delivery
                    Definition (15%).
                  </p>
                  <p>
                    <strong>Bands:</strong> 0–39 Not Ready · 40–69 Needs
                    Clarification · 70–84 Ready for Estimation · 85–100 Ready
                    for Agreement.
                  </p>
                  <p className="text-slate-500">
                    Measures scope completeness—not probability of project
                    delivery success.
                  </p>
                </div>
              </details>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* D. PRODUCT PREVIEW — Real Component Language (Illustrative Sample Only) */}
      <section className="mt-14">
        <div className="mb-6 text-center">
          <div className="mb-2 inline-flex items-center gap-1.5">
            <Badge variant="neutral">Illustrative Workspace Preview</Badge>
          </div>
          <h2 className="text-2xl font-semibold text-slate-900">
            See BriefReady Intelligence in Action
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Representative sample output rendered with actual BriefReady UI
            components—no fabricated client data.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {/* Preview 1: Evidence Verification */}
          <Card>
            <CardContent className="space-y-3 pt-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-slate-500">
                    REQ-001
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900">
                    E-Commerce Storefront Deliverable
                  </h3>
                </div>
                <IntelligenceLabel kind="evidence_verified" />
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                &ldquo;Build a modern{" "}
                <mark className="rounded bg-indigo-100 px-1 py-0.5 font-medium text-indigo-900">
                  e-commerce website with payment integration
                </mark>
                &rdquo;
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <Badge variant="confirmed">CONFIRMED</Badge>
                <span>Matched verbatim at character offset 15–56</span>
              </div>
            </CardContent>
          </Card>

          {/* Preview 2: Decision Ledger Record */}
          <Card>
            <CardContent className="space-y-3 pt-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-indigo-700">
                    DEC-001
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Payment Gateway Provider
                  </h3>
                </div>
                <Badge variant="confirmed">Confirmed</Badge>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <IntelligenceLabel kind="ai_options_guardrail" />
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs text-slate-700">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-semibold text-emerald-900">
                    Client Confirmation Recorded
                  </span>
                  <IntelligenceLabel kind="human_confirmed" />
                </div>
                <p>
                  &ldquo;Confirmed: Stripe Checkout for credit cards and Apple
                  Pay.&rdquo;
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Preview 3: Genuine ReadinessGauge Component */}
          <Card>
            <CardContent className="pt-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Scope Readiness Gauge
                </h3>
                <IntelligenceLabel kind="deterministic_scope" />
              </div>
              <ReadinessGauge
                score={74}
                rawScore={78}
                classification="Ready for Estimation"
                blockerCapApplied={false}
              />
            </CardContent>
          </Card>

          {/* Preview 4: Editable Project Brief */}
          <Card>
            <CardContent className="space-y-3 pt-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileCheck2 className="h-4 w-4 text-indigo-600" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Editable Project Brief
                  </h3>
                </div>
                <IntelligenceLabel kind="manually_edited" />
              </div>
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <p>
                  <strong className="text-emerald-800">Confirmed Scope:</strong>{" "}
                  [DEC-001] Payment Gateway: Stripe Checkout for credit cards
                  and Apple Pay.
                </p>
                <p>
                  <strong className="text-amber-800">
                    Outstanding Decision:
                  </strong>{" "}
                  [MIS-002 - MEDIUM] Target Launch Milestone:{" "}
                  <em>To be confirmed</em>
                </p>
              </div>
              <p className="text-xs leading-relaxed text-slate-500">
                Manual section edits remain protected during deterministic brief
                rebuilds, surfacing merge conflicts clearly if newly confirmed
                scope arrives later.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* E. WHY BRIEFREADY + Classification & Privacy */}
      <section className="mt-14">
        <div className="mb-6 text-center">
          <h2 className="text-2xl font-semibold text-slate-900">
            Why BriefReady
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Designed around four practical engineering and client-governance
            safeguards.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="pt-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Evidence Traceability
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Every verified requirement maps directly back to exact substrings
                inside the client&apos;s submitted message.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Explicit Client Confirmation
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                AI suggestions stay non-binding; Confirmed ledger status
                strictly requires non-empty client agreement text.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Deterministic Completeness
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Weighted readiness scoring and critical blocker caps run
                deterministically in code—never hallucinated by an LLM.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Manual Edit Preservation
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Team-authored brief sections, merge-conflict choices, and
                deliverable checklist progress survive rebuilds and reloads.
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Classification Legend */}
        <div className="mt-6 grid gap-5 md:grid-cols-3">
          <Card className="border-emerald-200 bg-emerald-50/40">
            <CardContent className="pt-5">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                <Badge variant="confirmed">CONFIRMED</Badge>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-slate-700">
                Explicitly stated in the client&apos;s request and verified by
                an exact verbatim quotation, or confirmed in the Decision
                Ledger.
              </p>
            </CardContent>
          </Card>

          <Card className="border-amber-200 bg-amber-50/40">
            <CardContent className="pt-5">
              <div className="flex items-center gap-2">
                <HelpCircle className="h-5 w-5 text-amber-700" />
                <Badge variant="unclear">UNCLEAR</Badge>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-slate-700">
                Mentioned in the request, but lacks measurable criteria,
                boundaries, or technical specificity (e.g., &ldquo;modern&rdquo;,
                &ldquo;ASAP&rdquo;, or &ldquo;payment integration&rdquo;).
              </p>
            </CardContent>
          </Card>

          <Card className="border-red-200 bg-red-50/40">
            <CardContent className="pt-5">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-red-700" />
                <Badge variant="missing">MISSING</Badge>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-slate-700">
                Critical scope, delivery, or ownership decisions absent from the
                request—reported without fabricated quotations.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* F. FINAL CTA & Privacy Disclosure */}
      <section className="mt-14 space-y-6">
        <Card className="border-slate-800 bg-slate-900 text-white">
          <CardContent className="flex flex-col items-center justify-between gap-5 px-6 py-8 text-center sm:flex-row sm:text-left">
            <div className="max-w-xl">
              <h2 className="text-xl font-semibold text-white">
                Ready to scope a client request with verifiable evidence?
              </h2>
              <p className="mt-1 text-sm text-slate-300">
                Paste your own client message or load an illustrative sample to
                walk through Analysis, Decision Ledger, Readiness, and Brief
                export.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {cloudMode && !signedIn ? (
                <>
                  <Link href="/login">
                    <Button
                      size="lg"
                      className="gap-2 bg-indigo-600 text-white hover:bg-indigo-500"
                    >
                      <LogIn className="h-4 w-4" />
                      <span>Sign In</span>
                    </Button>
                  </Link>
                  <Link href="/signup">
                    <Button
                      size="lg"
                      variant="outline"
                      className="gap-2 border-slate-600 bg-slate-800 text-white hover:bg-slate-700"
                    >
                      <UserPlus className="h-4 w-4" />
                      <span>Create Account</span>
                    </Button>
                  </Link>
                </>
              ) : cloudMode && signedIn ? (
                <>
                  <Link href="/projects" prefetch={false}>
                    <Button
                      size="lg"
                      className="gap-2 bg-indigo-600 text-white hover:bg-indigo-500"
                    >
                      <FolderKanban className="h-4 w-4" />
                      <span>Open Project Library</span>
                    </Button>
                  </Link>
                  <Link href="/workspace" prefetch={false}>
                    <Button
                      size="lg"
                      variant="outline"
                      className="gap-2 border-slate-600 bg-slate-800 text-white hover:bg-slate-700"
                    >
                      <span>Start a Project</span>
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                </>
              ) : (
                <>
                  <Link href="/workspace" prefetch={false}>
                    <Button
                      size="lg"
                      className="gap-2 bg-indigo-600 text-white hover:bg-indigo-500"
                    >
                      <span>Start a Project</span>
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                  <Link href="/workspace?sample=sample-vague-ecommerce" prefetch={false}>
                    <Button
                      size="lg"
                      variant="outline"
                      className="border-slate-600 bg-slate-800 text-white hover:bg-slate-700"
                    >
                      <span>Try an Example</span>
                    </Button>
                  </Link>
                </>
              )}
            </div>
          </CardContent>
        </Card>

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
                submitted requests in a persistent server database, avoids
                logging raw request text, and never exposes Gemini API
                credentials to the browser.
              </p>
            </div>
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
