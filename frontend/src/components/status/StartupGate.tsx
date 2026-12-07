"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { useOptionalAnalysis } from "@/contexts/AnalysisContext";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const STARTUP_GRACE_MS = 180;

type StageState = "pending" | "active" | "done" | "warning" | "error";

interface StartupStageRow {
  id: string;
  label: string;
  state: StageState;
}

export function StartupGate({
  children,
  graceMs = STARTUP_GRACE_MS,
}: {
  children: React.ReactNode;
  graceMs?: number;
}) {
  const ctx = useOptionalAnalysis();
  const connectionState = ctx?.connectionState ?? "ready";
  const backendHealth = ctx?.backendHealth ?? null;
  const backendReadiness = ctx?.backendReadiness ?? null;
  const statusDetail = ctx?.statusDetail ?? null;
  const attemptCount = ctx?.attemptCount ?? 0;
  const workspacePrepared = ctx?.workspacePrepared ?? false;
  const retryConnection = ctx?.retryConnection ?? (() => {});

  const [mounted, setMounted] = useState(false);
  const [graceElapsed, setGraceElapsed] = useState(graceMs === 0);
  const [dismissed, setDismissed] = useState(false);
  const [hasShownGate, setHasShownGate] = useState(false);
  const [isFadingOut, setIsFadingOut] = useState(false);
  const [overlayRemoved, setOverlayRemoved] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (graceMs <= 0) {
      setGraceElapsed(true);
      return;
    }
    const timer = setTimeout(() => {
      setGraceElapsed(true);
    }, graceMs);
    return () => clearTimeout(timer);
  }, [graceMs]);

  const backendNeedsGate =
    connectionState !== "ready" &&
    !dismissed &&
    (graceElapsed ||
      connectionState === "degraded" ||
      connectionState === "error");

  useEffect(() => {
    if (backendNeedsGate && !hasShownGate) {
      setHasShownGate(true);
      setIsFadingOut(false);
      setOverlayRemoved(false);
    }
  }, [backendNeedsGate, hasShownGate]);

  useEffect(() => {
    if (!hasShownGate) return;
    if (connectionState === "ready" || dismissed) {
      const holdTimer = setTimeout(() => {
        setIsFadingOut(true);
      }, dismissed ? 0 : 220);
      const removeTimer = setTimeout(() => {
        setOverlayRemoved(true);
      }, dismissed ? 250 : 520);
      return () => {
        clearTimeout(holdTimer);
        clearTimeout(removeTimer);
      };
    }
    setIsFadingOut(false);
    setOverlayRemoved(false);
  }, [hasShownGate, connectionState, dismissed]);

  const showOverlay = hasShownGate && !overlayRemoved;
  const isReadyNow = connectionState === "ready";
  const isError = connectionState === "error";
  const isDegraded = connectionState === "degraded";
  const gateBlocking = showOverlay && !isReadyNow && !dismissed;

  // Map genuine startup stages strictly to real observed operations
  const stage1Done = mounted && attemptCount >= 1;
  const stage2Done = backendHealth !== null;
  const stage3Done =
    isReadyNow ||
    (backendReadiness !== null &&
      backendReadiness.ready === true &&
      !isDegraded);
  const stage4Done = isReadyNow && (workspacePrepared || stage3Done);
  const stage5Done = isReadyNow;

  const stages: StartupStageRow[] = [
    {
      id: "init",
      label: "Initialising BriefReady.",
      state: stage1Done ? "done" : "active",
    },
    {
      id: "connect",
      label: "Connecting to demo server.",
      state: stage2Done
        ? "done"
        : isError
        ? "error"
        : stage1Done
        ? "active"
        : "pending",
    },
    {
      id: "verify",
      label: "Verifying backend readiness.",
      state: stage3Done
        ? "done"
        : isDegraded
        ? "warning"
        : isError && stage2Done
        ? "error"
        : stage2Done
        ? "active"
        : "pending",
    },
    {
      id: "prepare",
      label: "Preparing workspace.",
      state: stage4Done
        ? "done"
        : stage3Done
        ? "active"
        : "pending",
    },
    {
      id: "ready",
      label: "Ready.",
      state: stage5Done ? "done" : "pending",
    },
  ];

  const handleRetry = () => {
    setDismissed(false);
    setHasShownGate(true);
    setIsFadingOut(false);
    setOverlayRemoved(false);
    retryConnection();
  };

  const handleContinueToWebsite = () => {
    setDismissed(true);
  };

  const statusHeadline = isReadyNow
    ? "Connection verified — opening BriefReady."
    : isError
    ? "The demo server did not become ready in time."
    : isDegraded
    ? "Server is reachable — finishing dependency readiness checks."
    : "Waking the demo server on the free hosting tier. Usually takes 20–50 seconds on first visit.";

  return (
    <>
      <div
        aria-hidden={gateBlocking ? "true" : undefined}
        className={
          gateBlocking ? "pointer-events-none invisible select-none" : undefined
        }
      >
        {children}
      </div>

      {showOverlay && (
        <div
          data-testid="startup-screen"
          data-state={connectionState}
          role="dialog"
          aria-modal="true"
          aria-labelledby="startup-heading"
          className={cn(
            "fixed inset-0 z-50 flex min-h-screen items-center justify-center overflow-y-auto bg-[#070D1B] px-4 py-8 text-slate-100 transition-opacity duration-300 motion-reduce:transition-none",
            isFadingOut ? "pointer-events-none opacity-0" : "opacity-100"
          )}
        >
          {/* Subtle purple/indigo and cyan ambient lighting */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <div className="absolute -left-24 -top-24 h-96 w-96 rounded-full bg-indigo-600/20 blur-3xl" />
            <div className="absolute -bottom-24 -right-24 h-96 w-96 rounded-full bg-cyan-500/15 blur-3xl" />
          </div>

          <div className="relative w-full max-w-lg rounded-2xl border border-slate-800/90 bg-slate-900/90 p-6 shadow-2xl backdrop-blur sm:p-8">
            {/* Brand Header */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-lg shadow-indigo-600/30">
                  <Sparkles className="h-5 w-5" />
                </span>
                <div>
                  <span className="text-base font-bold tracking-tight text-white">
                    BriefReady
                  </span>
                  <p className="text-xs font-medium text-cyan-300">
                    BriefReady Intelligence
                  </p>
                </div>
              </div>
              <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 font-mono text-[11px] text-slate-300">
                {attemptCount > 0 ? `Probe #${attemptCount}` : "Starting"}
              </span>
            </div>

            {/* Heading & Tagline */}
            <div className="mt-6">
              <h1
                id="startup-heading"
                className="text-2xl font-bold tracking-tight text-white sm:text-3xl"
              >
                Preparing BriefReady
              </h1>
              <p className="mt-1.5 text-sm text-slate-300">
                From client requests to clearly defined project scope.
              </p>
            </div>

            {/* Indeterminate or Complete Progress Bar (never fabricates percentages) */}
            <div className="mt-5">
              <div
                aria-hidden="true"
                className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
              >
                {isReadyNow ? (
                  <div className="h-full w-full rounded-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400 transition-all duration-300 motion-reduce:transition-none" />
                ) : isError ? (
                  <div className="h-full w-full rounded-full bg-red-500/60" />
                ) : (
                  <div className="h-full w-2/5 rounded-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-indigo-400 animate-briefready-indeterminate" />
                )}
              </div>
              <p
                role="status"
                aria-live="polite"
                className="mt-2.5 text-xs leading-relaxed text-slate-300"
              >
                {statusHeadline}
              </p>
            </div>

            {/* Genuine Startup Stage Checklist */}
            <ol
              aria-label="Startup readiness stages"
              className="mt-5 space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-4"
            >
              {stages.map((stage) => (
                <li
                  key={stage.id}
                  data-stage-id={stage.id}
                  data-stage-state={stage.state}
                  className="flex items-center justify-between gap-3 text-sm"
                >
                  <div className="flex items-center gap-2.5">
                    {stage.state === "done" && (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    )}
                    {stage.state === "active" && (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan-400 motion-reduce:animate-none" />
                    )}
                    {stage.state === "warning" && (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                    )}
                    {stage.state === "error" && (
                      <WifiOff className="h-4 w-4 shrink-0 text-red-400" />
                    )}
                    {stage.state === "pending" && (
                      <span className="inline-block h-2 w-2 mx-1 rounded-full bg-slate-700" />
                    )}
                    <span
                      className={cn(
                        stage.state === "done"
                          ? "font-medium text-emerald-200"
                          : stage.state === "active"
                          ? "font-medium text-white"
                          : stage.state === "warning"
                          ? "font-medium text-amber-200"
                          : stage.state === "error"
                          ? "font-medium text-red-200"
                          : "text-slate-500"
                      )}
                    >
                      {stage.label}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                    {stage.state === "done"
                      ? "Done"
                      : stage.state === "active"
                      ? "Checking"
                      : stage.state === "warning"
                      ? "Waiting"
                      : stage.state === "error"
                      ? "Timed out"
                      : "Pending"}
                  </span>
                </li>
              ))}
            </ol>

            {/* Timeout / Degraded Guidance & Fallback Actions */}
            {(isError || isDegraded) && (
              <div
                className={cn(
                  "mt-5 rounded-xl border p-4 text-xs leading-relaxed",
                  isError
                    ? "border-red-500/40 bg-red-950/40 text-red-100"
                    : "border-amber-500/40 bg-amber-950/40 text-amber-100"
                )}
              >
                <p className="font-semibold">
                  {isError
                    ? "Unable to complete server startup check"
                    : "Server responded — finishing readiness checks"}
                </p>
                <p className="mt-1 text-slate-300">
                  {statusDetail ||
                    "The free Render backend instance can sleep after inactivity. You can retry the connection now or continue to explore the public website (server analysis stays disabled until readiness is confirmed)."}
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleRetry}
                    className="gap-1.5 bg-indigo-600 text-white hover:bg-indigo-500"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Retry</span>
                  </Button>

                  {(isError || attemptCount >= 4) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleContinueToWebsite}
                      className="gap-1.5 border-slate-600 bg-slate-800/80 text-slate-100 hover:bg-slate-700 hover:text-white"
                    >
                      <span>Continue to Website</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
