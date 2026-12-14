"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  FileArchive,
  History,
  Plus,
  Printer,
  Share2,
  Trash2,
} from "lucide-react";
import { ClientReviewSharePanel } from "@/components/brief/ClientReviewSharePanel";
import { RevisionComparisonDialog } from "@/components/brief/RevisionComparisonDialog";
import { RevisionHistoryPanel } from "@/components/brief/RevisionHistoryPanel";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { useClipboard } from "@/hooks/useClipboard";
import {
  formatBriefDocument,
  formatClarificationQuestionsText,
  formatCompleteProjectReport,
  generateBriefDocxBlob,
  generateCompleteReportDocxBlob,
  triggerBlobDownload,
  triggerFileDownload,
} from "@/lib/exportBrief";
import { buildProjectBackupPayload } from "@/lib/projectBackup";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntelligenceLabel } from "@/components/ui/IntelligenceLabel";
import { Textarea } from "@/components/ui/textarea";
import { WorkflowStageHeader } from "@/components/ui/WorkflowStageHeader";
import { StageFooterNav } from "@/components/ui/StageFooterNav";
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
          rows={Math.max(
            4,
            Math.min(12, Math.max(items.length + 1, Math.ceil(value.length / 65)))
          )}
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
    projectTitle,
    updateProjectTitle,
    activeCloudVersion,
    buildActiveProjectStateSnapshot,
    editableBrief,
    updateBriefField,
    checklist,
    toggleChecklistItem,
    updateChecklistEffort,
    addChecklistItem,
    removeChecklistItem,
    clarificationResponses,
    decisionLedger,
    readinessAssessment,
    editedBriefFields,
    briefMergeConflicts,
    resolveBriefConflict,
    openDraftRevision,
    hasUnsavedCloudChanges,
  } = useAnalysis();
  const auth = useOptionalAuth();
  const accessToken = auth?.accessToken ?? "";
  const { copiedKey, copyText } = useClipboard();
  const [newChecklistTitle, setNewChecklistTitle] = useState("");
  const [effortError, setEffortError] = useState<string | null>(null);
  const [exportingDocx, setExportingDocx] = useState(false);
  const [sharePanelOpen, setSharePanelOpen] = useState(false);
  const [revisionsPanelOpen, setRevisionsPanelOpen] = useState(false);
  const [compareOpenDraft, setCompareOpenDraft] = useState(false);
  const [workspaceRevisionNotice, setWorkspaceRevisionNotice] = useState<
    string | null
  >(null);
  const [openMenu, setOpenMenu] = useState<"export" | "backup" | null>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [openMenu]);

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
      format === "markdown"
        ? "text/markdown;charset=utf-8"
        : "text/plain;charset=utf-8";
    triggerFileDownload(`briefready-project-brief.${ext}`, content, mime);
  };

  const handleDownloadBriefDocx = async () => {
    setExportingDocx(true);
    try {
      const blob = await generateBriefDocxBlob({
        projectType: analysis.project_type,
        mode: analysis.mode,
        brief: editableBrief,
        checklist,
        questions: analysis.clarification_questions,
        responses: clarificationResponses,
      });
      triggerBlobDownload("briefready-project-brief.docx", blob);
    } finally {
      setExportingDocx(false);
    }
  };

  const handleDownloadCompleteReport = async (
    format: "markdown" | "text" | "docx"
  ) => {
    const displayName =
      projectTitle.trim() || analysis.project_type || "BriefReady Project";
    if (format === "docx") {
      setExportingDocx(true);
      try {
        const blob = await generateCompleteReportDocxBlob({
          projectName: displayName,
          analysis,
          brief: editableBrief,
          checklist,
          questions: analysis.clarification_questions,
          responses: clarificationResponses,
          decisions: decisionLedger,
          readiness: readinessAssessment,
        });
        triggerBlobDownload("briefready-complete-report.docx", blob);
      } finally {
        setExportingDocx(false);
      }
      return;
    }

    const content = formatCompleteProjectReport({
      projectName: displayName,
      analysis,
      brief: editableBrief,
      checklist,
      questions: analysis.clarification_questions,
      responses: clarificationResponses,
      decisions: decisionLedger,
      readiness: readinessAssessment,
      format,
    });
    const ext = format === "markdown" ? "md" : "txt";
    const mime =
      format === "markdown"
        ? "text/markdown;charset=utf-8"
        : "text/plain;charset=utf-8";
    triggerFileDownload(`briefready-complete-report.${ext}`, content, mime);
  };

  const handleDownloadProjectBackup = () => {
    const snapshot = buildActiveProjectStateSnapshot();
    if (!snapshot) return;
    const displayName =
      projectTitle.trim() || analysis.project_type || "BriefReady Project";
    const backup = buildProjectBackupPayload({
      projectName: displayName,
      state: snapshot,
      cloudVersion: activeCloudVersion,
      isExample: analysis.analysis_id.startsWith("ex_"),
    });
    const slug = displayName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 40);
    triggerFileDownload(
      `${slug || analysis.analysis_id}.briefready.json`,
      JSON.stringify(backup, null, 2),
      "application/json"
    );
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
        actions={
          <div
            ref={menuContainerRef}
            className="flex flex-wrap items-center gap-2 print:hidden"
          >
            {/* Export Brief Dropdown */}
            <div className="relative">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-haspopup="menu"
                aria-expanded={openMenu === "export"}
                onClick={() =>
                  setOpenMenu((prev) => (prev === "export" ? null : "export"))
                }
                className="gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {copiedKey === "brief"
                    ? "Brief Copied"
                    : copiedKey === "questions"
                    ? "Questions Copied"
                    : "Export Brief"}
                </span>
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>

              {openMenu === "export" && (
                <div
                  role="menu"
                  aria-label="Export brief options"
                  className="absolute right-0 z-20 mt-1.5 w-56 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void handleCopyFullBrief();
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Copy className="h-3.5 w-3.5 text-slate-500" />
                    <span>Copy Full Brief</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void handleCopyQuestions();
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Copy className="h-3.5 w-3.5 text-slate-500" />
                    <span>Copy Questions</span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      handleDownload("markdown");
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>Download Markdown (.md)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      handleDownload("text");
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>Download Plain Text (.txt)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={exportingDocx}
                    onClick={() => {
                      void handleDownloadBriefDocx();
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>Download Word (.docx)</span>
                  </button>
                </div>
              )}
            </div>

            {/* Report & Backup Dropdown */}
            <div className="relative">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-haspopup="menu"
                aria-expanded={openMenu === "backup"}
                onClick={() =>
                  setOpenMenu((prev) => (prev === "backup" ? null : "backup"))
                }
                className="gap-1.5"
              >
                <FileArchive className="h-3.5 w-3.5" />
                <span>Report &amp; Backup</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>

              {openMenu === "backup" && (
                <div
                  role="menu"
                  aria-label="Project report and backup options"
                  className="absolute right-0 z-20 mt-1.5 w-64 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg"
                >
                  <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Complete Project Report
                  </p>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void handleDownloadCompleteReport("markdown");
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>Report (.md)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void handleDownloadCompleteReport("text");
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>Report (.txt)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={exportingDocx}
                    onClick={() => {
                      void handleDownloadCompleteReport("docx");
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>Report (.docx)</span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Restorable State Backup
                  </p>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      handleDownloadProjectBackup();
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                  >
                    <FileArchive className="h-3.5 w-3.5" />
                    <span>Download Project Backup (.briefready.json)</span>
                  </button>
                </div>
              )}
            </div>

            <Button
              type="button"
              size="sm"
              onClick={() => window.print()}
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print / Save PDF</span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant={revisionsPanelOpen ? "default" : "outline"}
              data-testid="toggle-revisions-panel-btn"
              onClick={() => setRevisionsPanelOpen((v) => !v)}
              className="gap-1.5"
            >
              <History className="h-3.5 w-3.5" />
              <span>Revisions</span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant={sharePanelOpen ? "default" : "outline"}
              data-testid="share-for-review-btn"
              onClick={() => setSharePanelOpen((v) => !v)}
              className="gap-1.5"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>Share for review</span>
            </Button>
          </div>
        }
      />

      {revisionsPanelOpen && (
        <RevisionHistoryPanel onClose={() => setRevisionsPanelOpen(false)} />
      )}

      {workspaceRevisionNotice && (
        <Alert
          variant="success"
          className="mb-6 print:hidden"
          data-testid="workspace-revision-lifecycle-notice"
        >
          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
            <span>{workspaceRevisionNotice}</span>
            <button
              type="button"
              onClick={() => setWorkspaceRevisionNotice(null)}
              className="text-xs font-medium underline"
            >
              Dismiss
            </button>
          </div>
        </Alert>
      )}

      {openDraftRevision && (
        <Alert
          variant="warning"
          className="mb-6 print:hidden"
          data-testid="open-draft-workspace-banner"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
            <div className="space-y-0.5">
              <p className="font-semibold text-amber-950">
                Draft Revision #{openDraftRevision.revision_number} is pending review
                {activeCloudVersion !== null &&
                activeCloudVersion !== openDraftRevision.base_project_version
                  ? " (now stale — working brief moved ahead)"
                  : hasUnsavedCloudChanges
                  ? " (unsaved workspace edits will make this draft stale if saved)"
                  : ""}
              </p>
              <p className="text-xs text-amber-900">
                Your current working brief stays unchanged until you inspect and
                explicitly approve the draft. Modifying and saving the working brief
                while a draft is open will make the draft stale.
              </p>
            </div>
            {accessToken && (
              <Button
                type="button"
                size="sm"
                onClick={() => setCompareOpenDraft(true)}
                data-testid="banner-review-open-draft-btn"
              >
                Review Draft Changes
              </Button>
            )}
          </div>
        </Alert>
      )}

      {accessToken && openDraftRevision && (
        <RevisionComparisonDialog
          projectId={analysis.analysis_id}
          revisionId={openDraftRevision.id}
          accessToken={accessToken}
          isOpen={compareOpenDraft}
          onClose={() => setCompareOpenDraft(false)}
          onApproved={(revNum) =>
            setWorkspaceRevisionNotice(
              `Approved Revision #${revNum}. Your brief, readiness score, and decision ledger now reflect the updated scope.`
            )
          }
          onDiscarded={(revNum) =>
            setWorkspaceRevisionNotice(
              `Discarded draft Revision #${revNum}. Current working brief remains untouched and accepted proposals can be regenerated anytime.`
            )
          }
        />
      )}

      {sharePanelOpen && (
        <ClientReviewSharePanel onClose={() => setSharePanelOpen(false)} />
      )}

      {/* Project Title + Inline Scope Status Strip */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs sm:text-sm print:hidden">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <label
            htmlFor="brief-project-name"
            className="shrink-0 text-xs font-semibold text-slate-600"
          >
            Project Name
          </label>
          <input
            id="brief-project-name"
            type="text"
            aria-label="Project Name"
            value={projectTitle}
            onChange={(e) => updateProjectTitle(e.target.value)}
            placeholder="Name this scoping project..."
            className="min-w-[180px] max-w-sm flex-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        {readinessAssessment && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-800">
              Readiness: {readinessAssessment.overall_score}/100 (
              {readinessAssessment.classification})
            </span>
            <span className="text-slate-600">
              {readinessAssessment.confirmed_decisions_count}/
              {decisionLedger.length} confirmed
            </span>
            {readinessAssessment.open_high_risks > 0 && (
              <Badge variant="missing">
                {readinessAssessment.open_high_risks} High Blocker(s)
              </Badge>
            )}
          </div>
        )}
      </div>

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
              rows={Math.max(
                3,
                Math.min(8, Math.ceil((editableBrief.project_overview?.length || 80) / 75))
              )}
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
              Optional estimated hours power downstream scope-change effort
              impact (distinct from completion status).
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
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        step={0.5}
                        placeholder="Est. hrs"
                        aria-label={`Estimated hours for ${item.title}`}
                        value={
                          typeof item.estimated_hours === "number"
                            ? item.estimated_hours
                            : ""
                        }
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === "") {
                            setEffortError(null);
                            updateChecklistEffort(item.id, null);
                            return;
                          }
                          const parsed = Number(raw);
                          if (
                            !Number.isFinite(parsed) ||
                            parsed < 0 ||
                            parsed > 10000
                          ) {
                            setEffortError(
                              "Estimated hours must be a finite number between 0 and 10000."
                            );
                            return;
                          }
                          setEffortError(null);
                          updateChecklistEffort(item.id, parsed);
                        }}
                        className="w-20 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none print:hidden"
                      />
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

            {effortError && (
              <p
                role="alert"
                data-testid="checklist-effort-error"
                className="text-xs font-medium text-red-700"
              >
                {effortError}
              </p>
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

      <StageFooterNav
        backHref="/readiness"
        backLabel="Back: Risk & Readiness"
      />
    </main>
  );
}
