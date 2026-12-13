import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

const PROTECTED_PREFIXES = [
  "/projects",
  "/workspace",
  "/dashboard",
  "/clarifications",
  "/decisions",
  "/readiness",
  "/brief",
];

const AUTH_ENTRY_PREFIXES = ["/login", "/signup", "/forgot-password"];

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isAuthEntryPath(pathname: string): boolean {
  return AUTH_ENTRY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export async function middleware(request: NextRequest) {
  const { url, publishableKey } = getSupabasePublicConfig();
  if (!url || !publishableKey) {
    // Allow unconfigured local dev/offline E2E verification without blocking routes.
    return NextResponse.next();
  }

  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const isAuthenticated = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  if (!isAuthenticated && isProtectedPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("redirectTo", `${pathname}${search}`);
    const redirectResponse = NextResponse.redirect(loginUrl);
    redirectResponse.headers.set("Cache-Control", "no-store, private");
    redirectResponse.headers.set("Vary", "Cookie");
    return redirectResponse;
  }

  if (isAuthenticated && isAuthEntryPath(pathname)) {
    const projectsUrl = request.nextUrl.clone();
    projectsUrl.pathname = "/projects";
    projectsUrl.search = "";
    const redirectResponse = NextResponse.redirect(projectsUrl);
    redirectResponse.headers.set("Cache-Control", "no-store, private");
    redirectResponse.headers.set("Vary", "Cookie");
    return redirectResponse;
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
