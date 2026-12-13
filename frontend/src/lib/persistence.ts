import type {
  PersistedProjectState,
  PersistedProjectSummary,
} from "@/types/analysis";
export type { PersistedProjectState } from "@/types/analysis";
import { computeReadinessAssessment } from "@/lib/readiness";
import { migrateRemovedChecklistKeys } from "@/lib/briefMerge";

const ACTIVE_PROJECT_KEY = "briefready:v1:active_project_id";
const PROJECT_INDEX_KEY = "briefready:v1:project_index";
const PROJECT_KEY_PREFIX = "briefready:v1:project:";
const PENDING_CLOUD_DRAFT_PREFIX = "briefready:v1:pending_cloud_draft:";
const MAX_STORED_PROJECTS = 12;

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadProjectIndex(): PersistedProjectSummary[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(PROJECT_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadPersistedProject(
  projectId: string
): PersistedProjectState | null {
  const storage = getStorage();
  if (!storage || !projectId) return null;
  try {
    const raw = storage.getItem(`${PROJECT_KEY_PREFIX}${projectId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedProjectState;
    if (!parsed || !parsed.analysis || parsed.analysis.analysis_id !== projectId) {
      return null;
    }
    const restoredChecklist = Array.isArray(parsed.checklist)
      ? parsed.checklist
      : [];
    const migratedRemovedKeys = Array.isArray(parsed.removedChecklistIds)
      ? migrateRemovedChecklistKeys({
          rawRemovedKeys: parsed.removedChecklistIds,
          originalChecklist: Array.isArray(parsed.analysis.deliverables_checklist)
            ? parsed.analysis.deliverables_checklist
            : [],
          currentChecklist: restoredChecklist,
        })
      : [];
    return {
      ...parsed,
      decisionLedger: Array.isArray(parsed.decisionLedger)
        ? parsed.decisionLedger
        : [],
      clarificationResponses: parsed.clarificationResponses ?? {},
      checklist: restoredChecklist,
      editedBriefFields: parsed.editedBriefFields ?? {},
      removedChecklistIds: migratedRemovedKeys,
      briefMergeConflicts: Array.isArray(parsed.briefMergeConflicts)
        ? parsed.briefMergeConflicts
        : [],
      traceabilityLinks: Array.isArray(parsed.traceabilityLinks)
        ? parsed.traceabilityLinks
        : [],
      scopeChangeHistory: Array.isArray(parsed.scopeChangeHistory)
        ? parsed.scopeChangeHistory
        : [],
    };
  } catch {
    return null;
  }
}

export function getActiveProjectId(): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return storage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setActiveProjectId(projectId: string | null): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (projectId) {
      storage.setItem(ACTIVE_PROJECT_KEY, projectId);
    } else {
      storage.removeItem(ACTIVE_PROJECT_KEY);
    }
  } catch {
    // Ignore storage write quota errors gracefully
  }
}

export function savePersistedProject(state: PersistedProjectState): void {
  const storage = getStorage();
  if (!storage || !state.analysis?.analysis_id) return;

  const projectId = state.analysis.analysis_id;
  try {
    storage.setItem(`${PROJECT_KEY_PREFIX}${projectId}`, JSON.stringify(state));
    storage.setItem(ACTIVE_PROJECT_KEY, projectId);

    const readiness = computeReadinessAssessment({
      analysis: state.analysis,
      decisions: state.decisionLedger,
      checklist: state.checklist,
      brief: state.editableBrief ?? state.analysis.generated_brief,
    });

    const resolvedName =
      state.projectTitle?.trim() ||
      state.editableBrief?.project_overview?.split(".")[0]?.slice(0, 120)?.trim() ||
      state.analysis.project_type ||
      "Untitled Project";

    const summary: PersistedProjectSummary = {
      projectId,
      projectName: resolvedName,
      projectType: state.analysis.project_type,
      snippet: state.analysis.original_request.slice(0, 96).trim(),
      updatedAt: state.updatedAt,
      lastOpenedAt: state.lastOpenedAt ?? null,
      archived: Boolean(state.archived),
      archivedAt: state.archivedAt ?? null,
      readinessScore: readiness.overall_score,
      readinessClassification: readiness.classification,
      unresolvedDecisions: readiness.unresolved_decisions_count,
      totalDecisions: state.decisionLedger.length,
    };

    const existing = loadProjectIndex().filter(
      (item) => item.projectId !== projectId
    );
    const nextIndex = [summary, ...existing].slice(0, MAX_STORED_PROJECTS);

    // Prune older projects beyond MAX_STORED_PROJECTS
    const keptIds = new Set(nextIndex.map((i) => i.projectId));
    for (const stale of existing) {
      if (!keptIds.has(stale.projectId)) {
        storage.removeItem(`${PROJECT_KEY_PREFIX}${stale.projectId}`);
      }
    }

    storage.setItem(PROJECT_INDEX_KEY, JSON.stringify(nextIndex));
  } catch {
    // Ignore private-mode / quota errors without disrupting user flow
  }
}

export function deleteLocalProject(projectId: string): void {
  const storage = getStorage();
  if (!storage || !projectId) return;
  try {
    storage.removeItem(`${PROJECT_KEY_PREFIX}${projectId}`);
    if (storage.getItem(ACTIVE_PROJECT_KEY) === projectId) {
      storage.removeItem(ACTIVE_PROJECT_KEY);
    }
    const nextIndex = loadProjectIndex().filter((item) => item.projectId !== projectId);
    storage.setItem(PROJECT_INDEX_KEY, JSON.stringify(nextIndex));
  } catch {
    // Ignore storage cleanup errors
  }
}

export function setLocalProjectArchived(
  projectId: string,
  archived: boolean
): PersistedProjectState | null {
  const loaded = loadPersistedProject(projectId);
  if (!loaded) return null;
  const updated: PersistedProjectState = {
    ...loaded,
    archived,
    archivedAt: archived ? new Date().toISOString() : null,
    updatedAt: new Date().toISOString(),
  };
  savePersistedProject(updated);
  return updated;
}

export function clearAllPersistedProjects(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const idx = loadProjectIndex();
    for (const item of idx) {
      storage.removeItem(`${PROJECT_KEY_PREFIX}${item.projectId}`);
    }
    storage.removeItem(PROJECT_INDEX_KEY);
    storage.removeItem(ACTIVE_PROJECT_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}

export function loadAllLocalProjectsForMigration(): PersistedProjectState[] {
  const idx = loadProjectIndex();
  const seen = new Set<string>();
  const collected: PersistedProjectState[] = [];
  for (const item of idx) {
    if (!item.projectId || seen.has(item.projectId)) continue;
    seen.add(item.projectId);
    const hydrated = loadPersistedProject(item.projectId);
    if (hydrated) {
      collected.push(hydrated);
    }
  }
  return collected;
}

export interface PendingCloudDraft {
  userId: string;
  projectId: string;
  expectedVersion: number | null;
  state: PersistedProjectState;
  savedAt: string;
}

export function savePendingCloudDraft(
  userId: string,
  projectId: string,
  expectedVersion: number | null,
  state: PersistedProjectState
): void {
  const storage = getStorage();
  if (!storage || !userId || !projectId) return;
  try {
    const payload: PendingCloudDraft = {
      userId,
      projectId,
      expectedVersion,
      state,
      savedAt: new Date().toISOString(),
    };
    storage.setItem(
      `${PENDING_CLOUD_DRAFT_PREFIX}${userId}`,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadPendingCloudDraft(userId: string): PendingCloudDraft | null {
  const storage = getStorage();
  if (!storage || !userId) return null;
  try {
    const raw = storage.getItem(`${PENDING_CLOUD_DRAFT_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingCloudDraft;
    if (!parsed || parsed.userId !== userId || !parsed.state?.analysis?.analysis_id) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingCloudDraft(userId: string): void {
  const storage = getStorage();
  if (!storage || !userId) return;
  try {
    storage.removeItem(`${PENDING_CLOUD_DRAFT_PREFIX}${userId}`);
  } catch {
    // Ignore cleanup errors
  }
}
