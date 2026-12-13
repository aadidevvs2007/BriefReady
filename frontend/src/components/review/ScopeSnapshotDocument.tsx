"use client";

import React from "react";
import {
  CalendarClock,
  CheckCircle2,
  CircleHelp,
  ClipboardCheck,
  FileText,
  ListChecks,
  MessageSquare,
  Quote,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { ClientReviewSnapshotPayload } from "@/types/analysis";

function requirementStatusMeta(status: "CONFIRMED" | "UNCLEAR" | "MISSING"): {
  label: string;
  variant: "confirmed" | "unclear" | "missing";
} {
  switch (status) {
    case "CONFIRMED":
      return { label: "Confirmed Scope", variant: "confirmed" };
    case "MISSING":
      return { label: "Needs Details", variant: "missing" };
    default:
      return { label: "Needs Clarification", variant: "unclear" };
  }
}

function decisionStatusVariant(
  status: string
): "confirmed" | "unclear" | "missing" | "neutral" {
  if (status === "Confirmed") return "confirmed";
  if (status === "Rejected" || status === "Deferred") return "neutral";
  if (status === "Unresolved") return "missing";
  return "unclear";
}

export function ScopeSnapshotDocument({
  snapshot,
  snapshotVersion,
  onSelectTarget,
  headingLevel = "h2",
}: {
  snapshot: ClientReviewSnapshotPayload;
  snapshotVersion?: number;
  onSelectTarget?: (targetValue: string) => void;
  headingLevel?: "h2" | "h3";
}) {
  const Heading = headingLevel;
  const confirmedReqsCount = snapshot.requirements.filter(
    (r) => r.status === "CONFIRMED"
  ).length;
  const openReqsCount = snapshot.requirements.length - confirmedReqsCount;
  const openDecisionsCount = snapshot.decisions_for_review.filter(
    (d) => d.status !== "Confirmed" && !d.client_response.trim()
  ).length;
  const hasConstraintsOrResponsibilities =
    snapshot.constraints_and_deadlines.length > 0 ||
    snapshot.responsibilities.length > 0;

  let sectionNum = 1;
  const overviewNum = sectionNum++;
  const reqNum = snapshot.requirements.length > 0 ? sectionNum++ : null;
  const delNum = snapshot.deliverables.length > 0 ? sectionNum++ : null;
  const decNum =
    snapshot.decisions_for_review.length > 0 ? sectionNum++ : null;
  const constraintsNum = hasConstraintsOrResponsibilities ? sectionNum++ : null;

  return (
    <div className="space-y-5">
      {/* Project Overview & Review Instructions */}
      <Card>
        <CardHeader className="border-b border-slate-100 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Heading className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <FileText className="h-4 w-4 text-slate-600" />
              <span>{overviewNum}. Project Overview</span>
            </Heading>
            {typeof snapshotVersion === "number" && (
              <span className="text-xs text-slate-500">
                Frozen Scope Snapshot v{snapshotVersion}
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4 pt-4 text-sm leading-relaxed text-slate-700">
          {snapshot.review_instructions.trim() && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3.5 text-xs leading-relaxed text-indigo-950">
              <p className="font-semibold text-indigo-950">
                Note from project owner
              </p>
              <p className="mt-1 whitespace-pre-wrap">
                {snapshot.review_instructions}
              </p>
            </div>
          )}

          <p className="whitespace-pre-wrap text-slate-800">
            {snapshot.project_overview || "No project overview text provided."}
          </p>

          {snapshot.project_objectives.length > 0 && (
            <div className="border-t border-slate-100 pt-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Project Objectives
              </p>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
                {snapshot.project_objectives.map((obj, idx) => (
                  <li key={idx}>{obj}</li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Requirements & Verified Request Evidence */}
      {reqNum !== null && (
        <Card>
          <CardHeader className="border-b border-slate-100 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Heading className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <ClipboardCheck className="h-4 w-4 text-slate-600" />
                <span>
                  {reqNum}. Requirements &amp; Source Wording (
                  {snapshot.requirements.length})
                </span>
              </Heading>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="confirmed">
                  {confirmedReqsCount} Confirmed
                </Badge>
                {openReqsCount > 0 && (
                  <Badge variant="unclear">
                    {openReqsCount} Needs Clarification
                  </Badge>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-4">
            {snapshot.requirements.map((req) => {
              const statusMeta = requirementStatusMeta(req.status);
              return (
                <article
                  key={req.id}
                  className="rounded-lg border border-slate-200 bg-white p-4 text-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="whitespace-nowrap font-mono text-xs text-slate-500">
                          {req.id}
                        </span>
                        <h3 className="font-semibold text-slate-900">
                          {req.title}
                        </h3>
                        {req.category && (
                          <Badge variant="neutral" className="capitalize">
                            {req.category.replace(/_/g, " ")}
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm leading-relaxed text-slate-700">
                        {req.description}
                      </p>
                    </div>
                    <Badge variant={statusMeta.variant} className="shrink-0">
                      {statusMeta.label}
                    </Badge>
                  </div>

                  {req.evidence_quote && (
                    <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <p className="flex items-center gap-1.5 font-medium text-slate-600">
                        <Quote className="h-3.5 w-3.5 text-slate-500" />
                        <span>From the original request:</span>
                      </p>
                      <p className="mt-1 italic text-slate-700">
                        &ldquo;{req.evidence_quote}&rdquo;
                      </p>
                    </div>
                  )}

                  {onSelectTarget && (
                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        onClick={() => onSelectTarget(`requirement:${req.id}`)}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                      >
                        <MessageSquare className="h-3 w-3" />
                        <span>Comment on {req.id}</span>
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Expected Deliverables */}
      {delNum !== null && (
        <Card>
          <CardHeader className="border-b border-slate-100 py-4">
            <Heading className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <ListChecks className="h-4 w-4 text-slate-600" />
              <span>
                {delNum}. Expected Deliverables ({snapshot.deliverables.length})
              </span>
            </Heading>
          </CardHeader>
          <CardContent className="pt-4">
            <ul className="space-y-2.5 text-sm">
              {snapshot.deliverables.map((del) => (
                <li
                  key={del.id}
                  className="flex flex-col gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    {del.confirmed ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <CircleHelp className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    )}
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900">
                        <span className="mr-1.5 whitespace-nowrap font-mono text-xs text-slate-500">
                          {del.id}
                        </span>
                        {del.title}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-6 sm:pl-0">
                    {typeof del.estimated_hours === "number" && (
                      <Badge variant="neutral">
                        {del.estimated_hours} est. hrs
                      </Badge>
                    )}
                    <Badge variant={del.confirmed ? "confirmed" : "unclear"}>
                      {del.status_label}
                    </Badge>
                    {onSelectTarget && (
                      <button
                        type="button"
                        onClick={() => onSelectTarget(`deliverable:${del.id}`)}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                      >
                        <MessageSquare className="h-3 w-3" />
                        <span>Comment</span>
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* Decisions Requiring Client Input */}
      {decNum !== null && (
        <Card>
          <CardHeader className="border-b border-slate-100 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Heading className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <CircleHelp className="h-4 w-4 text-slate-600" />
                <span>
                  {decNum}. Decisions Requiring Client Input (
                  {snapshot.decisions_for_review.length})
                </span>
              </Heading>
              {openDecisionsCount > 0 && (
                <Badge variant="unclear">
                  {openDecisionsCount} Awaiting Input
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-4">
            {snapshot.decisions_for_review.map((dec) => {
              const needsInput =
                dec.status !== "Confirmed" && !dec.client_response.trim();
              return (
                <article
                  key={dec.id}
                  className={`rounded-lg border p-4 text-sm ${
                    needsInput
                      ? "border-amber-200 bg-amber-50/30"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="whitespace-nowrap font-mono text-xs text-slate-500">
                          {dec.id}
                        </span>
                        <h3 className="font-semibold text-slate-900">
                          {dec.title}
                        </h3>
                        {dec.category && (
                          <Badge variant="neutral">{dec.category}</Badge>
                        )}
                      </div>
                      {dec.decision_summary && (
                        <p className="text-xs text-slate-600">
                          {dec.decision_summary}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {needsInput && (
                        <Badge variant="missing">Input Needed</Badge>
                      )}
                      <Badge variant={decisionStatusVariant(dec.status)}>
                        {dec.status}
                      </Badge>
                    </div>
                  </div>

                  {dec.clarification_question && (
                    <div className="mt-2.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800">
                      <span className="font-semibold text-slate-900">
                        Clarification question:{" "}
                      </span>
                      {dec.clarification_question}
                    </div>
                  )}

                  {dec.client_response && (
                    <div className="mt-2.5 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
                      <span className="font-semibold">Recorded response: </span>
                      {dec.client_response}
                    </div>
                  )}

                  {onSelectTarget && (
                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        onClick={() => onSelectTarget(`decision:${dec.id}`)}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                      >
                        <MessageSquare className="h-3 w-3" />
                        <span>
                          {needsInput
                            ? `Answer ${dec.id}`
                            : `Comment on ${dec.id}`}
                        </span>
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
            <p className="text-xs text-slate-500">
              Individual decision answers and scope approvals are reviewed by
              the project owner before updating the final Decision Ledger.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Constraints, Deadlines & Responsibilities */}
      {constraintsNum !== null && (
        <Card>
          <CardHeader className="border-b border-slate-100 py-4">
            <Heading className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <CalendarClock className="h-4 w-4 text-slate-600" />
              <span>
                {constraintsNum}. Constraints, Deadlines &amp; Responsibilities
              </span>
            </Heading>
          </CardHeader>
          <CardContent className="grid gap-5 pt-4 sm:grid-cols-2">
            {snapshot.constraints_and_deadlines.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Constraints &amp; Deadlines
                </p>
                <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
                  {snapshot.constraints_and_deadlines.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            {snapshot.responsibilities.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Responsibilities
                </p>
                <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
                  {snapshot.responsibilities.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
