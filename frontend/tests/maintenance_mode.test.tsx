import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/workspace",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { AppShell } from "@/components/AppShell";
import { MaintenanceScreen } from "@/components/status/MaintenanceScreen";
import { AnalysisProvider } from "@/contexts/AnalysisContext";
import { AuthProvider } from "@/contexts/AuthContext";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Frontend Maintenance Mode Experience", () => {
  it("renders accessible MaintenanceScreen without backend/DB internals or workspace controls", () => {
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

  it("blocks workspace chrome and API calls in AppShell when NEXT_PUBLIC_MAINTENANCE_MODE=true, and renders normal chrome when false", () => {
    vi.stubEnv("NEXT_PUBLIC_MAINTENANCE_MODE", "true");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(
      <AppShell>
        <div data-testid="workspace-child">Workspace Inner Content</div>
      </AppShell>
    );

    expect(screen.getByTestId("frontend-maintenance-screen")).toBeInTheDocument();
    expect(screen.queryByTestId("workspace-child")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Guide/i })).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    cleanup();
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
            <div data-testid="workspace-child">Workspace Inner Content</div>
          </AppShell>
        </AnalysisProvider>
      </AuthProvider>
    );

    expect(screen.queryByTestId("frontend-maintenance-screen")).not.toBeInTheDocument();
    expect(screen.getByTestId("workspace-child")).toBeInTheDocument();
  });
});
