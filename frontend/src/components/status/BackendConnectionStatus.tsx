"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import { useOptionalAnalysis } from "@/contexts/AnalysisContext";
import { Button } from "@/components/ui/button";

export function BackendConnectionStatus({
  compact = false,
}: {
  compact?: boolean;
}) {
  const ctx = useOptionalAnalysis();
  const connectionState = ctx?.connectionState ?? "connecting";
  const statusDetail = ctx?.statusDetail ?? null;
  const retryConnection = ctx?.retryConnection ?? (() => {});

  if (connectionState === "ready") {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="backend-connection-status"
        data-state="ready"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 text-emerald-950 ${
          compact ? "px-3.5 py-2.5 text-xs sm:text-sm" : "px-4 py-3.5 text-sm"
        }`}
      >
        <div className="flex items-start gap-2.5 text-left">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <div>
            <p className="font-semibold text-emerald-900">You&apos;re connected!</p>
            <p className="text-emerald-800">
              BriefReady is ready. You can start creating your project brief.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (connectionState === "degraded") {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="backend-connection-status"
        data-state="degraded"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 text-amber-950 ${
          compact ? "px-3.5 py-2.5 text-xs sm:text-sm" : "px-4 py-3.5 text-sm"
        }`}
      >
        <div className="flex items-start gap-2.5 text-left">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold text-amber-950">
              Server is responding, finishing startup
            </p>
            <p className="text-amber-900">
              {statusDetail ||
                "BriefReady is reachable, but application readiness checks are still completing."}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={retryConnection}
          className="border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry</span>
        </Button>
      </div>
    );
  }

  if (connectionState === "error") {
    return (
      <div
        role="alert"
        aria-live="assertive"
        data-testid="backend-connection-status"
        data-state="error"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/80 text-red-950 ${
          compact ? "px-3.5 py-2.5 text-xs sm:text-sm" : "px-4 py-3.5 text-sm"
        }`}
      >
        <div className="flex items-start gap-2.5 text-left">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
          <div>
            <p className="font-semibold text-red-950">
              We&apos;re having trouble connecting to the demo server.
            </p>
            <p className="text-red-900">Please try again in a moment.</p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={retryConnection}
          className="border-red-300 bg-white text-red-900 hover:bg-red-100"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry</span>
        </Button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="backend-connection-status"
      data-state="connecting"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 text-indigo-950 ${
        compact ? "px-3.5 py-2.5 text-xs sm:text-sm" : "px-4 py-3.5 text-sm"
      }`}
    >
      <div className="flex items-start gap-2.5 text-left">
        <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-indigo-600" />
        <div>
          <p className="font-semibold text-indigo-950">Waking up BriefReady</p>
          <p className="text-indigo-900">
            Our demo server is starting up. This can take up to a minute on the
            first visit. Please keep this page open. We&apos;ll connect
            automatically.
          </p>
        </div>
      </div>
    </div>
  );
}
