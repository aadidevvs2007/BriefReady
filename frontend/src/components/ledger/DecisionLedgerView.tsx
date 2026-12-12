"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FolderKanban,
  History,
  Plus,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { DECISION_STATUS_ORDER } from "@/lib/decisionLedger";
import type {
  DecisionLedgerEntry,
  DecisionStatus,
  RiskSeverity,
} from "@/types/analysis";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntelligenceLabel } from "@/components/ui/IntelligenceLabel";
import { Textarea } from "@/components/ui/textarea";
import { WorkflowStageHeader } from "@/components/ui/WorkflowStageHeader";
import { StageFooterNav } from "@/components/ui/StageFooterNav";

function statusBadgeVariant(status: DecisionStatus) {
  if (status === "Confirmed") return "confirmed";
  if (status === "Rejected") return "missing";
  if (status === "Deferred") return "neutral";
  if (status === "Awaiting Client" || status === "Question Prepared")
    return "indigo";
  return "unclear";
}

function impactBadgeVariant(impact: RiskSeverity) {
  if (impact === "HIGH") return "missing";
  if (impact === "MEDIUM") return "unclear";
  return "neutral";
}

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export function DecisionLedgerView() {
  const {
    analysis,
    decisionLedger,
    selectedDecisionId,
    setSelectedDecisionId,
    updateDecisionEntry,
    addDecisionEntry,
    acknowledgeDecisionReapprovalReview,
    recordDecisionClientReapproval,
    projectIndex,
    switchPersistedProject,
    focusRequirementInDashboard,
    connectionState,
  } = useAnalysis();
  const isBackendReady = connectionState === "ready";

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | DecisionStatus>("ALL");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  // Add manual decision form fields
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState("Scope");
  const [newImpact, setNewImpact] = useState<RiskSeverity>("MEDIUM");
  const [newWhy, setNewWhy] = useState("");
  const [newQuestion, setNewQuestion] = useState("");
  const [newOwner, setNewOwner] = useState("");

  // Selected entry draft form state for smooth typing + explicit save
  const activeEntry = useMemo<DecisionLedgerEntry | null>(() => {
    if (decisionLedger.length === 0) return null;
    return (
      decisionLedger.find((d) => d.id === selectedDecisionId) ??
      decisionLedger[0]
    );
  }, [decisionLedger, selectedDecisionId]);

  const [draftTitle, setDraftTitle] = useState("");
  const [draftOwner, setDraftOwner] = useState("");
  const [draftQuestion, setDraftQuestion] = useState("");
  const [draftClientResponse, setDraftClientResponse] = useState("");
  const [draftSummary, setDraftSummary] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [draftImpact, setDraftImpact] = useState<RiskSeverity>("MEDIUM");
  const [reapprovalResponseDraft, setReapprovalResponseDraft] = useState("");

  const entryId = activeEntry?.id ?? null;
  const entryUpdatedAt = activeEntry?.updatedAt ?? null;

  useEffect(() => {
    if (!activeEntry) return;
    setDraftTitle(activeEntry.title);
    setDraftOwner(activeEntry.owner);
    setDraftQuestion(activeEntry.clarificationQuestion);
    setDraftClientResponse(activeEntry.clientResponse);
    setDraftSummary(activeEntry.decisionSummary);
    setDraftNotes(activeEntry.notes);
    setDraftImpact(activeEntry.impact);
    setReapprovalResponseDraft("");
    setValidationError(null);
    setSaveNotice(null);
    // Sync form drafts only when switching entries or after an explicit entry save/update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId, entryUpdatedAt]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return decisionLedger.filter((entry) => {
      const matchesStatus =
        statusFilter === "ALL" ? true : entry.status === statusFilter;
      const matchesSearch =
        !q ||
        entry.id.toLowerCase().includes(q) ||
        entry.title.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q) ||
        entry.whyItMatters.toLowerCase().includes(q) ||
        entry.owner.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [decisionLedger, searchQuery, statusFilter]);

  if (!analysis) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <Card>
          <CardContent className="space-y-4 py-10 text-center">
            <h1 className="text-xl font-semibold text-slate-900">
              No Active Project Decision Ledger
            </h1>
            <p className="text-sm text-slate-600">
              Analyse a client request first to initialize a per-project Decision
              Ledger tied to requirements and evidence.
            </p>
            <Link href="/workspace">
              <Button>Go to Request Workspace</Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  const handleSaveDetails = async () => {
    if (!activeEntry) return;
    setValidationError(null);
    setSaveNotice(null);
    const res = await updateDecisionEntry(activeEntry.id, {
      title: draftTitle.trim() || activeEntry.title,
      owner: draftOwner.trim(),
      clarificationQuestion: draftQuestion.trim(),
      clientResponse: draftClientResponse,
      decisionSummary: draftSummary.trim(),
      notes: draftNotes,
      impact: draftImpact,
    });
    if (!res.ok) {
      setValidationError(res.error);
    } else {
      setSaveNotice(`Saved updates to ${activeEntry.id}.`);
    }
  };

  const handleStatusChange = async (nextStatus: DecisionStatus) => {
    if (!activeEntry) return;
    setValidationError(null);
    setSaveNotice(null);
    const res = await updateDecisionEntry(activeEntry.id, {
      status: nextStatus,
      title: draftTitle.trim() || activeEntry.title,
      owner: draftOwner.trim(),
      clarificationQuestion: draftQuestion.trim(),
      clientResponse: draftClientResponse,
      decisionSummary: draftSummary.trim(),
      notes: draftNotes,
      impact: draftImpact,
    });
    if (!res.ok) {
      setValidationError(res.error);
    } else {
      setSaveNotice(
        `${activeEntry.id} marked '${nextStatus}'. Risks, Readiness, and Brief synchronized.`
      );
    }
  };

  const handleRecordClientReapproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEntry) return;
    setValidationError(null);
    setSaveNotice(null);
    const res = await recordDecisionClientReapproval(
      activeEntry.id,
      reapprovalResponseDraft
    );
    if (!res.ok) {
      setValidationError(res.error);
    } else {
      setReapprovalResponseDraft("");
      setSaveNotice(
        `Client re-approval recorded for ${activeEntry.id}. Prior confirmation archived in history.`
      );
    }
  };

  const handleCreateManualDecision = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newWhy.trim()) return;
    addDecisionEntry({
      title: newTitle,
      category: newCategory,
      impact: newImpact,
      whyItMatters: newWhy,
      clarificationQuestion: newQuestion,
      owner: newOwner,
    });
    setNewTitle("");
    setNewWhy("");
    setNewQuestion("");
    setNewOwner("");
    setShowAddForm(false);
  };

  const resolvedCount = decisionLedger.filter(
    (d) => d.status === "Confirmed" || d.status === "Rejected"
  ).length;
  const unresolvedCount = decisionLedger.length - resolvedCount;

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <WorkflowStageHeader
        stage={3}
        title="Decision Ledger"
        description="Track every scoping decision across six lifecycle stages from Unresolved through explicit Client Confirmation. Confirmations, rejections, and deferrals sync risks, readiness, and the project brief automatically."
        badges={
          <>
            <Badge variant="indigo">{analysis.project_type}</Badge>
            <span className="font-mono text-xs text-slate-500">
              {analysis.analysis_id}
            </span>
          </>
        }
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowAddForm((v) => !v)}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Decision</span>
          </Button>
        }
      />

      {/* Contextual quick-switch strip only when multiple projects are stored */}
      {projectIndex.length > 1 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs">
          <div className="flex items-center gap-2 font-medium text-slate-700">
            <FolderKanban className="h-3.5 w-3.5 text-indigo-600" />
            <span>Switch Project ({projectIndex.length}):</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {projectIndex.slice(0, 5).map((proj) => (
              <button
                key={proj.projectId}
                type="button"
                onClick={() => switchPersistedProject(proj.projectId)}
                className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                  proj.projectId === analysis.analysis_id
                    ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {proj.projectType} ({proj.projectId.slice(0, 10)})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Summary Strip */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="pt-4 pb-4">
            <p className="text-xs font-medium text-slate-500">
              Total Decisions
            </p>
            <p
              data-testid="ledger-total-count"
              className="mt-1 text-2xl font-bold text-slate-900"
            >
              {decisionLedger.length}
            </p>
          </CardContent>
        </Card>
        <Card className="border-amber-200 bg-amber-50/40">
          <CardContent className="pt-4 pb-4">
            <p className="text-xs font-medium text-amber-800">Open / Unclosed</p>
            <p
              data-testid="ledger-open-count"
              className="mt-1 text-2xl font-bold text-amber-900"
            >
              {unresolvedCount}
            </p>
          </CardContent>
        </Card>
        <Card className="border-emerald-200 bg-emerald-50/40">
          <CardContent className="pt-4 pb-4">
            <p className="text-xs font-medium text-emerald-800">
              Explicitly Confirmed
            </p>
            <p
              data-testid="ledger-confirmed-count"
              className="mt-1 text-2xl font-bold text-emerald-900"
            >
              {
                decisionLedger.filter((d) => d.status === "Confirmed").length
              }
            </p>
          </CardContent>
        </Card>
        <Card className="border-red-200 bg-red-50/30">
          <CardContent className="pt-4 pb-4">
            <p className="text-xs font-medium text-red-800">
              Open High-Impact Blockers
            </p>
            <p
              data-testid="ledger-blocker-count"
              className="mt-1 text-2xl font-bold text-red-900"
            >
              {
                decisionLedger.filter(
                  (d) =>
                    d.impact === "HIGH" &&
                    d.status !== "Confirmed" &&
                    d.status !== "Rejected"
                ).length
              }
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Add Manual Decision Form */}
      {showAddForm && (
        <Card className="mb-6 border-indigo-200">
          <CardHeader className="py-3.5">
            <CardTitle className="text-sm">Log New Project Decision</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleCreateManualDecision}
              className="grid gap-3 sm:grid-cols-2"
            >
              <div className="space-y-1">
                <label
                  htmlFor="new-dec-title"
                  className="text-xs font-semibold text-slate-700"
                >
                  Decision Title
                </label>
                <input
                  id="new-dec-title"
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g., Hosting & HIPAA Compliance Ownership"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label
                    htmlFor="new-dec-category"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Category
                  </label>
                  <select
                    id="new-dec-category"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
                  >
                    <option value="Scope">Scope</option>
                    <option value="Payments">Payments</option>
                    <option value="Architecture">Architecture</option>
                    <option value="Timeline">Timeline</option>
                    <option value="Budget">Budget</option>
                    <option value="Delivery">Delivery</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="new-dec-impact"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Impact
                  </label>
                  <select
                    id="new-dec-impact"
                    value={newImpact}
                    onChange={(e) =>
                      setNewImpact(e.target.value as RiskSeverity)
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
                  >
                    <option value="HIGH">HIGH</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="LOW">LOW</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="new-dec-owner"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Owner
                  </label>
                  <input
                    id="new-dec-owner"
                    type="text"
                    value={newOwner}
                    onChange={(e) => setNewOwner(e.target.value)}
                    placeholder="Client / PM"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="new-dec-why"
                  className="text-xs font-semibold text-slate-700"
                >
                  Why This Matters
                </label>
                <Textarea
                  id="new-dec-why"
                  required
                  rows={2}
                  value={newWhy}
                  onChange={(e) => setNewWhy(e.target.value)}
                  placeholder="Describe scope, estimate, or architectural impact..."
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="new-dec-question"
                  className="text-xs font-semibold text-slate-700"
                >
                  Prepared Client Question (Optional)
                </label>
                <Textarea
                  id="new-dec-question"
                  rows={2}
                  value={newQuestion}
                  onChange={(e) => setNewQuestion(e.target.value)}
                  placeholder="Question to send to stakeholder..."
                />
              </div>

              <div className="flex items-center justify-end gap-2 sm:col-span-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAddForm(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm">
                  Add Ledger Entry
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Main Master-Detail Workspace */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* LEFT COLUMN: Filterable Decision Ledger List */}
        <div className="space-y-3 lg:col-span-5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              aria-label="Search decisions"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by ID, title, category, owner..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by decision status">
            {(["ALL", ...DECISION_STATUS_ORDER] as const).map((status) => {
              const count =
                status === "ALL"
                  ? decisionLedger.length
                  : decisionLedger.filter((d) => d.status === status).length;
              return (
                <button
                  key={status}
                  type="button"
                  aria-label={`Filter decisions by ${status}`}
                  data-testid={`status-filter-${status}`}
                  onClick={() => setStatusFilter(status)}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    statusFilter === status
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {status} ({count})
                </button>
              );
            })}
          </div>

          <div className="space-y-2.5">
            {filteredEntries.length === 0 ? (
              <Card>
                <CardContent className="pt-5 text-sm text-slate-600">
                  No Decision Ledger entries match your current filter.
                </CardContent>
              </Card>
            ) : (
              filteredEntries.map((entry) => {
                const isSelected = activeEntry?.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-testid={`ledger-item-${entry.id}`}
                    onClick={() => setSelectedDecisionId(entry.id)}
                    className={`w-full rounded-xl border p-3.5 text-left transition-all ${
                      isSelected
                        ? "border-indigo-500 bg-indigo-50/40 ring-2 ring-indigo-200"
                        : entry.status === "Unresolved"
                        ? "border-amber-300 bg-amber-50/30 hover:border-amber-400"
                        : entry.status === "Awaiting Client"
                        ? "border-indigo-300 bg-indigo-50/20 hover:border-indigo-400"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-600">
                        {entry.id}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {entry.needsReapproval && (
                          <Badge variant="unclear">Re-approval Needed</Badge>
                        )}
                        <Badge variant={impactBadgeVariant(entry.impact)}>
                          {entry.impact}
                        </Badge>
                        <Badge variant={statusBadgeVariant(entry.status)}>
                          {entry.status}
                        </Badge>
                      </div>
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-slate-900">
                      {entry.title}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>{entry.category}</span>
                      {entry.linkedRequirementIds.length > 0 && (
                        <span>
                          • Linked: {entry.linkedRequirementIds.join(", ")}
                        </span>
                      )}
                      {entry.owner && <span>• Owner: {entry.owner}</span>}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Decision Inspector, Workflow & Audit History */}
        <div className="lg:col-span-7">
          {!activeEntry ? (
            <Card>
              <CardContent className="pt-6 text-sm text-slate-600">
                Select a decision entry on the left to review or record client
                confirmation.
              </CardContent>
            </Card>
          ) : (
            <Card className="border-slate-200">
              <CardHeader className="bg-slate-50/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-indigo-700">
                      {activeEntry.id}
                    </span>
                    <Badge variant="neutral">{activeEntry.category}</Badge>
                    <Badge variant={impactBadgeVariant(activeEntry.impact)}>
                      {activeEntry.impact} Impact
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={statusBadgeVariant(activeEntry.status)}>
                      {activeEntry.status}
                    </Badge>
                    {activeEntry.status === "Confirmed" && (
                      <IntelligenceLabel kind="human_confirmed" />
                    )}
                  </div>
                </div>
                <CardTitle className="mt-1 text-lg">
                  {activeEntry.title}
                </CardTitle>
              </CardHeader>

              <CardContent className="space-y-5 pt-5">
                {validationError && (
                  <Alert variant="warning" role="alert">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <span>{validationError}</span>
                    </div>
                  </Alert>
                )}

                {saveNotice && !validationError && (
                  <Alert variant="info">
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                      <span>{saveNotice}</span>
                    </div>
                  </Alert>
                )}

                {activeEntry.needsReapproval && (
                  <Alert
                    variant="warning"
                    data-testid="decision-reapproval-banner"
                  >
                    <div className="space-y-3 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <p className="font-semibold text-amber-900">
                            Scope Change Flagged — Client Re-approval Required
                          </p>
                          <p className="text-amber-800">
                            {activeEntry.reapprovalReason ||
                              "An upstream requirement change affects this confirmed decision. Original client approval wording remains preserved below."}
                          </p>
                        </div>
                        {activeEntry.internalReviewAcknowledged ? (
                          <Badge
                            variant="unclear"
                            data-testid="internal-review-ack-badge"
                          >
                            Internally Reviewed (Client Re-approval Pending)
                          </Badge>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="acknowledge-reapproval-review-btn"
                            onClick={() => {
                              acknowledgeDecisionReapprovalReview(activeEntry.id);
                              setSaveNotice(
                                `Internal team review logged for ${activeEntry.id}. Client re-approval is still required.`
                              );
                            }}
                          >
                            Acknowledge Impact Internally
                          </Button>
                        )}
                      </div>

                      <form
                        onSubmit={handleRecordClientReapproval}
                        className="flex flex-wrap items-center gap-2 border-t border-amber-200/80 pt-2.5"
                      >
                        <input
                          type="text"
                          aria-label="Revised Client Re-approval Response"
                          value={reapprovalResponseDraft}
                          onChange={(e) =>
                            setReapprovalResponseDraft(e.target.value)
                          }
                          placeholder="Enter explicit client re-confirmation for revised scope..."
                          className="min-w-0 flex-1 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
                        />
                        <Button
                          type="submit"
                          size="sm"
                          data-testid="record-client-reapproval-btn"
                          disabled={
                            !isBackendReady || !reapprovalResponseDraft.trim()
                          }
                        >
                          Record Client Re-approval
                        </Button>
                      </form>
                    </div>
                  </Alert>
                )}

                {/* Immutable Evidence Provenance Box */}
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-700">
                      Traceability &amp; Source Evidence
                    </span>
                    {activeEntry.evidenceVerified ? (
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Verbatim Evidence Preserved
                      </span>
                    ) : (
                      <span className="text-slate-500">
                        Detected Gap / Cross-Check
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-slate-700">{activeEntry.whyItMatters}</p>
                  {activeEntry.evidenceQuote && (
                    <p className="mt-1.5 rounded bg-white px-2.5 py-1.5 font-mono text-slate-800 border border-slate-200">
                      &ldquo;{activeEntry.evidenceQuote}&rdquo;
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-slate-500">
                    {activeEntry.linkedRequirementIds.length > 0 && (
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span>Requirements:</span>
                        {activeEntry.linkedRequirementIds.map((rid) => (
                          <Link
                            key={rid}
                            href={`/dashboard?tab=requirements&req=${encodeURIComponent(rid)}`}
                            onClick={() => focusRequirementInDashboard(rid)}
                            className="font-mono font-semibold text-indigo-700 hover:underline"
                          >
                            {rid}
                          </Link>
                        ))}
                      </span>
                    )}
                    {activeEntry.linkedMissingDecisionId && (
                      <span>
                        • Source Gap: {activeEntry.linkedMissingDecisionId}
                      </span>
                    )}
                    {activeEntry.linkedQuestionId && (
                      <span>
                        • Question: {activeEntry.linkedQuestionId}
                      </span>
                    )}
                    <Link
                      href="/readiness"
                      className="font-semibold text-indigo-700 hover:underline"
                    >
                      View Risk Impact &rarr;
                    </Link>
                  </div>
                </div>

                {/* Non-binding AI suggestions */}
                {activeEntry.aiSuggestedOptions.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <IntelligenceLabel kind="ai_options_guardrail" />
                      <span className="text-xs text-slate-500">
                        Click an option to copy into draft only
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeEntry.aiSuggestedOptions.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setDraftClientResponse(opt)}
                          className="rounded-md border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-xs font-medium text-indigo-800 hover:bg-indigo-100"
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Editable Decision Fields */}
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="ledger-edit-title"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Decision Title
                    </label>
                    <input
                      id="ledger-edit-title"
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label
                        htmlFor="ledger-edit-owner"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Owner
                      </label>
                      <input
                        id="ledger-edit-owner"
                        type="text"
                        value={draftOwner}
                        onChange={(e) => setDraftOwner(e.target.value)}
                        placeholder="e.g., Client PO"
                        className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="ledger-edit-impact"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Impact Level
                      </label>
                      <select
                        id="ledger-edit-impact"
                        value={draftImpact}
                        onChange={(e) =>
                          setDraftImpact(e.target.value as RiskSeverity)
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900"
                      >
                        <option value="HIGH">HIGH</option>
                        <option value="MEDIUM">MEDIUM</option>
                        <option value="LOW">LOW</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ledger-edit-question"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Prepared Client Question
                  </label>
                  <Textarea
                    id="ledger-edit-question"
                    rows={2}
                    value={draftQuestion}
                    onChange={(e) => setDraftQuestion(e.target.value)}
                    placeholder="Prepared question for the client..."
                  />
                </div>

                <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-2">
                  <label
                    htmlFor="ledger-edit-client-response"
                    className="block text-xs font-semibold text-emerald-900"
                  >
                    Explicit Client Confirmation Response (Required for &ldquo;Confirmed&rdquo; Status)
                  </label>
                  <Textarea
                    id="ledger-edit-client-response"
                    rows={2}
                    value={draftClientResponse}
                    onChange={(e) => setDraftClientResponse(e.target.value)}
                    placeholder="Record exact client decision (e.g., 'Stripe will handle card and Apple Pay payments in Phase 1')..."
                    className="bg-white"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="ledger-edit-summary"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Decision Outcome Summary
                    </label>
                    <Textarea
                      id="ledger-edit-summary"
                      rows={3}
                      value={draftSummary}
                      onChange={(e) => setDraftSummary(e.target.value)}
                      placeholder="Concise summary of resolved decision..."
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="ledger-edit-notes"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Internal Team Notes
                    </label>
                    <Textarea
                      id="ledger-edit-notes"
                      rows={2}
                      value={draftNotes}
                      onChange={(e) => setDraftNotes(e.target.value)}
                      placeholder="Private estimation or implementation context..."
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSaveDetails}
                  >
                    Save Field Edits
                  </Button>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-semibold text-slate-500">
                      Set Status:
                    </span>
                    {DECISION_STATUS_ORDER.map((status) => (
                      <Button
                        key={status}
                        type="button"
                        size="sm"
                        data-testid={`status-action-${status}`}
                        disabled={!isBackendReady}
                        title={
                          !isBackendReady
                            ? "Demo server is still connecting — status changes unlock once connected."
                            : undefined
                        }
                        variant={
                          activeEntry.status === status ? "default" : "outline"
                        }
                        onClick={() => handleStatusChange(status)}
                      >
                        {status}
                      </Button>
                    ))}
                  </div>
                </div>
                {!isBackendReady && (
                  <p
                    data-testid="ledger-backend-not-ready-hint"
                    className="text-xs font-medium text-indigo-800"
                  >
                    Demo server is still connecting — field edits can be saved locally, while decision status changes that rebuild the brief unlock once connected.
                  </p>
                )}

                {/* Traceable Audit History */}
                <div className="border-t border-slate-200 pt-4">
                  <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <History className="h-3.5 w-3.5 text-indigo-600" />
                    <span>Traceable Decision History ({activeEntry.history.length})</span>
                  </div>
                  <ol className="space-y-2">
                    {[...activeEntry.history].reverse().map((evt) => (
                      <li
                        key={evt.id}
                        className="rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800">
                            {evt.action}
                          </span>
                          <span className="inline-flex items-center gap-1 text-slate-500">
                            <Clock className="h-3 w-3" />
                            {formatTimestamp(evt.timestamp)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-slate-600">{evt.note}</p>
                      </li>
                    ))}
                  </ol>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <StageFooterNav
        backHref="/clarifications"
        backLabel="Back: Clarifications"
        nextHref="/readiness"
        nextLabel="Next: Risk & Readiness"
      />
    </main>
  );
}
