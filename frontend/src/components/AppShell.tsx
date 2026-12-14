"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { WorkspaceSidebar } from "@/components/WorkspaceSidebar";
import { CloudSyncBanner } from "@/components/projects/CloudSyncBanner";
import { StartupGate } from "@/components/status/StartupGate";
import { MaintenanceScreen } from "@/components/status/MaintenanceScreen";
import { OnboardingGuideModal } from "@/components/ui/OnboardingGuideModal";
import { TutorialPlayer } from "@/components/tutorial/TutorialPlayer";
import { isFrontendMaintenanceMode } from "@/lib/maintenance";

const WORKSPACE_ROUTES = new Set([
  "/workspace",
  "/dashboard",
  "/clarifications",
  "/decisions",
  "/readiness",
  "/brief",
]);

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isPublicReview = Boolean(pathname?.startsWith("/review"));
  const inWorkspace = pathname ? WORKSPACE_ROUTES.has(pathname) : false;

  if (isFrontendMaintenanceMode()) {
    return <MaintenanceScreen />;
  }

  if (isPublicReview) {
    return <StartupGate>{children}</StartupGate>;
  }

  return (
    <StartupGate>
      <Navbar inAppShell />
      <CloudSyncBanner />
      <OnboardingGuideModal />
      {inWorkspace ? (
        <div className="mx-auto flex min-h-[calc(100vh-53px)] max-w-[1440px] flex-col md:flex-row">
          <WorkspaceSidebar />
          <div className="min-w-0 flex-1 bg-slate-50 pb-16">{children}</div>
        </div>
      ) : (
        children
      )}
      <TutorialPlayer />
    </StartupGate>
  );
}
