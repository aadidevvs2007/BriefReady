import { sanitizeInternalRedirect } from "@/lib/safeRedirect";

export const authNavigationDriver = {
  navigate(href: string): void {
    window.location.replace(href);
  },
};

/**
 * Perform a deterministic navigation across an authentication boundary
 * (sign-in, sign-up, password reset completion, or sign-out).
 *
 * Next.js App Router cancels pending `router.refresh()` actions whenever a
 * synchronous `router.replace()` follows immediately (`ACTION_NAVIGATE` marks
 * pending `ACTION_REFRESH` discarded), leaving stale unauthenticated entries in
 * the client Router Cache / prefetch cache across auth transitions. Using full
 * document navigation in the browser clears the in-memory Next.js Router Cache
 * and ensures `middleware.ts` runs against the freshly updated session cookies.
 */
export function navigateAfterAuthTransition(
  rawDestination: string | null | undefined,
  fallback = "/projects"
): string {
  const safeTarget = sanitizeInternalRedirect(rawDestination, fallback);
  if (typeof window !== "undefined") {
    authNavigationDriver.navigate(safeTarget);
  }
  return safeTarget;
}
