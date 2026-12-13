"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Cpu,
  Database,
  RefreshCw,
  Server,
  WifiOff,
} from "lucide-react";
import { useOptionalAnalysis } from "@/contexts/AnalysisContext";
import { useOptionalAuth } from "@/contexts/AuthContext";
import type { CloudSyncStatus } from "@/types/analysis";

export function formatSyncStatusLabel(
  status: CloudSyncStatus,
  isCloudAuthEnabled: boolean
): {
  label: string;
  tone: "emerald" | "indigo" | "amber" | "rose" | "slate";
} {
  if (!isCloudAuthEnabled) {
    return { label: "Local Storage", tone: "slate" };
  }
  switch (status) {
    case "saving":
      return { label: "Saving...", tone: "indigo" };
    case "saved":
      return { label: "Saved", tone: "emerald" };
    case "pending":
      return { label: "Changes Pending", tone: "amber" };
    case "offline":
      return { label: "Offline", tone: "amber" };
    case "error":
      return { label: "Save Failed", tone: "rose" };
    case "conflict":
      return { label: "Conflict Requires Review", tone: "rose" };
    default:
      return { label: "Cloud Ready", tone: "slate" };
  }
}

export function CapabilityStatusPanel({
  compact = false,
  showRetry = true,
}: {
  compact?: boolean;
  showRetry?: boolean;
}) {
  const analysisCtx = useOptionalAnalysis();
  const authCtx = useOptionalAuth();

  const connectionState = analysisCtx?.connectionState ?? "connecting";
  const coreBackendReady = analysisCtx?.coreBackendReady ?? connectionState === "ready";
  const backendHealth = analysisCtx?.backendHealth ?? null;
  const retryConnection = analysisCtx?.retryConnection ?? (() => {});
  const isCloudAuthEnabled = Boolean(authCtx?.isSupabaseEnabled);
  const userSignedIn = Boolean(authCtx?.user);
  const cloudSyncStatus = analysisCtx?.cloudSyncStatus ?? "idle";
  const hasAnalysis = Boolean(analysisCtx?.analysis);

  const geminiConfigured = Boolean(backendHealth?.gemini_configured);
  const syncInfo = formatSyncStatusLabel(cloudSyncStatus, isCloudAuthEnabled);

  const hasWarningState =
    !coreBackendReady ||
    cloudSyncStatus === "error" ||
    cloudSyncStatus === "conflict";

  const [expanded, setExpanded] = useState(!compact);
  const showDetails = !compact || expanded || hasWarningState;

  const backendLabel =
    coreBackendReady
      ? "Connected"
      : connectionState === "error"
      ? "Unavailable"
      : "Waking";
  const storageLabel = isCloudAuthEnabled
    ? userSignedIn
      ? coreBackendReady
        ? "PostgreSQL Ready"
        : "Waiting on API"
      : "Sign In Required"
    : "Local Mode";
  const aiLabel =
    backendHealth === null
      ? "Checking..."
      : geminiConfigured
      ? "Gemini Ready"
      : "AI Unconfigured";
  const syncLabel = !hasAnalysis ? "No Active Brief" : syncInfo.label;

  return (
    <div
      data-testid="capability-status-panel"
      className={`rounded-lg border border-slate-200 bg-white ${
        compact ? "px-3.5 py-2.5 text-xs" : "p-4 text-xs"
      }`}
    >
      {!showDetails ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
            <span className="font-semibold text-slate-700">System Status:</span>
            <span className="inline-flex items-center gap-1">
              <Server className="h-3.5 w-3.5 text-slate-400" />
              <span>API</span>
              <strong className="text-emerald-700">{backendLabel}</strong>
            </span>
            <span className="inline-flex items-center gap-1">
              <Database className="h-3.5 w-3.5 text-slate-400" />
              <span>Storage</span>
              <strong className="text-slate-700">{storageLabel}</strong>
            </span>
            <span className="inline-flex items-center gap-1">
              <Cpu className="h-3.5 w-3.5 text-slate-400" />
              <span>AI</span>
              <strong
                className={
                  backendHealth === null
                    ? "text-slate-500"
                    : geminiConfigured
                    ? "text-emerald-700"
                    : "text-amber-700"
                }
              >
                {aiLabel}
              </strong>
            </span>
          </div>

          <button
            type="button"
            aria-expanded={false}
            onClick={() => setExpanded(true)}
            className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-slate-800"
          >
            <span>Details</span>
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold uppercase tracking-wider text-slate-500">
              Service Availability
            </span>
            <div className="flex items-center gap-3">
              {showRetry && connectionState !== "ready" && (
                <button
                  type="button"
                  onClick={retryConnection}
                  className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:text-indigo-700"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry
                </button>
              )}
              {compact && !hasWarningState && (
                <button
                  type="button"
                  aria-expanded={true}
                  onClick={() => setExpanded(false)}
                  className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-slate-800"
                >
                  <span>Hide details</span>
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50/70 px-2.5 py-1.5">
              <dt className="flex items-center gap-1.5 text-slate-600">
                {connectionState === "error" ? (
                  <WifiOff className="h-3.5 w-3.5 text-rose-600" />
                ) : (
                  <Server className="h-3.5 w-3.5 text-slate-500" />
                )}
                <span>Backend API</span>
              </dt>
              <dd
                className={`font-semibold ${
                  connectionState === "ready"
                    ? "text-emerald-700"
                    : connectionState === "error"
                    ? "text-rose-700"
                    : "text-amber-700"
                }`}
              >
                {backendLabel}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50/70 px-2.5 py-1.5">
              <dt className="flex items-center gap-1.5 text-slate-600">
                <Database className="h-3.5 w-3.5 text-slate-500" />
                <span>Cloud Storage</span>
              </dt>
              <dd
                className={`font-semibold ${
                  isCloudAuthEnabled && userSignedIn && connectionState === "ready"
                    ? "text-emerald-700"
                    : "text-slate-700"
                }`}
              >
                {storageLabel}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50/70 px-2.5 py-1.5">
              <dt className="flex items-center gap-1.5 text-slate-600">
                <Cpu className="h-3.5 w-3.5 text-slate-500" />
                <span>AI Analysis</span>
              </dt>
              <dd
                className={`font-semibold ${
                  backendHealth === null
                    ? "text-slate-500"
                    : geminiConfigured
                    ? "text-emerald-700"
                    : "text-amber-700"
                }`}
              >
                {aiLabel}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50/70 px-2.5 py-1.5">
              <dt className="flex items-center gap-1.5 text-slate-600">
                {syncInfo.tone === "emerald" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Cloud className="h-3.5 w-3.5 text-slate-500" />
                )}
                <span>Sync Status</span>
              </dt>
              <dd className="font-semibold text-slate-800">{syncLabel}</dd>
            </div>
          </dl>

          {backendHealth && !geminiConfigured && (
            <p className="text-[11px] text-slate-600">
              AI extraction is unavailable until <code>GEMINI_API_KEY</code> is
              set on the server. All non-AI workflows—opening saved projects,
              editing briefs, Decision Ledger, Readiness, Example Project, and
              backup import/export—remain fully usable.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
