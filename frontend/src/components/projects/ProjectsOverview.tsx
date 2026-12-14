"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudUpload,
  Download,
  FileJson,
  FileText,
  FlaskConical,
  FolderKanban,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Wrench,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { getCloudProject } from "@/lib/api";
import { triggerFileDownload } from "@/lib/exportBrief";
import { loadPersistedProject } from "@/lib/persistence";
import { buildProjectBackupPayload } from "@/lib/projectBackup";
import { CapabilityStatusPanel } from "@/components/status/CapabilityStatusPanel";
import { BackupImportModal } from "@/components/projects/BackupImportModal";
import { DocumentImportModal } from "@/components/projects/DocumentImportModal";
import { UnsavedProjectSwitchModal } from "@/components/projects/UnsavedProjectSwitchModal";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

type LibraryFilterTab = "active" | "attention" | "archived" | "all";
type LibrarySortKey = "updated_desc" | "readiness_asc" | "readiness_desc" | "name_asc";

interface UnifiedLibraryItem {
  id: string;
  projectName: string;
  projectType: string;
  snippet: string;
  readinessScore: number;
  readinessClassification: string;
  unresolvedDecisions: number;
  totalDecisions: number;
  isExample: boolean;
  archived: boolean;
  version: number | null;
  updatedAt: string;
  lastOpenedAt: string | null;
}

