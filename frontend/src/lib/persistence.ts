import type {
  AnalysisResponse,
  BriefMergeConflict,
  ClarificationResponseState,
  DecisionLedgerEntry,
  DeliverableChecklistItem,
  EditableBriefFieldsMap,
  GeneratedBrief,
  PersistedProjectSummary,
} from "@/types/analysis";
import { computeReadinessAssessment } from "@/lib/readiness";
import { migrateRemovedChecklistKeys } from "@/lib/briefMerge";

const ACTIVE_PROJECT_KEY = "briefready:v1:active_project_id";
const PROJECT_INDEX_KEY = "briefready:v1:project_index";
const PROJECT_KEY_PREFIX = "briefready:v1:project:";
const MAX_STORED_PROJECTS = 12;

export interface PersistedProjectState {
  version: 1;
  analysis: AnalysisResponse;
  clarificationResponses: Record<string, ClarificationResponseState>;
  decisionLedger: DecisionLedgerEntry[];
  editableBrief: GeneratedBrief | null;
  checklist: DeliverableChecklistItem[];
  editedBriefFields?: EditableBriefFieldsMap;
  removedChecklistIds?: string[];
  briefMergeConflicts?: BriefMergeConflict[];
  updatedAt: string;
}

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

    const summary: PersistedProjectSummary = {
      projectId,
      projectType: state.analysis.project_type,
      snippet: state.analysis.original_request.slice(0, 72).trim(),
      updatedAt: state.updatedAt,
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
