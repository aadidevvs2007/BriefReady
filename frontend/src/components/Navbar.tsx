"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Cloud,
  FileCheck2,
  FolderKanban,
  HelpCircle,
  LogIn,
  LogOut,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { navigateAfterAuthTransition } from "@/lib/authNavigation";
import { formatSyncStatusLabel } from "@/components/status/CapabilityStatusPanel";
import { WORKSPACE_STAGE_GROUPS, FLAT_STAGE_LINKS } from "@/components/WorkspaceSidebar";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

const PUBLIC_AUTH_ROUTES = new Set([
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
]);

const KNOWN_APP_ROUTES = new Set([
  "/",
  "/projects",
  "/workspace",
  "/dashboard",
  "/clarifications",
  "/decisions",
  "/readiness",
  "/brief",
  ...PUBLIC_AUTH_ROUTES,
]);

export function Navbar({ inAppShell = false }: { inAppShell?: boolean }) {
  const pathname = usePathname();
  const auth = useOptionalAuth();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const {
    analysis,
    connectionState,
    isCloudAuthEnabled,
    cloudSyncStatus,
    setOnboardingOpen,
  } = useAnalysis();

  const isAuthPage = pathname ? PUBLIC_AUTH_ROUTES.has(pathname) : false;
  const showFallbackPrimaryNav =
    !inAppShell && (!pathname || !PUBLIC_AUTH_ROUTES.has(pathname));

  const syncBadge = formatSyncStatusLabel(cloudSyncStatus, isCloudAuthEnabled);

  const handleSignOut = async () => {
    if (!auth || isSigningOut) return;
    setSignOutError(null);
    setIsSigningOut(true);
    try {
      const res = await auth.signOut();
      if (!res || !res.ok || res.error) {
        setSignOutError(
          res?.error || "Unable to sign out right now. Please try again."
        );
        return;
      }
      const nextUrl = res.message
        ? "/login?notice=local-signout"
        : "/login";
      navigateAfterAuthTransition(nextUrl, "/login");
    } catch (err) {
      setSignOutError(
        err instanceof Error
          ? err.message
          : "Unable to sign out right now. Please try again."
      );
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white print:hidden">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-4">
          <Link
            href={auth?.isSupabaseEnabled && auth?.user ? "/projects" : "/"}
            prefetch={auth?.isSupabaseEnabled && auth?.user ? false : undefined}
            className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-900"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-white">
              <FileCheck2 className="h-3.5 w-3.5" />
            </span>
            <span>BriefReady</span>
          </Link>

          {!isAuthPage && (!auth?.isSupabaseEnabled || auth?.user) && (
            <nav
              aria-label="Global"
              className="hidden items-center gap-1 sm:flex"
            >
              <Link
                href="/projects"
                prefetch={false}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  pathname === "/projects"
                    ? "bg-indigo-50 text-indigo-800"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <FolderKanban className="h-3.5 w-3.5" />
                Project Library
              </Link>
              <Link
                href="/workspace"
                prefetch={false}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  pathname && pathname !== "/" && pathname !== "/projects"
                    ? "bg-indigo-50 text-indigo-800"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                Workspace
              </Link>
            </nav>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isAuthPage && (
            <>
              {analysis?.mode === "sample_demo" && (
                <Badge variant="unclear">Sample Demo</Badge>
              )}
              {isCloudAuthEnabled && auth?.user && analysis && (
                <Badge
                  data-testid="navbar-sync-status"
                  variant={
                    syncBadge.tone === "emerald"
                      ? "confirmed"
                      : syncBadge.tone === "amber" || syncBadge.tone === "rose"
                      ? "unclear"
                      : "neutral"
                  }
                >
                  <Cloud className="mr-1 inline h-3 w-3" />
                  {syncBadge.label}
                </Badge>
              )}
              {connectionState !== "ready" && (
                <Badge variant={connectionState === "error" ? "missing" : "neutral"}>
                  {connectionState === "connecting"
                    ? "Waking API..."
                    : connectionState === "degraded"
                    ? "API Starting..."
                    : "API Offline"}
                </Badge>
              )}

              <button
                type="button"
                aria-label="Open BriefReady Guide"
                onClick={() => setOnboardingOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200/80 bg-indigo-50/70 px-2.5 py-1 text-xs font-semibold text-indigo-800 transition-colors hover:border-indigo-300 hover:bg-indigo-100/80 hover:text-indigo-900 active:bg-indigo-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1"
              >
                <HelpCircle className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                <span className="hidden sm:inline">Guide</span>
              </button>
            </>
          )}

          {auth?.isSupabaseEnabled && (
            <div className="flex items-center gap-2 border-l border-slate-200 pl-2.5">
              {auth.user ? (
                <>
                  <span
                    className="hidden max-w-[150px] truncate text-xs text-slate-600 lg:inline"
                    title={auth.user.email}
                  >
                    {auth.user.email}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    disabled={isSigningOut}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    {isSigningOut ? "Signing Out..." : "Sign Out"}
                  </button>
                </>
              ) : (
                <>
                  <Link
                    href="/login"
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold",
                      pathname === "/login"
                        ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    )}
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    Sign In
                  </Link>
                  <Link
                    href="/signup"
                    className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Create Account
                  </Link>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Rendered only when <Navbar /> is mounted standalone outside AppShell (e.g. component tests) */}
      {signOutError && (
        <div
          role="alert"
          className="border-t border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800 sm:px-6"
        >
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2">
            <span>{signOutError}</span>
            <button
              type="button"
              onClick={() => setSignOutError(null)}
              className="font-semibold text-rose-900 underline hover:no-underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {showFallbackPrimaryNav && (
        <>
          <div className="hidden border-t border-slate-100 bg-slate-50/60 md:block">
            <nav
              aria-label="Primary"
              className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-1.5 sm:px-6"
            >
              {WORKSPACE_STAGE_GROUPS.map((group) => (
                <div
                  key={group.stage}
                  className="flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white/70 px-2 py-1"
                >
                  <span className="px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {group.stage}
                  </span>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const disabled = item.requiresAnalysis && !analysis;
                    return (
                      <Link
                        key={item.href}
                        href={disabled ? "/workspace" : item.href}
                        prefetch={false}
                        aria-disabled={disabled}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              ))}
            </nav>
          </div>
          <nav
            aria-label="Mobile Navigation"
            className="flex items-center gap-1 overflow-x-auto border-t border-slate-100 px-4 py-2 md:hidden"
          >
            {FLAT_STAGE_LINKS.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={false}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-slate-600"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.mobileLabel}</span>
                </Link>
              );
            })}
          </nav>
        </>
      )}
    </header>
  );
}
