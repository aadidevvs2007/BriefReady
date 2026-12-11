import { DECISION_STATUS_ORDER } from "@/lib/decisionLedger";
import { computeReadinessAssessment } from "@/lib/readiness";
import type {
  DecisionLedgerEntry,
  DecisionStatus,
  PersistedProjectState,
  ReadinessAssessment,
} from "@/types/analysis";

export const PROJECT_BACKUP_FORMAT = "briefready-project-backup";
export const PROJECT_BACKUP_SCHEMA_VERSION = 1;
export const MAX_BACKUP_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface BriefReadyBackupPayload {
  format: typeof PROJECT_BACKUP_FORMAT;
  schema_version: number;
  exported_at: string;
  project_meta: {
    original_project_id: string;
    project_name: string;
    project_type: string;
    cloud_version: number | null;
    is_example: boolean;
    archived: boolean;
    archived_at: string | null;
    last_opened_at: string | null;
  };
  state: PersistedProjectState;
  computed_readiness: ReadinessAssessment;
}

export interface BackupImportPreview {
  originalProjectId: string;
  generatedNewProjectId: string;
  projectName: string;
  projectType: string;
  requestPreview: string;
  requirementsCount: number;
  decisionsCount: number;
  checklistCount: number;
  readinessScore: number;
  readinessClassification: string;
  schemaVersion: number;
  exportedAt: string;
}

export interface BackupValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  preview: BackupImportPreview | null;
  normalizedState: PersistedProjectState | null;
}

const VALID_STATUSES = new Set<string>(DECISION_STATUS_ORDER);

function generateImportedProjectId(originalId: string): string {
  const safeStem = originalId
    .replace(/[^a-zA-Z0-9_-]+/g, "")
    .slice(0, 18);
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return `imp_${safeStem || "proj"}_${rand}`;
}

export function buildProjectBackupPayload(params: {
  projectName: string;
  state: PersistedProjectState;
  cloudVersion?: number | null;
  isExample?: boolean;
}): BriefReadyBackupPayload {
  const { projectName, state, cloudVersion = null, isExample = false } = params;
  const exportedAt = new Date().toISOString();
  const cleanName =
    projectName.trim() ||
    state.projectTitle?.trim() ||
    state.analysis.project_type ||
    "Untitled Scoping Project";

  // Build clean, portable state free of tokens, credentials, or user account identifiers.
  const cleanState: PersistedProjectState = {
    version: 1,
    projectTitle: cleanName,
    archived: Boolean(state.archived),
    archivedAt: state.archivedAt ?? null,
    lastOpenedAt: state.lastOpenedAt ?? null,
    analysis: state.analysis,
    clarificationResponses: state.clarificationResponses ?? {},
    decisionLedger: state.decisionLedger ?? [],
    editableBrief: state.editableBrief ?? state.analysis.generated_brief,
    checklist: state.checklist ?? state.analysis.deliverables_checklist ?? [],
    editedBriefFields: state.editedBriefFields ?? {},
    removedChecklistIds: state.removedChecklistIds ?? [],
    briefMergeConflicts: state.briefMergeConflicts ?? [],
    updatedAt: state.updatedAt || exportedAt,
  };

  const readiness = computeReadinessAssessment({
    analysis: cleanState.analysis,
    decisions: cleanState.decisionLedger,
    checklist: cleanState.checklist,
    brief: cleanState.editableBrief ?? cleanState.analysis.generated_brief,
  });

  return {
    format: PROJECT_BACKUP_FORMAT,
    schema_version: PROJECT_BACKUP_SCHEMA_VERSION,
    exported_at: exportedAt,
    project_meta: {
      original_project_id: cleanState.analysis.analysis_id,
      project_name: cleanName,
      project_type: cleanState.analysis.project_type,
      cloud_version: cloudVersion,
      is_example: Boolean(isExample),
      archived: Boolean(cleanState.archived),
      archived_at: cleanState.archivedAt ?? null,
      last_opened_at: cleanState.lastOpenedAt ?? null,
    },
    state: cleanState,
    computed_readiness: readiness,
  };
}