export function ProjectsOverview() {
  const router = useRouter();
  const auth = useOptionalAuth();
  const {
    analysis,
    coreBackendReady,
    isCloudAuthEnabled,
    cloudProjects,
    cloudProjectsLoading,
    cloudProjectsError,
    isCreatingExample,
    isMigratingLocal,
    localMigrationCandidates,
    migrationResult,
    migrationDismissed,
    refreshCloudProjects,
    openCloudProject,
    deleteCloudProjectById,
    createExampleProjectInCloud,
    migrateSelectedLocalProjects,
    startNewProjectWorkspace,
    dismissMigrationPrompt,
    projectTitle,
    cloudSyncStatus,
    hasUnsavedProjectChanges,
    flushCloudSaveForRevisionAction,
    discardUnsavedProjectChanges,
    projectIndex,
    switchPersistedProject,
    toggleProjectArchiveById,
    deleteLocalProjectById,
    runSampleDemoAnalysis,
  } = useAnalysis();

  const [selectedLocalIds, setSelectedLocalIds] = useState<string[]>(() =>
    localMigrationCandidates.map((item) => item.analysis.analysis_id)
  );
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<LibraryFilterTab>("active");
  const [sortBy, setSortBy] = useState<LibrarySortKey>("updated_desc");
  const [backupImportOpen, setBackupImportOpen] = useState(false);
  const [documentImportOpen, setDocumentImportOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const [libraryActionError, setLibraryActionError] = useState<string | null>(
    null
  );
  const [pendingSwitchAction, setPendingSwitchAction] = useState<{
    label: string;
    run: () => void | Promise<void>;
  } | null>(null);
  const [switchModalBusy, setSwitchModalBusy] = useState<
    "save" | "discard" | null
  >(null);
  const [switchModalError, setSwitchModalError] = useState<string | null>(null);

  useEffect(() => {
    if (!toolsMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setToolsMenuOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (
        toolsMenuRef.current &&
        !toolsMenuRef.current.contains(e.target as Node)
      ) {
        setToolsMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [toolsMenuOpen]);

  const effectiveSelectedLocalIds = useMemo(() => {
    const available = new Set(
      localMigrationCandidates.map((c) => c.analysis.analysis_id)
    );
    const filtered = selectedLocalIds.filter((id) => available.has(id));
    if (
      filtered.length === 0 &&
      localMigrationCandidates.length > 0 &&
      selectedLocalIds.length === 0
    ) {
      return localMigrationCandidates.map((c) => c.analysis.analysis_id);
    }
    return filtered;
  }, [localMigrationCandidates, selectedLocalIds]);

  const backendReady = coreBackendReady;

  const unifiedItems = useMemo<UnifiedLibraryItem[]>(() => {
    if (isCloudAuthEnabled) {
      return cloudProjects.map((p) => ({
        id: p.id,
        projectName: p.project_name,
        projectType: p.project_type,
        snippet: p.snippet,
        readinessScore: p.readiness_score,
        readinessClassification: p.readiness_classification,
        unresolvedDecisions: p.unresolved_decisions,
        totalDecisions: p.total_decisions,
        isExample: p.is_example,
        archived: Boolean(p.archived),
        version: p.version,
        updatedAt: p.updated_at,
        lastOpenedAt: p.last_opened_at ?? null,
      }));
    }
    return projectIndex.map((p) => ({
      id: p.projectId,
      projectName: p.projectName || p.projectType || "Local Project",
      projectType: p.projectType,
      snippet: p.snippet,
      readinessScore: p.readinessScore,
      readinessClassification: p.readinessClassification,
      unresolvedDecisions: p.unresolvedDecisions,
      totalDecisions: p.totalDecisions,
      isExample: p.projectId.startsWith("ex_"),
      archived: Boolean(p.archived),
      version: null,
      updatedAt: p.updatedAt,
      lastOpenedAt: p.lastOpenedAt ?? null,
    }));
  }, [cloudProjects, isCloudAuthEnabled, projectIndex]);

  const tabCounts = useMemo(() => {
    const active = unifiedItems.filter((p) => !p.archived).length;
    const attention = unifiedItems.filter(
      (p) => !p.archived && (p.unresolvedDecisions > 0 || p.readinessScore < 70)
    ).length;
    const archived = unifiedItems.filter((p) => p.archived).length;
    return { active, attention, archived, all: unifiedItems.length };
  }, [unifiedItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = unifiedItems.filter((item) => {
      if (activeTab === "active" && item.archived) return false;
      if (activeTab === "archived" && !item.archived) return false;
      if (
        activeTab === "attention" &&
        (item.archived ||
          (item.unresolvedDecisions === 0 && item.readinessScore >= 70))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.projectName.toLowerCase().includes(q) ||
        item.projectType.toLowerCase().includes(q) ||
        item.snippet.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === "readiness_asc") {
        return a.readinessScore - b.readinessScore;
      }
      if (sortBy === "readiness_desc") {
        return b.readinessScore - a.readinessScore;
      }
      if (sortBy === "name_asc") {
        return a.projectName.localeCompare(b.projectName);
      }
      return (
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    });
    return sorted;
  }, [activeTab, searchQuery, sortBy, unifiedItems]);

  const executeOpenProject = async (projectId: string) => {
    setLibraryActionError(null);
    if (!isCloudAuthEnabled) {
      if (switchPersistedProject(projectId)) {
        router.push("/dashboard");
      }
      return;
    }
    setOpeningId(projectId);
    const ok = await openCloudProject(projectId);
    setOpeningId(null);
    if (ok) {
      router.push("/dashboard");
    }
  };

  const executeWithUnsavedGuard = (
    actionLabel: string,
    run: () => void | Promise<void>
  ) => {
    if (hasUnsavedProjectChanges()) {
      setSwitchModalError(null);
      setPendingSwitchAction({ label: actionLabel, run });
      return;
    }
    void run();
  };

  const handleOpenProject = (projectId: string) => {
    executeWithUnsavedGuard("open another project", () =>
      executeOpenProject(projectId)
    );
  };

  const handleNewProject = () => {
    executeWithUnsavedGuard("start a new project workspace", () => {
      startNewProjectWorkspace();
      router.push("/workspace");
    });
  };

  const handleCreateExample = () => {
    executeWithUnsavedGuard("create an example project", async () => {
      setLibraryActionError(null);
      if (!isCloudAuthEnabled) {
        if (backendReady) {
          await runSampleDemoAnalysis();
        }
        router.push("/workspace?sample=sample-vague-ecommerce");
        return;
      }
      const created = await createExampleProjectInCloud();
      if (created) {
        router.push("/dashboard");
      }
    });
  };

  const handleConfirmSwitchSave = async () => {
    if (!pendingSwitchAction || switchModalBusy) return;
    setSwitchModalBusy("save");
    setSwitchModalError(null);
    const res = await flushCloudSaveForRevisionAction();
    setSwitchModalBusy(null);
    if (!res.ok) {
      setSwitchModalError(
        res.error ||
          "Unable to save your current edits right now. Stay on this project or discard local changes to switch."
      );
      return;
    }
    const nextAction = pendingSwitchAction.run;
    setPendingSwitchAction(null);
    await nextAction();
  };

  const handleConfirmSwitchDiscard = async () => {
    if (!pendingSwitchAction || switchModalBusy) return;
    setSwitchModalBusy("discard");
    setSwitchModalError(null);
    const res = await discardUnsavedProjectChanges();
    setSwitchModalBusy(null);
    if (!res.ok) {
      setSwitchModalError(
        res.error ||
          "Could not verify the in-flight save with cloud storage. Your local edits are preserved—stay or retry."
      );
      return;
    }
    const nextAction = pendingSwitchAction.run;
    setPendingSwitchAction(null);
    await nextAction();
  };

  const handleStayOnCurrentProject = () => {
    if (switchModalBusy) return;
    setPendingSwitchAction(null);
    setSwitchModalError(null);
  };

  const handleConfirmDelete = async (projectId: string) => {
    setDeletingId(projectId);
    if (isCloudAuthEnabled) {
      await deleteCloudProjectById(projectId);
    } else {
      deleteLocalProjectById(projectId);
    }
    setDeletingId(null);
    setConfirmDeleteId(null);
  };

  const handleToggleArchive = async (item: UnifiedLibraryItem) => {
    setLibraryActionError(null);
    setArchivingId(item.id);
    await toggleProjectArchiveById(item.id, !item.archived);
    setArchivingId(null);
  };

  const handleDownloadBackup = async (item: UnifiedLibraryItem) => {
    setLibraryActionError(null);
    setDownloadingId(item.id);
    try {
      let fullState = !isCloudAuthEnabled
        ? loadPersistedProject(item.id)
        : null;
      if (isCloudAuthEnabled && auth?.accessToken) {
        const record = await getCloudProject(auth.accessToken, item.id);
        fullState = record.state;
      }
      if (!fullState) {
        setLibraryActionError(
          "Could not read complete state for backup download."
        );
        return;
      }
      const backup = buildProjectBackupPayload({
        projectName: item.projectName,
        state: fullState,
        cloudVersion: item.version,
        isExample: item.isExample,
      });
      const safeSlug = item.projectName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "")
        .slice(0, 40);
      triggerFileDownload(
        `${safeSlug || item.id}.briefready.json`,
        JSON.stringify(backup, null, 2),
        "application/json"
      );
    } catch {
      setLibraryActionError(
        "Unable to download backup right now. Check connection and try again."
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const toggleLocalSelection = (projectId: string) => {
    setSelectedLocalIds((prev) =>
      prev.includes(projectId)
        ? prev.filter((id) => id !== projectId)
        : [...prev, projectId]
    );
  };

  const handleRunMigration = async () => {
    if (effectiveSelectedLocalIds.length === 0) return;
    await migrateSelectedLocalProjects(effectiveSelectedLocalIds);
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      {/* Header Row */}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FolderKanban className="h-5 w-5 text-indigo-600" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {isCloudAuthEnabled ? "Your Cloud Projects" : "Saved Projects"}
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {isCloudAuthEnabled ? (
              <>
                Signed in as{" "}
                <span className="font-medium text-slate-800">
                  {auth?.user?.email}
                </span>
                . Reopen saved requests, track unresolved decisions, import or
                export backups, and organize your scoping pipeline.
              </>
            ) : (
              "Reopen previously analysed client requests, manage your workspace history, and import or download portable .briefready.json backups."
            )}
          </p>
        </div>

        <div ref={toolsMenuRef} className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={toolsMenuOpen}
              onClick={() => setToolsMenuOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Wrench className="h-3.5 w-3.5 text-slate-500" />
              <span>Project Tools</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            </button>

            {toolsMenuOpen && (
              <div
                role="menu"
                aria-label="Project Tools"
                className="absolute right-0 z-20 mt-1.5 w-64 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    executeWithUnsavedGuard(
                      "import a client request",
                      () => setDocumentImportOpen(true)
                    );
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <FileText className="h-3.5 w-3.5 text-slate-500" />
                  <span>Import Client Request</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    executeWithUnsavedGuard(
                      "import a project backup",
                      () => setBackupImportOpen(true)
                    );
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <FileJson className="h-3.5 w-3.5 text-slate-500" />
                  <span>Import Project Backup</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    handleCreateExample();
                  }}
                  disabled={
                    isCloudAuthEnabled && (isCreatingExample || !backendReady)
                  }
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isCreatingExample ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                  ) : (
                    <FlaskConical className="h-3.5 w-3.5 text-indigo-600" />
                  )}
                  <span>Create Example Project</span>
                </button>
                {isCloudAuthEnabled && (
                  <>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        void refreshCloudProjects();
                      }}
                      disabled={cloudProjectsLoading || !backendReady}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 text-slate-500 ${cloudProjectsLoading ? "animate-spin" : ""}`}
                      />
                      <span>Refresh Cloud Library</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleNewProject}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
          >
            <Plus className="h-3.5 w-3.5" />
            New Project
          </button>
        </div>
      </div>

      {/* Capability Availability Strip */}
      <div className="mb-5">
        <CapabilityStatusPanel compact />
      </div>

      {(cloudProjectsError || libraryActionError) && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{cloudProjectsError || libraryActionError}</span>
        </div>
      )}

      {/* Non-destructive Local-to-Cloud Migration Card */}
      {isCloudAuthEnabled &&
        localMigrationCandidates.length > 0 &&
        !migrationDismissed && (
          <Card
            data-testid="local-migration-card"
            className="mb-6 border-indigo-200 bg-indigo-50/40 p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="max-w-2xl">
                <div className="flex items-center gap-2">
                  <CloudUpload className="h-4 w-4 text-indigo-600" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Import Browser-Local Projects (
                    {localMigrationCandidates.length} found)
                  </h2>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Existing BriefReady projects stored on this browser can be
                  safely imported into your cloud account without removing local
                  copies or calling Gemini.
                </p>
              </div>
              <button
                type="button"
                onClick={dismissMigrationPrompt}
                className="text-xs font-medium text-slate-500 hover:text-slate-700"
              >
                Hide
              </button>
            </div>

            <div className="mt-4 space-y-2">
              {localMigrationCandidates.map((item) => {
                const id = item.analysis.analysis_id;
                const checked = effectiveSelectedLocalIds.includes(id);
                return (
                  <label
                    key={id}
                    className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleLocalSelection(id)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                      />
                      <div>
                        <span className="font-semibold text-slate-900">
                          {item.projectTitle ||
                            item.analysis.project_type ||
                            "Client Project"}
                        </span>
                        <span className="ml-2 font-mono text-[11px] text-slate-500">
                          {id}
                        </span>
                        <p className="line-clamp-1 text-slate-500">
                          {item.analysis.original_request}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-500">
                      {item.decisionLedger.length} decisions
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void handleRunMigration()}
                disabled={
                  isMigratingLocal ||
                  !backendReady ||
                  effectiveSelectedLocalIds.length === 0
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {isMigratingLocal ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <CloudUpload className="h-3.5 w-3.5" />
                    Import Selected ({effectiveSelectedLocalIds.length})
                  </>
                )}
              </button>
            </div>

            {migrationResult && (
              <div
                data-testid="migration-result-summary"
                className="mt-4 rounded-lg border border-slate-200 bg-white p-3 text-xs"
              >
                <p className="font-semibold text-slate-900">
                  Import summary: {migrationResult.migrated_count} migrated,{" "}
                  {migrationResult.skipped_count} already synced,{" "}
                  {migrationResult.conflict_count} diverged conflicts,{" "}
                  {migrationResult.error_count} errors.
                </p>
                <ul className="mt-2 space-y-1 text-slate-600">
                  {migrationResult.results.map((r) => (
                    <li key={r.project_id} className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-slate-500" />
                      <span className="font-mono text-[11px]">
                        {r.project_id}
                      </span>
                      <span className="font-medium capitalize">
                        {r.status}:
                      </span>
                      <span>{r.detail}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        )}

      {/* Search, Status Filter Tabs & Sort Bar */}
      {unifiedItems.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "active", label: `Active (${tabCounts.active})` },
                {
                  id: "attention",
                  label: `Needs Attention (${tabCounts.attention})`,
                },
                { id: "archived", label: `Archived (${tabCounts.archived})` },
                { id: "all", label: `All (${tabCounts.all})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  activeTab === tab.id
                    ? "bg-indigo-600 text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                aria-label="Search saved projects"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search projects or request..."
                className="w-56 rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>

            <select
              aria-label="Sort projects"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as LibrarySortKey)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
            >
              <option value="updated_desc">Recently Updated</option>
              <option value="readiness_asc">Readiness: Lowest First</option>
              <option value="readiness_desc">Readiness: Highest First</option>
              <option value="name_asc">Name: A–Z</option>
            </select>
          </div>
        </div>
      )}

      {/* Project Library List / Empty States */}
      {isCloudAuthEnabled && cloudProjectsLoading && cloudProjects.length === 0 ? (
        <Card className="flex items-center justify-center p-12 text-sm text-slate-600">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
          Loading your cloud projects...
        </Card>
      ) : unifiedItems.length === 0 ? (
        <Card className="border-dashed border-slate-300 p-10 text-center">
          <Cloud className="mx-auto h-8 w-8 text-slate-400" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            {isCloudAuthEnabled
              ? "No saved cloud projects yet"
              : "No saved projects in this browser yet"}
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-600">
            Start a new project request, import an existing{" "}
            <code>.briefready.json</code> backup, or load an example project
            with zero Gemini quota usage.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={handleNewProject}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" />
              New Project
            </button>
            <button
              type="button"
              onClick={() => void handleCreateExample()}
              disabled={isCloudAuthEnabled && (isCreatingExample || !backendReady)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:bg-slate-100"
            >
              <FlaskConical className="h-3.5 w-3.5 text-indigo-600" />
              Create Example Project
            </button>
            <button
              type="button"
              onClick={() => setBackupImportOpen(true)}
              className="text-xs font-medium text-indigo-700 hover:underline"
            >
              Import Backup (.briefready.json)
            </button>
          </div>
        </Card>
      ) : filteredItems.length === 0 ? (
        <Card className="p-8 text-center text-xs text-slate-600">
          No projects match the current filter or search term.{" "}
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              setActiveTab("all");
            }}
            className="font-semibold text-indigo-600 underline"
          >
            Show all projects
          </button>
        </Card>
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="hidden grid-cols-[minmax(0,2fr)_170px_110px_110px_auto] gap-4 border-b border-slate-200 bg-slate-50 px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 lg:grid">
            <div>Project &amp; Original Request</div>
            <div>Readiness</div>
            <div>Decisions</div>
            <div>Updated</div>
            <div className="text-right">Actions</div>
          </div>

          <div className="divide-y divide-slate-100">
            {filteredItems.map((project) => {
              const isActive = analysis?.analysis_id === project.id;
              return (
                <div
                  key={project.id}
                  data-testid={`project-row-${project.id}`}
                  className={`grid grid-cols-1 gap-3 px-4 py-4 text-xs lg:grid-cols-[minmax(0,2fr)_170px_110px_110px_auto] lg:items-center lg:gap-4 ${
                    isActive ? "bg-indigo-50/40" : "hover:bg-slate-50/70"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-slate-900">
                        {project.projectName}
                      </span>
                      {project.isExample && (
                        <Badge variant="indigo">Example</Badge>
                      )}
                      {isActive && <Badge variant="confirmed">Active</Badge>}
                      {project.archived && (
                        <Badge variant="neutral">Archived</Badge>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                      {project.projectType}
                      {project.version ? ` · v${project.version}` : ""}
                    </p>
                    {project.snippet && (
                      <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                        {project.snippet}
                      </p>
                    )}
                  </div>

                  <div>
                    <Badge
                      variant={
                        project.readinessScore >= 70
                          ? "confirmed"
                          : project.readinessScore >= 40
                          ? "unclear"
                          : "neutral"
                      }
                    >
                      {project.readinessScore}/100 ·{" "}
                      {project.readinessClassification}
                    </Badge>
                  </div>

                  <div className="text-slate-700">
                    <span>{project.totalDecisions} total</span>
                    <span className="mx-1 text-slate-300 lg:hidden">·</span>
                    <div
                      className={
                        project.unresolvedDecisions > 0
                          ? "inline font-medium text-amber-700 lg:block"
                          : "inline text-emerald-700 lg:block"
                      }
                    >
                      {project.unresolvedDecisions} unresolved
                    </div>
                  </div>

                  <div className="text-slate-600">
                    <div>
                      {new Date(project.updatedAt).toLocaleDateString()}
                    </div>
                    {project.lastOpenedAt && (
                      <div className="text-[11px] text-slate-400">
                        Opened{" "}
                        {new Date(project.lastOpenedAt).toLocaleDateString()}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 lg:justify-end">
                    <button
                      type="button"
                      onClick={() => void handleOpenProject(project.id)}
                      disabled={
                        openingId === project.id ||
                        (isCloudAuthEnabled && !backendReady)
                      }
                      className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:bg-slate-300"
                    >
                      {openingId === project.id
                        ? "Opening..."
                        : "Open Project"}
                    </button>

                    <button
                      type="button"
                      aria-label={`Download backup for ${project.projectName}`}
                      title="Download complete restorable backup (.briefready.json)"
                      disabled={
                        downloadingId === project.id ||
                        (isCloudAuthEnabled && !backendReady)
                      }
                      onClick={() => void handleDownloadBackup(project)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Backup</span>
                    </button>

                    <button
                      type="button"
                      aria-label={
                        project.archived
                          ? `Restore ${project.projectName}`
                          : `Archive ${project.projectName}`
                      }
                      disabled={
                        archivingId === project.id ||
                        (isCloudAuthEnabled && !backendReady)
                      }
                      onClick={() => void handleToggleArchive(project)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      {project.archived ? (
                        <>
                          <ArchiveRestore className="h-3.5 w-3.5" />
                          <span>Restore</span>
                        </>
                      ) : (
                        <>
                          <Archive className="h-3.5 w-3.5" />
                          <span>Archive</span>
                        </>
                      )}
                    </button>

                    {confirmDeleteId === project.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleConfirmDelete(project.id)}
                          disabled={
                            deletingId === project.id ||
                            (isCloudAuthEnabled && !backendReady)
                          }
                          className="rounded-md bg-rose-600 px-2 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                        >
                          {deletingId === project.id
                            ? "Deleting..."
                            : "Confirm"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-md border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Delete ${project.projectName}`}
                        onClick={() => setConfirmDeleteId(project.id)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <BackupImportModal
        open={backupImportOpen}
        onClose={() => setBackupImportOpen(false)}
      />
      <DocumentImportModal
        open={documentImportOpen}
        onClose={() => setDocumentImportOpen(false)}
      />
      <UnsavedProjectSwitchModal
        open={pendingSwitchAction !== null}
        currentProjectTitle={
          projectTitle || analysis?.project_type || "Untitled Project"
        }
        actionLabel={pendingSwitchAction?.label ?? "switch projects"}
        cloudSyncStatus={cloudSyncStatus}
        busyAction={switchModalBusy}
        errorMessage={switchModalError}
        onSaveAndContinue={() => void handleConfirmSwitchSave()}
        onDiscardAndContinue={() => void handleConfirmSwitchDiscard()}
        onStay={handleStayOnCurrentProject}
      />
    </main>
  );
}
