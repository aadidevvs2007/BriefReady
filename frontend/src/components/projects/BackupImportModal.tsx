"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  FileJson,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import {
  MAX_BACKUP_FILE_BYTES,
  validateProjectBackupText,
  type BackupValidationResult,
} from "@/lib/projectBackup";
import { Button } from "@/components/ui/button";

export function BackupImportModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { importBackupProject } = useAnalysis();

  const [filename, setFilename] = useState<string | null>(null);
  const [validation, setValidation] = useState<BackupValidationResult | null>(
    null
  );
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  if (!open) return null;

  const resetModal = () => {
    setFilename(null);
    setValidation(null);
    setImportError(null);
    setImporting(false);
  };

  const handleClose = () => {
    resetModal();
    onClose();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setImportError(null);
    setValidation(null);
    if (!file) return;

    setFilename(file.name);
    if (!file.name.toLowerCase().endsWith(".json")) {
      setValidation({
        ok: false,
        errors: [
          "Please select a .briefready.json backup file. Word/PDF documents can be imported via Import Client Request instead.",
        ],
        warnings: [],
        preview: null,
        normalizedState: null,
      });
      return;
    }

    if (file.size > MAX_BACKUP_FILE_BYTES) {
      setValidation({
        ok: false,
        errors: [
          `File exceeds maximum ${Math.round(MAX_BACKUP_FILE_BYTES / (1024 * 1024))} MB backup limit.`,
        ],
        warnings: [],
        preview: null,
        normalizedState: null,
      });
      return;
    }

    const rawText = await file.text();
    const res = validateProjectBackupText(rawText, {
      byteLength: file.size,
      forceNewProjectId: true,
    });
    setValidation(res);
  };

  const handleConfirmImport = async () => {
    if (!validation?.ok || !validation.normalizedState) return;
    setImporting(true);
    setImportError(null);
    const res = await importBackupProject(validation.normalizedState);
    setImporting(false);
    if (!res.ok) {
      setImportError(res.error || "Unable to import project backup.");
      return;
    }
    resetModal();
    onClose();
    router.push("/dashboard");
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-import-title"
      data-testid="backup-import-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
              <FileJson className="h-4 w-4" />
            </span>
            <div>
              <h2
                id="backup-import-title"
                className="text-base font-semibold text-slate-900"
              >
                Import Complete Project Backup
              </h2>
              <p className="text-xs text-slate-500">
                Restore a portable <code>.briefready.json</code> file as a new
                project without overwriting existing records or calling Gemini.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close backup import modal"
            onClick={handleClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 text-center hover:border-indigo-400 hover:bg-indigo-50/30">
            <Upload className="h-6 w-6 text-slate-500" />
            <span className="mt-2 text-xs font-semibold text-slate-800">
              {filename || "Choose a .briefready.json backup file"}
            </span>
            <span className="mt-1 text-[11px] text-slate-500">
              Validated locally before creating any project (max 5 MB)
            </span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleFileChange(e)}
              className="sr-only"
              data-testid="backup-file-input"
            />
          </label>

          {validation && !validation.ok && (
            <div
              role="alert"
              data-testid="backup-validation-error"
              className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <p className="font-semibold">
                    Backup validation failed — existing projects were not
                    modified
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {validation.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {validation?.ok && validation.preview && (
            <div
              data-testid="backup-import-preview"
              className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 text-xs text-slate-800"
            >
              <div className="flex items-center gap-2 font-semibold text-emerald-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>Valid BriefReady Backup — Ready to Import</span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-emerald-200/70 pt-3">
                <div>
                  <dt className="text-slate-500">Project Name</dt>
                  <dd className="font-semibold text-slate-900">
                    {validation.preview.projectName}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">New Project ID</dt>
                  <dd className="font-mono text-[11px] text-slate-800">
                    {validation.preview.generatedNewProjectId}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Contents</dt>
                  <dd className="text-slate-800">
                    {validation.preview.requirementsCount} reqs ·{" "}
                    {validation.preview.decisionsCount} decisions ·{" "}
                    {validation.preview.checklistCount} checklist items
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Scope Readiness</dt>
                  <dd className="font-semibold text-slate-900">
                    {validation.preview.readinessScore}/100 (
                    {validation.preview.readinessClassification})
                  </dd>
                </div>
              </dl>
              <p className="mt-2.5 line-clamp-2 text-[11px] text-slate-600">
                Original Request: {validation.preview.requestPreview}
              </p>
              {validation.warnings.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-amber-800">
                  {validation.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {importError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900"
            >
              {importError}
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="outline" size="sm" onClick={handleClose}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!validation?.ok || importing}
            onClick={() => void handleConfirmImport()}
            className="gap-1.5"
          >
            {importing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Importing Project...
              </>
            ) : (
              "Import as New Project"
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
