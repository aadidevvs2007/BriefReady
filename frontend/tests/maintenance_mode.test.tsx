import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

let mockPathname = "/workspace";
vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { AppShell } from "@/components/AppShell";
import { ClientReviewPortal } from "@/components/review/ClientReviewPortal";
import { MaintenanceScreen } from "@/components/status/MaintenanceScreen";
import { AnalysisProvider } from "@/contexts/AnalysisContext";
import { AuthProvider } from "@/contexts/AuthContext";

afterEach(() => {
  cleanup();
  mockPathname = "/workspace";
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Pre-Migration Maintenance Bridge (Frontend)", () => {
  it("renders accessible MaintenanceScreen without exposing DB or infrastructure internals", () => {
    render(<MaintenanceScreen />);
    const main = screen.getByRole("main");
    expect(main).toBeInTheDocument();
    expect(screen.getByTestId("frontend-maintenance-screen")).toBeInTheDocument();
    expect(screen.getByText(/BriefReady is temporarily under maintenance/i)).toBeInTheDocument();
    expect(screen.getByText(/Scheduled Maintenance/i)).toBeInTheDocument();

    const text = main.textContent?.toLowerCase() ?? "";
    expect(text).not.toContain("supabase");
    expect(text).not.toContain("postgrest");
    expect(text).not.toContain("postgres");
    expect(text).not.toContain("render");
    expect(text).not.toContain("migration");
  });

  it("renders MaintenanceScreen before StartupGate and workspace controls when NEXT_PUBLIC_MAINTENANCE_MODE=true", () => {
    vi.stubEnv("NEXT_PUBLIC_MAINTENANCE_MODE", "true");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(
      <AuthProvider>
        <AnalysisProvider wakeupOptions={{ pollIntervalMs: 50, maxWaitMs: 2000, requestTimeoutMs: 1000 }}>
          <AppShell>
            <div data-testid="workspace-child">Interactive Workspace</div>
          </AppShell>
        </AnalysisProvider>
      </AuthProvider>
    );

    expect(screen.getByTestId("frontend-maintenance-screen")).toBeInTheDocument();
    expect(screen.queryByTestId("startup-screen")).not.toBeInTheDocument();
    expect(screen.queryByTestId("workspace-child")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Guide/i })).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("blocks /review portal and ClientReviewPortal actions when NEXT_PUBLIC_MAINTENANCE_MODE=true", () => {
    vi.stubEnv("NEXT_PUBLIC_MAINTENANCE_MODE", "true");
    mockPathname = "/review";
    window.location.hash = "#token=abcdefghijklmnop123456";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(
      <AppShell>
        <ClientReviewPortal />
      </AppShell>
    );
    expect(screen.getByTestId("frontend-maintenance-screen")).toBeInTheDocument();
    expect(screen.queryByTestId("public-client-review-portal")).not.toBeInTheDocument();
    expect(screen.queryByTestId("review-unavailable-card")).not.toBeInTheDocument();

    cleanup();
    render(<ClientReviewPortal />);
    expect(screen.getByTestId("frontend-maintenance-screen")).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    window.location.hash = "";
  });

  it("preserves normal AppShell and StartupGate behavior when NEXT_PUBLIC_MAINTENANCE_MODE=false", () => {
    vi.stubEnv("NEXT_PUBLIC_MAINTENANCE_MODE", "false");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            status: "ok",
            service: "BriefReady API",
            version: "0.2.0",
            gemini_configured: true,
            gemini_model: "gemini-3.5-flash-lite",
            config_message: null,
          }),
          { status: 200 }
        )
      )
    );

    render(
      <AuthProvider>
        <AnalysisProvider wakeupOptions={{ pollIntervalMs: 50, maxWaitMs: 2000, requestTimeoutMs: 1000 }}>
          <AppShell>
            <div data-testid="workspace-child">Interactive Workspace</div>
          </AppShell>
        </AnalysisProvider>
      </AuthProvider>
    );

    expect(screen.queryByTestId("frontend-maintenance-screen")).not.toBeInTheDocument();
    expect(screen.getByTestId("workspace-child")).toBeInTheDocument();
  });
});