export function validateProjectBackupText(
  rawText: string,
  options?: { byteLength?: number; forceNewProjectId?: boolean }
): BackupValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (
    typeof options?.byteLength === "number" &&
    options.byteLength > MAX_BACKUP_FILE_BYTES
  ) {
    return {
      ok: false,
      errors: [
        `Backup file exceeds maximum allowed size (${Math.round(MAX_BACKUP_FILE_BYTES / (1024 * 1024))} MB).`,
      ],
      warnings,
      preview: null,
      normalizedState: null,
    };
  }

  let parsed: Record<string, unknown>;
  try {
    const json = JSON.parse(rawText);
    if (!json || typeof json !== "object" || Array.isArray(json)) {
      return {
        ok: false,
        errors: ["Backup file must contain a valid JSON object."],
        warnings,
        preview: null,
        normalizedState: null,
      };
    }
    parsed = json as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      errors: ["Malformed JSON file. Choose a valid .briefready.json backup."],
      warnings,
      preview: null,
      normalizedState: null,
    };
  }

  if (parsed.format !== PROJECT_BACKUP_FORMAT) {
    errors.push(
      `Unsupported backup format identifier. Expected "${PROJECT_BACKUP_FORMAT}".`
    );
  }
  const schemaVersion = Number(parsed.schema_version);
  if (
    !Number.isInteger(schemaVersion) ||
    schemaVersion < 1 ||
    schemaVersion > PROJECT_BACKUP_SCHEMA_VERSION
  ) {
    errors.push(
      `Unsupported backup schema_version (${String(parsed.schema_version)}). Supported version: ${PROJECT_BACKUP_SCHEMA_VERSION}.`
    );
  }

  const stateObj = parsed.state as Record<string, unknown> | undefined;
  if (!stateObj || typeof stateObj !== "object" || Array.isArray(stateObj)) {
    errors.push("Backup payload is missing a valid 'state' object.");
  }

  const analysis = stateObj?.analysis as Record<string, unknown> | undefined;
  if (!analysis || typeof analysis !== "object" || Array.isArray(analysis)) {
    errors.push("Backup state is missing 'analysis'.");
  } else {
    if (typeof analysis.analysis_id !== "string" || !analysis.analysis_id.trim()) {
      errors.push("Backup analysis is missing a valid 'analysis_id'.");
    }
    if (
      typeof analysis.original_request !== "string" ||
      !analysis.original_request.trim()
    ) {
      errors.push("Backup analysis is missing 'original_request' wording.");
    }
    if (!Array.isArray(analysis.requirements)) {
      errors.push("Backup analysis must include a 'requirements' array.");
    }
    if (
      !analysis.generated_brief ||
      typeof analysis.generated_brief !== "object"
    ) {
      errors.push("Backup analysis is missing 'generated_brief'.");
    }
  }

  if (stateObj && !Array.isArray(stateObj.decisionLedger)) {
    errors.push("Backup state must include 'decisionLedger' as an array.");
  }
  if (stateObj && !Array.isArray(stateObj.checklist)) {
    errors.push("Backup state must include 'checklist' as an array.");
  }

  if (errors.length > 0 || !stateObj || !analysis) {
    return {
      ok: false,
      errors,
      warnings,
      preview: null,
      normalizedState: null,
    };
  }

  const rawReqs = Array.isArray(analysis.requirements)
    ? (analysis.requirements as Array<Record<string, unknown>>)
    : [];
  const reqIds = new Set<string>();
  for (const req of rawReqs) {
    const rid = typeof req?.id === "string" ? req.id.trim() : "";
    if (!rid) {
      errors.push("A requirement in backup analysis is missing a valid 'id'.");
      break;
    }
    if (reqIds.has(rid)) {
      errors.push(`Duplicate requirement ID "${rid}" found in backup analysis.`);
      break;
    }
    reqIds.add(rid);
  }

  const questionIds = new Set<string>(
    (Array.isArray(analysis.clarification_questions)
      ? (analysis.clarification_questions as Array<Record<string, unknown>>)
      : []
    )
      .map((q) => (typeof q?.id === "string" ? q.id : ""))
      .filter(Boolean)
  );
  const missingDecisionIds = new Set<string>(
    (Array.isArray(analysis.missing_decisions)
      ? (analysis.missing_decisions as Array<Record<string, unknown>>)
      : []
    )
      .map((m) => (typeof m?.id === "string" ? m.id : ""))
      .filter(Boolean)
  );
  const contradictionIds = new Set<string>(
    (Array.isArray(analysis.contradictions)
      ? (analysis.contradictions as Array<Record<string, unknown>>)
      : []
    )
      .map((c) => (typeof c?.id === "string" ? c.id : ""))
      .filter(Boolean)
  );

  const briefCandidate =
    (stateObj.editableBrief && typeof stateObj.editableBrief === "object"
      ? stateObj.editableBrief
      : analysis.generated_brief) as Record<string, unknown>;
  if (typeof briefCandidate.project_overview !== "string") {
    errors.push("Backup brief is missing a valid 'project_overview' string.");
  }

  const ledger = stateObj.decisionLedger as DecisionLedgerEntry[];
  const decisionIds = new Set<string>();
  for (const entry of ledger) {
    if (!entry || typeof entry !== "object") {
      errors.push("Backup decisionLedger contains a malformed entry.");
      break;
    }
    if (typeof entry.id !== "string" || !entry.id.trim()) {
      errors.push("A Decision Ledger entry is missing its 'id'.");
      break;
    }
    if (decisionIds.has(entry.id)) {
      errors.push(`Duplicate Decision Ledger ID "${entry.id}" found in backup.`);
      break;
    }
    decisionIds.add(entry.id);
    if (!VALID_STATUSES.has(entry.status as DecisionStatus)) {
      errors.push(
        `Decision ${entry.id} has invalid status "${String(entry.status)}".`
      );
    }
    if (
      entry.status === "Confirmed" &&
      !(entry.clientResponse ?? "").trim()
    ) {
      errors.push(
        `Decision ${entry.id} is marked Confirmed without a non-empty clientResponse.`
      );
    }
    if (Array.isArray(entry.linkedRequirementIds)) {
      for (const linkedReq of entry.linkedRequirementIds) {
        if (linkedReq && !reqIds.has(linkedReq)) {
          warnings.push(
            `Decision ${entry.id} references requirement ${linkedReq}, which is not listed in active requirements.`
          );
        }
      }
    }
    if (entry.linkedQuestionId && !questionIds.has(entry.linkedQuestionId)) {
      warnings.push(
        `Decision ${entry.id} references question ${entry.linkedQuestionId}, which is not present in clarification questions.`
      );
    }
    if (
      entry.linkedMissingDecisionId &&
      !missingDecisionIds.has(entry.linkedMissingDecisionId)
    ) {
      warnings.push(
        `Decision ${entry.id} references gap ${entry.linkedMissingDecisionId}, which is not present in missing decisions.`
      );
    }
    if (
      entry.linkedContradictionId &&
      !contradictionIds.has(entry.linkedContradictionId)
    ) {
      warnings.push(
        `Decision ${entry.id} references contradiction ${entry.linkedContradictionId}, which is not present in contradictions.`
      );
    }
  }

  const checklistIds = new Set<string>();
  const checklistArr = stateObj.checklist as Array<Record<string, unknown>>;
  for (const item of checklistArr) {
    if (!item || typeof item !== "object") {
      errors.push("Backup checklist contains a malformed item.");
      break;
    }
    const cid = typeof item.id === "string" ? item.id.trim() : "";
    const ctitle = typeof item.title === "string" ? item.title : "";
    if (!cid || typeof item.title !== "string" || !ctitle.trim()) {
      errors.push("A checklist item in backup is missing a valid 'id' or 'title'.");
      break;
    }
    if (checklistIds.has(cid)) {
      errors.push(`Duplicate checklist item ID "${cid}" found in backup.`);
      break;
    }
    checklistIds.add(cid);
    const srcReq =
      typeof item.source_requirement_id === "string"
        ? item.source_requirement_id
        : "";
    if (srcReq && !reqIds.has(srcReq)) {
      warnings.push(
        `Checklist item ${cid} references requirement ${srcReq}, which is missing from active requirements.`
      );
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      errors,
      warnings,
      preview: null,
      normalizedState: null,
    };
  }

  const metaObj =
    parsed.project_meta && typeof parsed.project_meta === "object"
      ? (parsed.project_meta as Record<string, unknown>)
      : {};

  const originalId = String(analysis.analysis_id).trim();
  const useFreshId = options?.forceNewProjectId !== false;
  const newProjectId = useFreshId
    ? generateImportedProjectId(originalId)
    : originalId;

  const projectName = String(
    metaObj.project_name ||
      (stateObj.projectTitle as string) ||
      analysis.project_type ||
      "Imported BriefReady Project"
  )
    .trim()
    .slice(0, 200);

  const typedState = stateObj as unknown as PersistedProjectState;
  const updatedAnalysis = {
    ...typedState.analysis,
    analysis_id: newProjectId,
  };
  const updatedLedger = typedState.decisionLedger.map((d) => ({
    ...d,
    projectId: newProjectId,
  }));

  const normalizedState: PersistedProjectState = {
    version: 1,
    projectTitle: projectName,
    archived: false,
    archivedAt: null,
    lastOpenedAt: new Date().toISOString(),
    analysis: updatedAnalysis,
    clarificationResponses: typedState.clarificationResponses ?? {},
    decisionLedger: updatedLedger,
    editableBrief: typedState.editableBrief ?? updatedAnalysis.generated_brief,
    checklist: typedState.checklist ?? updatedAnalysis.deliverables_checklist ?? [],
    editedBriefFields: typedState.editedBriefFields ?? {},
    removedChecklistIds: typedState.removedChecklistIds ?? [],
    briefMergeConflicts: typedState.briefMergeConflicts ?? [],
    updatedAt: new Date().toISOString(),
  };

  const readiness = computeReadinessAssessment({
    analysis: normalizedState.analysis,
    decisions: normalizedState.decisionLedger,
    checklist: normalizedState.checklist,
    brief:
      normalizedState.editableBrief ?? normalizedState.analysis.generated_brief,
  });

  return {
    ok: true,
    errors: [],
    warnings,
    preview: {
      originalProjectId: originalId,
      generatedNewProjectId: newProjectId,
      projectName,
      projectType: normalizedState.analysis.project_type || "General Project",
      requestPreview: normalizedState.analysis.original_request.slice(0, 180),
      requirementsCount: normalizedState.analysis.requirements.length,
      decisionsCount: normalizedState.decisionLedger.length,
      checklistCount: normalizedState.checklist.length,
      readinessScore: readiness.overall_score,
      readinessClassification: readiness.classification,
      schemaVersion,
      exportedAt: String(parsed.exported_at || ""),
    },
    normalizedState,
  };
}
