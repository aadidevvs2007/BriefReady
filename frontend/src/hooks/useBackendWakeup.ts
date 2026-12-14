"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { checkBackendHealth, checkBackendReadiness } from "@/lib/api";
import { isFrontendMaintenanceMode } from "@/lib/maintenance";
import type {
  BackendConnectionState,
  BackendHealth,
  BackendReadiness,
} from "@/types/analysis";

export const WAKEUP_POLL_INTERVAL_MS = 3000;
export const WAKEUP_MAX_WAIT_MS = 90000;
export const WAKEUP_REQUEST_TIMEOUT_MS = 8000;

interface ProbeOutcome {
  state: BackendConnectionState;
  health: BackendHealth | null;
  readiness: BackendReadiness | null;
  detail: string | null;
}

export function isCoreBackendOperational(
  connectionState: BackendConnectionState,
  health: BackendHealth | null,
  readiness: BackendReadiness | null
): boolean {
  if (connectionState === "ready") return true;
  if (connectionState !== "degraded" || !health || !readiness) return false;
  const checks = readiness.checks ?? {};
  const onlyGeminiMissing = checks.gemini_configured === false;
  const nonGeminiHealthy =
    checks.turnstile_ready !== false &&
    (checks.redis_configured ? checks.redis_reachable !== false : true) &&
    checks.hmac_secret_configured !== false &&
    checks.admin_usage_configured !== false &&
    checks.cors_configured !== false &&
    checks.allowed_hosts_configured !== false;
  return onlyGeminiMissing && nonGeminiHealthy;
}

export function useBackendWakeup(params?: {
  onHealthReady?: (health: BackendHealth) => void;
  pollIntervalMs?: number;
  maxWaitMs?: number;
  requestTimeoutMs?: number;
}) {
  const pollIntervalMs = params?.pollIntervalMs ?? WAKEUP_POLL_INTERVAL_MS;
  const maxWaitMs = params?.maxWaitMs ?? WAKEUP_MAX_WAIT_MS;
  const requestTimeoutMs =
    params?.requestTimeoutMs ?? WAKEUP_REQUEST_TIMEOUT_MS;

  const [connectionState, setConnectionState] =
    useState<BackendConnectionState>("connecting");
  const [backendHealth, setBackendHealth] = useState<BackendHealth | null>(
    null
  );
  const [backendReadiness, setBackendReadiness] =
    useState<BackendReadiness | null>(null);
  const [statusDetail, setStatusDetail] = useState<string | null>(null);
  const [attemptCount, setAttemptCount] = useState(0);

  const onHealthReadyRef = useRef(params?.onHealthReady);
  onHealthReadyRef.current = params?.onHealthReady;

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const windowStartRef = useRef<number>(Date.now());
  const loopTokenRef = useRef(0);

  const clearScheduled = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  const runProbeCycle = useCallback(async (): Promise<ProbeOutcome> => {
    const controller = new AbortController();
    abortRef.current = controller;
    const reqTimer = setTimeout(() => {
      controller.abort();
    }, requestTimeoutMs);

    try {
      const health = await checkBackendHealth({ signal: controller.signal });
      if (!mountedRef.current) {
        return { state: "connecting", health, readiness: null, detail: null };
      }

      onHealthReadyRef.current?.(health);

      // Step 2: Check /ready once /health is alive to verify dependency readiness
      try {
        const { httpStatus, data: readyReport } = await checkBackendReadiness({
          signal: controller.signal,
        });
        if (httpStatus === 503) {
          return {
            state: "degraded",
            health,
            readiness: readyReport,
            detail:
              readyReport.issues?.[0] ||
              "Server is responding, but production dependencies are still starting up.",
          };
        }
        if (readyReport.app_env === "production" && !readyReport.ready) {
          return {
            state: "degraded",
            health,
            readiness: readyReport,
            detail:
              readyReport.issues?.[0] ||
              "Server is responding, finishing readiness checks.",
          };
        }
        return {
          state: "ready",
          health,
          readiness: readyReport,
          detail: null,
        };
      } catch {
        // Fallback safety: if /ready returns malformed payload, network blip, or HTTP 5xx,
        // keep /health alive and treat as degraded while retrying during wake-up window.
        return {
          state: "degraded",
          health,
          readiness: null,
          detail:
            "Server responded to liveness check, waiting for full application readiness.",
        };
      }
    } catch {
      return {
        state: "connecting",
        health: null,
        readiness: null,
        detail: null,
      };
    } finally {
      clearTimeout(reqTimer);
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [requestTimeoutMs]);

  const executePoll = useCallback(
    async (token: number) => {
      if (!mountedRef.current || token !== loopTokenRef.current) return;
      if (inFlightRef.current) return;

      inFlightRef.current = true;
      setAttemptCount((c) => c + 1);

      let outcome: ProbeOutcome;
      try {
        outcome = await runProbeCycle();
      } finally {
        inFlightRef.current = false;
      }

      if (!mountedRef.current || token !== loopTokenRef.current) return;

      if (outcome.health !== null) {
        setBackendHealth(outcome.health);
      }
      if (outcome.readiness !== null) {
        setBackendReadiness(outcome.readiness);
      }
      setStatusDetail(outcome.detail);

      if (outcome.state === "ready") {
        setConnectionState("ready");
        return;
      }

      const elapsedMs = Date.now() - windowStartRef.current;
      if (elapsedMs >= maxWaitMs) {
        setConnectionState(outcome.state === "degraded" ? "degraded" : "error");
        return;
      }

      setConnectionState(outcome.state);
      timerRef.current = setTimeout(() => {
        void executePoll(token);
      }, pollIntervalMs);
    },
    [maxWaitMs, pollIntervalMs, runProbeCycle]
  );

  const startWakeupCycle = useCallback(() => {
    clearScheduled();
    loopTokenRef.current += 1;
    const token = loopTokenRef.current;
    windowStartRef.current = Date.now();
    inFlightRef.current = false;
    setConnectionState("connecting");
    setStatusDetail(null);
    void executePoll(token);
  }, [clearScheduled, executePoll]);

  const retryConnection = useCallback(() => {
    if (isFrontendMaintenanceMode()) return;
    startWakeupCycle();
  }, [startWakeupCycle]);

  const refreshHealthNow = useCallback(async () => {
    if (isFrontendMaintenanceMode()) return;
    try {
      const health = await checkBackendHealth();
      if (!mountedRef.current) return;
      setBackendHealth(health);
      try {
        const { httpStatus, data: readyReport } = await checkBackendReadiness();
        if (!mountedRef.current) return;
        setBackendReadiness(readyReport);
        if (httpStatus === 503 || (readyReport.app_env === "production" && !readyReport.ready)) {
          setConnectionState("degraded");
          return;
        }
        setConnectionState("ready");
        setStatusDetail(null);
      } catch {
        setConnectionState("degraded");
      }
    } catch {
      if (mountedRef.current) {
        setBackendHealth(null);
      }
    }
  }, []);

  useEffect(() => {
    if (isFrontendMaintenanceMode()) {
      clearScheduled();
      return;
    }
    mountedRef.current = true;
    startWakeupCycle();
    return () => {
      mountedRef.current = false;
      loopTokenRef.current += 1;
      clearScheduled();
      inFlightRef.current = false;
    };
  }, [clearScheduled, startWakeupCycle]);

  const coreBackendReady = isCoreBackendOperational(
    connectionState,
    backendHealth,
    backendReadiness
  );

  return {
    connectionState,
    coreBackendReady,
    backendHealth,
    backendReadiness,
    statusDetail,
    attemptCount,
    retryConnection,
    refreshHealthNow,
  };
}
