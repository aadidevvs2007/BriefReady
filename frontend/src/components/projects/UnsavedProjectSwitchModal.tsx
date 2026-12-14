"use client";

import React from "react";
import { AlertTriangle, Loader2, Save, Trash2 } from "lucide-react";
import type { CloudSyncStatus } from "@/types/analysis";
import { Button } from "@/components/ui/button";

export function UnsavedProjectSwitchModal({
  open,
  currentProjectTitle,
  actionLabel,
  cloudSyncStatus,
  busyAction,
  errorMessage,
  onSaveAndContinue,
  onDiscardAndContinue,
  onStay,
}: {
  open: boolean;
  currentProjectTitle: string;
  actionLabel: string;
  cloudSyncStatus: CloudSyncStatus;
  busyAction: "save" | "discard" | null;
  errorMessage: string | null;
  onSaveAndContinue: () => void;
  onDiscardAndContinue: () => void;
  onStay: () => void;
}) {
  if (!open) return null;

  const isFailedOrConflict =
    cloudSyncStatus === "error" ||
    cloudSyncStatus === "offline" ||
    cloudSyncStatus === "conflict";

  const statusHeadline =
    cloudSyncStatus === "conflict"
      ? "Your current project has an unresolved cloud save conflict."
      : cloudSyncStatus === "offline" || cloudSyncStatus === "error"
      ? "Recent edits to your current project have not finished saving to cloud storage."
      : cloudSyncStatus === "saving"
      ? "A cloud save is still finishing for your current project."
      : "You have unsaved edits in your current project.";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsaved-project-switch-title"
      data-testid="unsaved-project-switch-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2
              id="unsaved-project-switch-title"
              className="text-base font-semibold text-slate-900"
            >
              Unsaved Changes Before Switching Projects
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {statusHeadline} Choose how to handle edits in{" "}
              <span className="font-semibold text-slate-800">
                {currentProjectTitle || "the current project"}
              </span>{" "}
              before you {actionLabel}.
            </p>
          </div>
        </div>

        <div
          className={`mt-4 rounded-lg border px-3.5 py-2.5 text-xs ${
            isFailedOrConflict
              ? "border-amber-300 bg-amber-50 text-amber-950"
              : "border-slate-200 bg-slate-50 text-slate-700"
          }`}
        >
          {isFailedOrConflict
            ? "Saving first waits for confirmed cloud persistence. If you discard, only your unpersisted local edits are cleared—your previously saved cloud version remains intact."
            : "Saving flushes all pending edits to your account before switching. Discarding clears only unpersisted local edits without reverting previously saved cloud versions."}
        </div>

        {errorMessage && (
          <div
            role="alert"
            data-testid="unsaved-switch-error"
            className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900"
          >
            {errorMessage}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyAction !== null}
            onClick={onStay}
            data-testid="unsaved-switch-stay-btn"
          >
            Stay on Current Project
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyAction !== null}
            onClick={onDiscardAndContinue}
            data-testid="unsaved-switch-discard-btn"
            className="border-rose-200 text-rose-700 hover:bg-rose-50"
          >
            {busyAction === "discard" ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                <span>Checking Save Status...</span>
              </>
            ) : (
              <>
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                <span>Discard Unsaved Changes</span>
              </>
            )}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busyAction !== null}
            onClick={onSaveAndContinue}
            data-testid="unsaved-switch-save-btn"
          >
            {busyAction === "save" ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Save className="mr-1.5 h-3.5 w-3.5" />
                <span>Save & Continue</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
