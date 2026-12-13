"use client";

import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";

export function CloudSyncBanner() {
  const {
    isCloudAuthEnabled,
    analysis,
    cloudSyncStatus,
    cloudSyncError,
    saveCurrentProjectToCloud,
    reloadCloudConflictProject,
  } = useAnalysis();

  if (!isCloudAuthEnabled || !analysis) return null;
  if (
    cloudSyncStatus !== "error" &&
    cloudSyncStatus !== "offline" &&
    cloudSyncStatus !== "conflict"
  ) {
    return null;
  }

  return (
    <div
      role="alert"
      data-testid="cloud-sync-banner"
      className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 print:hidden"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <span className="font-semibold">
              {cloudSyncStatus === "conflict"
                ? "Conflict requires review: "
                : cloudSyncStatus === "offline"
                ? "Offline — changes pending sync: "
                : "Save failed: "}
            </span>
            <span>{cloudSyncError}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cloudSyncStatus === "conflict" ? (
            <>
              <button
                type="button"
                onClick={() => void reloadCloudConflictProject()}
                className="rounded-md border border-amber-400 bg-white px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100"
              >
                Load Latest Server Version
              </button>
              <button
                type="button"
                onClick={() =>
                  void saveCurrentProjectToCloud({ forceOverwrite: true })
                }
                className="rounded-md bg-amber-700 px-2.5 py-1 font-semibold text-white hover:bg-amber-800"
              >
                Overwrite Cloud with My Edits
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void saveCurrentProjectToCloud()}
              className="inline-flex items-center gap-1 rounded-md bg-amber-700 px-2.5 py-1 font-semibold text-white hover:bg-amber-800"
            >
              <RefreshCw className="h-3 w-3" />
              Retry Cloud Save
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
