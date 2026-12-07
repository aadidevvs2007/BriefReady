"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Check,
  Copy,
  Download,
  Plus,
  Printer,
  Trash2,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { useClipboard } from "@/hooks/useClipboard";
import {
  formatBriefDocument,
  formatClarificationQuestionsText,
  triggerFileDownload,
} from "@/lib/exportBrief";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntelligenceLabel } from "@/components/ui/IntelligenceLabel";
import { Textarea } from "@/components/ui/textarea";
import { WorkflowStageHeader } from "@/components/ui/WorkflowStageHeader";
import type { GeneratedBrief } from "@/types/analysis";

type ListBriefField = Exclude<keyof GeneratedBrief, "project_overview">;

function EditableListSection({
  title,
  subtitle,
  items,
  onChange,
  manuallyEdited = false,
  accentClass = "",
}: {
  title: string;
  subtitle?: string;
  items: string[];
  onChange: (next: string[]) => void;
  manuallyEdited?: boolean;
  accentClass?: string;
}) {
  const value = items.join("\n");
  return (
    <Card className={accentClass}>
      <CardHeader className="py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{title}</CardTitle>
          {manuallyEdited && <IntelligenceLabel kind="manually_edited" />}
        </div>
        {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
      </CardHeader>
      <CardContent>
        <Textarea
          aria-label={title}
          rows={Math.max(3, Math.min(8, items.length + 1))}
          value={value}
          onChange={(e) => onChange(e.target.value.split("\n"))}
          className="leading-relaxed"
        />
        <p className="mt-1 text-xs text-slate-400">One item per line.</p>
      </CardContent>
    </Card>
  );
}

export function EditableBriefView() {
  const {
    analysis,
    editableBrief,
    updateBriefField,
    checklist,
    toggleChecklistItem,
    addChecklistItem,
    removeChecklistItem,
    clarificationResponses,
    decisionLedger,
    readinessAssessment,
    editedBriefFields,
    briefMergeConflicts,
    resolveBriefConflict,
  } = useAnalysis();
  const { copiedKey, copyText } = useClipboard();
  const [newChecklistTitle, setNewChecklistTitle] = useState("");

  if (!analysis || !editableBrief) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <Card>
          <CardContent className="space-y-4 py-10 text-center">
            <h1 className="text-xl font-semibold text-slate-900">
              No Project Brief Generated Yet
            </h1>
            <p className="text-sm text-slate-600">
              Analyse a project request to generate an evidence-grounded,
              editable brief and deliverables checklist.
            </p>
            <Link href="/workspace">
              <Button>Go to Request Workspace</Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  const handleCopyFullBrief = async () => {
    const md = formatBriefDocument({
      projectType: analysis.project_type,
      mode: analysis.mode,
      brief: editableBrief,
      checklist,
      questions: analysis.clarification_questions,
      responses: clarificationResponses,
      format: "markdown",
    });
    await copyText(md, "brief");
  };

  const handleCopyQuestions = async () => {
    const txt = formatClarificationQuestionsText(
      analysis.clarification_questions,
      clarificationResponses,
      false
    );
    await copyText(txt, "questions");
  };

  const handleDownload = (format: "markdown" | "text") => {
    const content = formatBriefDocument({
      projectType: analysis.project_type,
      mode: analysis.mode,
      brief: editableBrief,
      checklist,
      questions: analysis.clarification_questions,
      responses: clarificationResponses,
      format,
    });
    const ext = format === "markdown" ? "md" : "txt";
    const mime =
      format === "markdown" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
    triggerFileDownload(`briefready-project-brief.${ext}`, content, mime);
  };

  const handleAddChecklist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChecklistTitle.trim()) return;
    addChecklistItem(newChecklistTitle);
    setNewChecklistTitle("");
  };

  const updateListField = (field: ListBriefField) => (next: string[]) => {
    updateBriefField(field, next);
  };

  const completedChecklistCount = checklist.filter((item) => item.completed).length;
  const confirmedDeliverablesCount = checklist.filter((item) => item.confirmed).length;

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <WorkflowStageHeader
        stage={5}
        title="Editable Project Brief"
        description="Confirmed items reflect verified client scope, while unresolved items stay clearly marked To be confirmed. Manual section edits and checklist deletions persist safely across rebuilds."
        badges={<Badge variant="indigo">{analysis.project_type}</Badge>}
        provenance={["human_confirmed", "manually_edited"]}
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Button type="button" variant="outline" size="sm" onClick={handleCopyFullBrief}>
              {copiedKey === "brief" ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Brief Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Full Brief</span>
                </>
              )}
            </Button>

            <Button type="button" variant="outline" size="sm" onClick={handleCopyQuestions}>
              {copiedKey === "questions" ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Questions Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Questions</span>
                </>
              )}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleDownload("markdown")}
            >
              <Download className="h-3.5 w-3.5" />
              <span>.md</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleDownload("text")}
            >
              <Download className="h-3.5 w-3.5" />
              <span>.txt</span>
            </Button>

            <Button
              type="button"
              size="sm"
              onClick={() => window.print()}
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print / Save PDF</span>
            </Button>
          </div>
        }
      />

      {readinessAssessment && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs sm:text-sm shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-slate-900">
              Readiness: {readinessAssessment.overall_score}/100 (
              {readinessAssessment.classification})
            </span>
            <span className="text-slate-600">
              {readinessAssessment.confirmed_decisions_count}/
              {decisionLedger.length} ledger decision(s) confirmed
            </span>
            {readinessAssessment.open_high_risks > 0 && (
              <Badge variant="missing">
                {readinessAssessment.open_high_risks} High Risk Blocker(s)
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/decisions"
              className="font-medium text-indigo-700 hover:underline"
            >
              Decision Ledger &rarr;
            </Link>
            <Link
              href="/readiness"
              className="font-medium text-indigo-700 hover:underline"
            >
              Risk &amp; Readiness &rarr;
            </Link>
          </div>
        </div>
      )}

      {briefMergeConflicts.length > 0 && (
        <div className="mb-6 space-y-3" data-testid="brief-merge-conflicts">
          {briefMergeConflicts.map((conflict) => (
            <Alert key={conflict.id} variant="warning">
              <div className="space-y-2 text-xs sm:text-sm">
                <p className="font-semibold">
                  Manual Edit Conflict Review — {conflict.fieldLabel}
                </p>
                <p>{conflict.message}</p>
                <div className="rounded border border-amber-200 bg-white/80 p-2 font-mono text-xs text-slate-800">
                  {conflict.newlyConfirmedLines.map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => resolveBriefConflict(conflict.id, "merge")}
                  >
                    Merge Newly Confirmed Items
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => resolveBriefConflict(conflict.id, "keep_user")}
                  >
                    Keep My Current Edits
                  </Button>
                </div>
              </div>
            </Alert>
          ))}
        </div>
      )}

      {analysis.mode === "sample_demo" && (
        <Alert variant="warning" className="mb-6">
          <strong>Sample Demonstration Mode:</strong> This brief was assembled
          from illustrative sample data. Run live Gemini analysis for real
          client requests.
        </Alert>
      )}

      <div className="space-y-5">
        {/* 1. Project Overview */}
        <Card>
          <CardHeader className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>1. Project Overview</CardTitle>
              {editedBriefFields.project_overview && (
                <IntelligenceLabel kind="manually_edited" />
              )}
            </div>
          </CardHeader>
          <CardContent>
            <Textarea
              aria-label="1. Project Overview"
              rows={3}
              value={editableBrief.project_overview}
              onChange={(e) =>
                updateBriefField("project_overview", e.target.value)
              }
            />
          </CardContent>
        </Card>

        {/* 2. Project Objectives */}
        <EditableListSection
          title="2. Project Objectives"
          items={editableBrief.project_objectives}
          onChange={updateListField("project_objectives")}
          manuallyEdited={Boolean(editedBriefFields.project_objectives)}
        />

        {/* 3. Confirmed Requirements */}
        <EditableListSection
          title="3. Confirmed Requirements"
          subtitle="Only evidence-verified or explicitly client-confirmed scope items."
          items={editableBrief.confirmed_requirements}
          onChange={updateListField("confirmed_requirements")}
          manuallyEdited={Boolean(editedBriefFields.confirmed_requirements)}
          accentClass="border-emerald-200"
        />

        {/* 4. Confirmed Deliverables */}
        <EditableListSection
          title="4. Confirmed Deliverables"
          items={editableBrief.confirmed_deliverables}
          onChange={updateListField("confirmed_deliverables")}
          manuallyEdited={Boolean(editedBriefFields.confirmed_deliverables)}
        />

        {/* 5. Functional Features */}
        <EditableListSection
          title="5. Functional Features"
          items={editableBrief.functional_features}
          onChange={updateListField("functional_features")}
          manuallyEdited={Boolean(editedBriefFields.functional_features)}
        />

        {/* 6. Constraints and Deadlines */}
        <EditableListSection
          title="6. Constraints and Deadlines"
          items={editableBrief.constraints_and_deadlines}
          onChange={updateListField("constraints_and_deadlines")}
          manuallyEdited={Boolean(editedBriefFields.constraints_and_deadlines)}
        />

        {/* 7. Responsibilities */}
        <EditableListSection
          title="7. Responsibilities"
          items={editableBrief.responsibilities}
          onChange={updateListField("responsibilities")}
          manuallyEdited={Boolean(editedBriefFields.responsibilities)}
        />

        {/* 8. Outstanding Decisions */}
        <EditableListSection
          title="8. Outstanding Decisions (To Be Confirmed)"
          subtitle="Unclear or missing decisions requiring client sign-off."
          items={editableBrief.outstanding_decisions}
          onChange={updateListField("outstanding_decisions")}
          manuallyEdited={Boolean(editedBriefFields.outstanding_decisions)}
          accentClass="border-amber-200"
        />

        {/* 9. Deliverables Checklist */}
        <Card>
          <CardHeader className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>9. Deliverables Checklist</CardTitle>
              {checklist.length > 0 && (
                <Badge variant="neutral">
                  {completedChecklistCount}/{checklist.length} completed ·{" "}
                  {confirmedDeliverablesCount} scope-confirmed
                </Badge>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Track confirmed deliverables separately from unconfirmed items.
            </p>
            {checklist.length > 0 && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all duration-300 motion-reduce:transition-none"
                  style={{
                    width: `${Math.round(
                      (completedChecklistCount / checklist.length) * 100
                    )}%`,
                  }}
                />
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {checklist.length === 0 ? (
              <p className="text-sm text-slate-500">No checklist items yet.</p>
            ) : (
              <ul className="space-y-2">
                {checklist.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2"
                  >
                    <label className="flex flex-1 cursor-pointer items-center gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        checked={item.completed}
                        onChange={() => toggleChecklistItem(item.id)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
                      />
                      <span
                        className={
                          item.completed
                            ? "text-slate-400 line-through"
                            : "text-slate-900"
                        }
                      >
                        {item.title}
                      </span>
                    </label>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={item.confirmed ? "confirmed" : "unclear"}
                      >
                        {item.status_label}
                      </Badge>
                      <button
                        type="button"
                        aria-label={`Remove ${item.title}`}
                        onClick={() => removeChecklistItem(item.id)}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 print:hidden"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <form
              onSubmit={handleAddChecklist}
              className="flex gap-2 pt-2 print:hidden"
            >
              <input
                type="text"
                value={newChecklistTitle}
                onChange={(e) => setNewChecklistTitle(e.target.value)}
                placeholder="Add deliverable checklist item..."
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
              <Button type="submit" size="sm" variant="secondary">
                <Plus className="h-4 w-4" />
                <span>Add Item</span>
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* 10. Clarification Questions */}
        <Card>
          <CardHeader className="py-4">
            <CardTitle>10. Client Clarification Questions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {analysis.clarification_questions.length === 0 ? (
              <p className="text-sm text-slate-600">
                No outstanding clarification questions.
              </p>
            ) : (
              analysis.clarification_questions.map((q) => {
                const resp = clarificationResponses[q.id];
                return (
                  <div
                    key={q.id}
                    className="rounded-lg border border-slate-200 p-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        [{q.priority}] {q.question}
                      </span>
                      {resp?.confirmedByClient && (
                        <Badge variant="confirmed">Confirmed Answer</Badge>
                      )}
                    </div>
                    {resp?.confirmedByClient && resp.confirmedResponse && (
                      <p className="mt-1 text-xs font-medium text-emerald-800">
                        Client response: {resp.confirmedResponse}
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Separate Draft Acceptance Criteria & Optional AI Suggestions */}
        <EditableListSection
          title="Draft Acceptance Criteria Suggestions (Requires Client Review)"
          subtitle="Proposed criteria generated as discussion drafts — NOT confirmed client commitments."
          items={editableBrief.draft_acceptance_criteria_suggestions}
          onChange={updateListField("draft_acceptance_criteria_suggestions")}
          accentClass="border-indigo-200 bg-indigo-50/20"
        />

        {editableBrief.optional_ai_suggestions.length > 0 && (
          <EditableListSection
            title="Optional AI Suggestions (Separate from Agreed Scope)"
            items={editableBrief.optional_ai_suggestions}
            onChange={updateListField("optional_ai_suggestions")}
          />
        )}
      </div>
    </main>
  );
}
