"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useOptionalAuth } from "@/contexts/AuthContext";

export function ProtectedRouteGate({ children }: { children: React.ReactNode }) {
  const auth = useOptionalAuth();
  const router = useRouter();
  const pathname = usePathname();

  const requiresAuth = Boolean(auth?.isSupabaseEnabled);
  const isLoading = Boolean(auth?.isLoadingSession);
  const isSignedIn = Boolean(auth?.user);

  useEffect(() => {
    if (!requiresAuth || isLoading || isSignedIn) return;
    const redirectTarget = pathname || "/projects";
    router.replace(`/login?redirectTo=${encodeURIComponent(redirectTarget)}`);
  }, [requiresAuth, isLoading, isSignedIn, pathname, router]);

  if (requiresAuth && isLoading) {
    return (
      <main className="mx-auto flex max-w-4xl items-center justify-center px-4 py-16">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
          <span>Verifying your session...</span>
        </div>
      </main>
    );
  }

  if (requiresAuth && !isSignedIn) {
    return (
      <main className="mx-auto flex max-w-4xl items-center justify-center px-4 py-16">
        <p className="text-sm text-slate-600">
          Authentication required. Redirecting to sign in...
        </p>
      </main>
    );
  }

  return <>{children}</>;
}
