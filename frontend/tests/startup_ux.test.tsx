import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  act,
} from "@testing-library/react";
import { AnalysisProvider } from "@/contexts/AnalysisContext";
import { StartupGate } from "@/components/status/StartupGate";
import { Navbar } from "@/components/Navbar";
import { RequestWorkspace } from "@/components/intake/RequestWorkspace";
import { IntelligenceLabel } from "@/components/ui/IntelligenceLabel";

function healthOkResponse() {
  return new Response(
    JSON.stringify({
      status: "ok",
      service: "BriefReady API",
      version: "0.2.0",
      app_env: "production",
      gemini_configured: true,
      gemini_model: "gemini-3.5-flash-lite",
      turnstile_enabled: false,
      turnstile_ready: true,
      config_message: null,
    }),
    { status: 200 }
  );
}

function readyOkResponse(ready = true) {
  return new Response(
    JSON.stringify({
      ready,
      app_env: "production",
      checks: { gemini_configured: true, redis_reachable: ready },
      issues: ready ? [] : ["Starting Redis quota coordinator..."],
    }),
    { status: ready ? 200 : 503 }
  );
}

describe("Round 2 StartupGate, 5-Stage Navigation & Intelligence Provenance", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("avoids displaying the full-screen loader when backend is already awake and preserves destination content", async () => {
    const calledUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.endsWith("/health")) return Promise.resolve(healthOkResponse());
        if (url.endsWith("/ready")) return Promise.resolve(readyOkResponse(true));
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <StartupGate graceMs={180}>
          <div>Destination Workspace Content</div>
        </StartupGate>
      </AnalysisProvider>
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByTestId("startup-screen")).not.toBeInTheDocument();
    expect(screen.getByText("Destination Workspace Content")).toBeVisible();
    // Strictly single probe cycle; zero POST requests
    expect(calledUrls.filter((u) => u.endsWith("/health"))).toHaveLength(1);
    expect(calledUrls.some((u) => u.includes("/api/analyze"))).toBe(false);
  });

  it("walks genuine startup stages without invented percentages from sleeping -> degraded -> ready and transitions smoothly", async () => {
    vi.useFakeTimers();

    let healthCalls = 0;
    let readyCalls = 0;
    const postUrls: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === "POST") postUrls.push(url);
        if (url.endsWith("/health")) {
          healthCalls += 1;
          if (healthCalls === 1) {
            return Promise.reject(new TypeError("Sleeping"));
          }
          return Promise.resolve(healthOkResponse());
        }
        if (url.endsWith("/ready")) {
          readyCalls += 1;
          if (readyCalls === 1) {
            return Promise.resolve(readyOkResponse(false));
          }
          return Promise.resolve(readyOkResponse(true));
        }
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <StartupGate graceMs={100}>
          <div>Deep-Linked Project Workspace</div>
        </StartupGate>
      </AnalysisProvider>
    );

    // Trigger initial sleeping failure + grace threshold
    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(150);
    });

    expect(screen.getByTestId("startup-screen")).toBeInTheDocument();
    expect(screen.getByText("Preparing BriefReady")).toBeInTheDocument();
    expect(
      screen.getByText("From client requests to clearly defined project scope.")
    ).toBeInTheDocument();
    // Stage 1 done, Stage 2 still active/connecting — no fake percentage numbers
    expect(screen.queryByText(/\d+%/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Initialising BriefReady.").closest("li")
    ).toHaveAttribute("data-stage-state", "done");
    expect(
      screen.getByText("Connecting to demo server.").closest("li")
    ).toHaveAttribute("data-stage-state", "active");

    // Poll 2 (at 3000ms): /health 200 -> /ready 503 (degraded)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(
      screen.getByText("Connecting to demo server.").closest("li")
    ).toHaveAttribute("data-stage-state", "done");
    expect(
      screen.getByText("Verifying backend readiness.").closest("li")
    ).toHaveAttribute("data-stage-state", "warning");

    // Poll 3 (at +3000ms): /ready 200 -> Ready, then smooth transition out
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(
      screen.getByText("Verifying backend readiness.").closest("li")
    ).toHaveAttribute("data-stage-state", "done");
    expect(screen.getByText("Ready.").closest("li")).toHaveAttribute(
      "data-stage-state",
      "done"
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(screen.queryByTestId("startup-screen")).not.toBeInTheDocument();
    expect(screen.getByText("Deep-Linked Project Workspace")).toBeVisible();
    expect(healthCalls).toBe(3);
    expect(readyCalls).toBe(2);
    expect(postUrls).toEqual([]);
  });

  it("handles startup timeout with Retry and Continue to Website while keeping backend POST actions disabled", async () => {
    vi.useFakeTimers();

    let serverHealthy = false;
    const postCalls: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === "POST") postCalls.push(url);
        if (url.endsWith("/health")) {
          if (!serverHealthy) return Promise.reject(new TypeError("Offline"));
          return Promise.resolve(healthOkResponse());
        }
        if (url.endsWith("/ready")) {
          return Promise.resolve(readyOkResponse(true));
        }
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      })
    );

    render(
      <AnalysisProvider
        wakeupOptions={{ pollIntervalMs: 3000, maxWaitMs: 9000 }}
      >
        <StartupGate graceMs={0}>
          <RequestWorkspace />
        </StartupGate>
      </AnalysisProvider>
    );

    // Advance past maxWaitMs (9s) -> error timeout state
    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(10000);
    });

    expect(screen.getByTestId("startup-screen")).toHaveAttribute(
      "data-state",
      "error"
    );
    expect(
      screen.getByText("Unable to complete server startup check")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Continue to Website" })
    ).toBeEnabled();

    // User clicks Continue to Website -> gate closes, input works, POST button stays disabled
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Continue to Website" })
      );
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(screen.queryByTestId("startup-screen")).not.toBeInTheDocument();

    const textarea = screen.getByLabelText(/Original Client Message/i);
    fireEvent.change(textarea, {
      target: { value: "Keep this request safe during server retry." },
    });
    fireEvent.click(
      screen.getByLabelText(/Your project request will be processed/i)
    );
    expect(screen.getByRole("button", { name: /Analyse Request/i })).toBeDisabled();

    // Server recovers -> manual Retry reconnects cleanly, re-enables POST without auto-submitting
    serverHealthy = true;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("You're connected!")).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Original Client Message/i)
    ).toHaveValue("Keep this request safe during server retry.");
    expect(
      screen.getByRole("button", { name: /Analyse Request/i })
    ).toBeEnabled();
    expect(postCalls).toEqual([]);
  });

  it("renders 5-stage navigation without duplicate desktop links and accurate BriefReady Intelligence labels", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(healthOkResponse());
        if (url.endsWith("/ready")) return Promise.resolve(readyOkResponse(true));
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      })
    );

    render(
      <AnalysisProvider>
        <Navbar />
        <div className="flex flex-wrap gap-2">
          <IntelligenceLabel kind="gemini_analysis" />
          <IntelligenceLabel kind="evidence_verified" />
          <IntelligenceLabel kind="ai_question" />
          <IntelligenceLabel kind="ai_options_guardrail" />
          <IntelligenceLabel kind="human_confirmed" />
          <IntelligenceLabel kind="deterministic_scope" />
          <IntelligenceLabel kind="manually_edited" />
        </div>
      </AnalysisProvider>
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const primaryNav = screen.getByRole("navigation", { name: "Primary" });
    expect(primaryNav).toHaveTextContent("1. Analyse");
    expect(primaryNav).toHaveTextContent("2. Clarify");
    expect(primaryNav).toHaveTextContent("3. Decide");
    expect(primaryNav).toHaveTextContent("4. Assess");
    expect(primaryNav).toHaveTextContent("5. Deliver");

    // Ensure no duplicate route links exist inside Primary desktop navigation
    const links = Array.from(primaryNav.querySelectorAll("a")).map((a) =>
      a.textContent?.trim()
    );
    expect(links).toEqual([
      "Request Workspace",
      "Intelligence Dashboard",
      "Clarifications",
      "Decision Ledger",
      "Risk & Readiness",
      "Project Brief",
    ]);

    expect(screen.getByText("Gemini AI Analysis")).toBeInTheDocument();
    expect(screen.getByText("Source Evidence Verified")).toBeInTheDocument();
    expect(screen.getByText("AI Suggested Question")).toBeInTheDocument();
    expect(
      screen.getByText("AI Suggested Options — Client Confirmation Required")
    ).toBeInTheDocument();
    expect(screen.getByText("Human Confirmed")).toBeInTheDocument();
    expect(screen.getByText("Deterministic Scope Assessment")).toBeInTheDocument();
    expect(screen.getByText("Manually Edited")).toBeInTheDocument();

    const guideButton = screen.getByRole("button", { name: /Guide/i });
    expect(guideButton).toHaveAttribute("aria-label", "Open BriefReady Guide");
    expect(guideButton.className).toContain("bg-indigo-50/70");
    expect(guideButton.className).toContain("border-indigo-200/80");
    expect(guideButton.className).toContain("focus-visible:ring-2");
  });
});
