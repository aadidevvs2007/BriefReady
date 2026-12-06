"use client";

import Link from "next/link";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileEdit,
  UserCheck,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { useClipboard } from "@/hooks/useClipboard";
import { formatClarificationQuestionsText } from "@/lib/exportBrief";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

function priorityVariant(priority: "HIGH" | "MEDIUM" | "LOW") {
  if (priority === "HIGH") return "missing";
  if (priority === "MEDIUM") return "unclear";
  return "neutral";
}

export function ClarificationWorkspace() {
  const {
    analysis,
    clarificationResponses,
    decisionLedger,
    connectionState,
    setSelectedDecisionId,
    updateDeveloperNote,
    selectSuggestedOption,
    updateClientResponseDraft,
    confirmClientResponse,
  } = useAnalysis();
  const isBackendReady = connectionState === "ready";
  const { copiedKey, copyText } = useClipboard();

  if (!analysis) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <Card>
          <CardContent className="space-y-4 py-10 text-center">
            <h1 className="text-xl font-semibold text-slate-900">
              No Active Clarification Questions
            </h1>
            <p className="text-sm text-slate-600">
              Analyse a project request first to generate prioritised client
              clarification questions.
            </p>
            <Link href="/workspace">
              <Button>Go to Request Workspace</Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  const handleCopyQuestions = async () => {
    const formatted = formatClarificationQuestionsText(
      analysis.clarification_questions,
      clarificationResponses,
      false
    );
    await copyText(formatted, "questions");
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Client Clarification Workspace
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Review prioritised questions, draft private developer notes, and
            explicitly record client-confirmed responses before updating the
            working brief.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={handleCopyQuestions}
          >
            {copiedKey === "questions" ? (
              <>
                <Check className="h-4 w-4 text-emerald-600" />
                <span>Copied Questions</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                <span>Copy Client Questions</span>
              </>
            )}
          </Button>
          <Link href="/decisions">
            <Button type="button" variant="outline">
              Decision Ledger
            </Button>
          </Link>
          <Link href="/brief">
            <Button className="gap-1.5">
              <span>Review Project Brief</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      </div>

      <Alert variant="info" className="mb-6">
        <strong>Provenance rule:</strong> Developer personal notes and
        suggested answer options never alter the agreed project brief until you
        explicitly mark a response as <strong>Confirmed by Client</strong>.
      </Alert>

      {analysis.clarification_questions.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-sm text-slate-600">
            No outstanding clarification questions were generated for this
            request.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-5">
          {analysis.clarification_questions.map((q) => {
            const state = clarificationResponses[q.id] ?? {
              developerNote: "",
              selectedSuggestion: "",
              clientResponseDraft: "",
              confirmedByClient: false,
              confirmedResponse: "",
              confirmedAt: null,
            };

            return (
              <Card
                key={q.id}
                className={
                  state.confirmedByClient
                    ? "border-emerald-300"
                    : "border-slate-200"
                }
              >
                <CardHeader>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-500">
                          {q.id}
                        </span>
                        <Badge variant={priorityVariant(q.priority)}>
                          {q.priority} Priority
                        </Badge>
                        {q.related_decision_id && (
                          <Badge variant="neutral">
                            Decision: {q.related_decision_id}
                          </Badge>
                        )}
                        {q.related_requirement_ids.map((rid) => (
                          <Badge key={rid} variant="indigo">
                            {rid}
                          </Badge>
                        ))}
                        {state.confirmedByClient && (
                          <Badge variant="confirmed">
                            Confirmed by Client
                          </Badge>
                        )}
                      </div>
                      <CardTitle className="text-base">{q.question}</CardTitle>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    <strong>Why this matters:</strong> {q.reason}
                  </p>
                </CardHeader>

                <CardContent className="space-y-4">
                  {/* Suggested options (never auto-selected) */}
                  {q.suggested_options.length > 0 && (
                    <div>
                      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Suggested Answer Options (Optional — click to draft)
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {q.suggested_options.map((option) => {
                          const selected = state.selectedSuggestion === option;
                          return (
                            <button
                              key={option}
                              type="button"
                              onClick={() => selectSuggestedOption(q.id, option)}
                              className={`rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                                selected
                                  ? "border-indigo-500 bg-indigo-50 font-medium text-indigo-800"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              {option}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="grid gap-4 md:grid-cols-2">
                    {/* Developer's personal note */}
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <label
                        htmlFor={`dev-note-${q.id}`}
                        className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700"
                      >
                        <FileEdit className="h-3.5 w-3.5 text-slate-500" />
                        <span>Developer Personal Notes (Internal Only)</span>
                      </label>
                      <Textarea
                        id={`dev-note-${q.id}`}
                        rows={3}
                        value={state.developerNote}
                        onChange={(e) =>
                          updateDeveloperNote(q.id, e.target.value)
                        }
                        placeholder="Internal estimate notes, technical questions, or reminders (never treated as client approval)..."
                        className="bg-white text-xs"
                      />
                    </div>

                    {/* Client-confirmed answer workflow */}
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
                      <label
                        htmlFor={`client-resp-${q.id}`}
                        className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-900"
                      >
                        <UserCheck className="h-3.5 w-3.5 text-emerald-700" />
                        <span>Client Response (Requires Explicit Confirmation)</span>
                      </label>
                      <Textarea
                        id={`client-resp-${q.id}`}
                        rows={3}
                        value={state.clientResponseDraft}
                        onChange={(e) =>
                          updateClientResponseDraft(q.id, e.target.value)
                        }
                        placeholder="Record the client's actual answer before confirming..."
                        className="bg-white text-xs"
                      />
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={!isBackendReady || !state.clientResponseDraft.trim()}
                          onClick={() => confirmClientResponse(q.id)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>
                            {state.confirmedByClient
                              ? "Update Confirmed Client Answer"
                              : "Mark Confirmed by Client & Update Brief"}
                          </span>
                        </Button>
                        {!isBackendReady && (
                          <span className="text-xs font-medium text-indigo-800">
                            Demo server is still connecting — brief updates will enable automatically once ready.
                          </span>
                        )}
                        {state.confirmedByClient && state.confirmedResponse && (
                          <span className="text-xs font-medium text-emerald-800">
                            Recorded in brief
                          </span>
                        )}
                      </div>
                      {(() => {
                        const linkedDec = decisionLedger.find(
                          (d) => d.linkedQuestionId === q.id
                        );
                        if (!linkedDec) return null;
                        return (
                          <div className="mt-2 flex items-center justify-between border-t border-emerald-200/60 pt-2 text-xs text-emerald-900">
                            <span>
                              Linked Decision Ledger:{" "}
                              <strong>{linkedDec.id}</strong> ({linkedDec.status})
                            </span>
                            <Link
                              href="/decisions"
                              onClick={() => setSelectedDecisionId(linkedDec.id)}
                              className="font-semibold text-indigo-700 hover:underline"
                            >
                              View History &rarr;
                            </Link>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </main>
  );
}
