import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";

const mockReplace = vi.fn();
const mockRefresh = vi.fn();
let mockPathname = "/";
let mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: mockReplace,
    push: vi.fn(),
    refresh: mockRefresh,
  }),
  usePathname: () => mockPathname,
  useSearchParams: () => mockSearchParams,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    prefetch,
    children,
    ...rest
  }: {
    href: string;
    prefetch?: boolean;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a
      href={href}
      data-prefetch={prefetch === undefined ? "default" : String(prefetch)}
      {...rest}
    >
      {children}
    </a>
  ),
}));

let mockAuthState: Record<string, unknown> | null = null;
const mockClaimsGet = vi.fn();

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => mockAuthState,
  useOptionalAuth: () => mockAuthState,
}));

const mockAnalysisState = () => ({
  analysis: null,
  connectionState: "ready",
  isCloudAuthEnabled: Boolean(mockAuthState?.isSupabaseEnabled),
  cloudSyncStatus: "idle",
  setOnboardingOpen: vi.fn(),
  retryConnection: vi.fn(),
  statusDetail: null,
});

vi.mock("@/contexts/AnalysisContext", () => ({
  useAnalysis: () => mockAnalysisState(),
  useOptionalAnalysis: () => mockAnalysisState(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getClaims: mockClaimsGet,
    },
  })),
}));

import { LandingView } from "@/components/landing/LandingView";
import { Navbar } from "@/components/Navbar";
import { LoginForm, SignUpForm } from "@/components/auth/AuthForms";
import {
  authNavigationDriver,
  navigateAfterAuthTransition,
} from "@/lib/authNavigation";
import { middleware } from "@/middleware";

function createAuthState(overrides: Record<string, unknown> = {}) {
  return {
    isSupabaseEnabled: true,
    passwordRecoveryEnabled: true,
    isLoadingSession: false,
    user: null,
    accessToken: null,
    sessionExpiredNotice: null,
    clearSessionExpiredNotice: vi.fn(),
    signInWithPassword: vi.fn().mockResolvedValue({ ok: true, error: null }),
    signUpWithPassword: vi.fn().mockResolvedValue({
      ok: true,
      error: null,
      needsEmailConfirmation: false,
    }),
    requestPasswordReset: vi.fn().mockResolvedValue({ ok: true, error: null }),
    updatePassword: vi.fn().mockResolvedValue({ ok: true, error: null }),
    signOut: vi.fn().mockResolvedValue({ ok: true, error: null }),
    ...overrides,
  };
}

describe("Landing & Auth Prefetch Cache Regression Protection", () => {
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalSupabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const originalDemoEmail = process.env.NEXT_PUBLIC_DEMO_EMAIL;
  const originalDemoPassword = process.env.NEXT_PUBLIC_DEMO_PASSWORD;
  const mockNavigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockNavigate.mockReset();
    vi.spyOn(authNavigationDriver, "navigate").mockImplementation(mockNavigate);
    mockPathname = "/";
    mockSearchParams = new URLSearchParams();
    mockAuthState = createAuthState();
    mockClaimsGet.mockResolvedValue({ data: { claims: null } });
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test_key";
    delete process.env.NEXT_PUBLIC_DEMO_EMAIL;
    delete process.env.NEXT_PUBLIC_DEMO_PASSWORD;
  });

  afterEach(() => {
    if (originalSupabaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
    }
    if (originalSupabaseKey === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalSupabaseKey;
    }
    if (originalDemoEmail === undefined) {
      delete process.env.NEXT_PUBLIC_DEMO_EMAIL;
    } else {
      process.env.NEXT_PUBLIC_DEMO_EMAIL = originalDemoEmail;
    }
    if (originalDemoPassword === undefined) {
      delete process.env.NEXT_PUBLIC_DEMO_PASSWORD;
    } else {
      process.env.NEXT_PUBLIC_DEMO_PASSWORD = originalDemoPassword;
    }
  });

  it("renders zero protected /workspace or /projects links in LandingView (Hero + Final CTA) when unauthenticated in cloud mode", () => {
    const { container } = render(<LandingView />);

    const allLinks = Array.from(container.querySelectorAll("a"));
    const hrefs = allLinks.map((a) => a.getAttribute("href") ?? "");

    expect(hrefs.some((href) => href.startsWith("/workspace"))).toBe(false);
    expect(hrefs.some((href) => href.startsWith("/projects"))).toBe(false);
    expect(hrefs.filter((href) => href === "/login").length).toBeGreaterThanOrEqual(2);
    expect(hrefs.filter((href) => href === "/signup").length).toBeGreaterThanOrEqual(2);
  });

  it("applies prefetch={false} on protected /workspace and /projects links when authenticated in LandingView and Navbar", () => {
    mockAuthState = createAuthState({
      user: { id: "user-1", email: "alex@example.com", displayName: "Alex" },
    });

    const { container } = render(
      <>
        <Navbar />
        <LandingView />
      </>
    );

    const protectedLinks = Array.from(container.querySelectorAll("a")).filter(
      (link) => {
        const href = link.getAttribute("href") ?? "";
        return href.startsWith("/workspace") || href.startsWith("/projects");
      }
    );

    expect(protectedLinks.length).toBeGreaterThanOrEqual(6);
    for (const link of protectedLinks) {
      expect(link.getAttribute("data-prefetch")).toBe("false");
    }
  });

  it("uses full-document navigation without duplicate redirects on LoginForm submit and SignUpForm completion", async () => {
    mockPathname = "/login";
    mockSearchParams = new URLSearchParams("redirectTo=%2Fworkspace");

    // Simulate AuthContext setting `user` while signInWithPassword finishes so both
    // the reactive effect and submit handler evaluate concurrently.
    let rerenderLogin: (() => void) | null = null;
    const signInMock = vi.fn(async () => {
      mockAuthState = {
        ...mockAuthState,
        user: { id: "user-1", email: "alex@example.com" },
      };
      rerenderLogin?.();
      return { ok: true, error: null };
    });
    mockAuthState = createAuthState({ signInWithPassword: signInMock });

    const { rerender, unmount } = render(<LoginForm />);
    rerenderLogin = () => rerender(<LoginForm />);

    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "alex@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^Password$/i), {
      target: { value: "Password123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledTimes(1);
    });
    expect(mockNavigate).toHaveBeenCalledWith("/workspace");
    unmount();

    // SignUpForm without confirmation navigates once cleanly
    mockNavigate.mockReset();
    mockPathname = "/signup";
    mockSearchParams = new URLSearchParams("redirectTo=%2Fworkspace%3Fsample%3D1");
    mockAuthState = createAuthState();
    render(<SignUpForm />);
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "new@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password (min. 8 characters)"), {
      target: { value: "StrongPass123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "StrongPass123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledTimes(1);
    });
    expect(mockNavigate).toHaveBeenCalledWith("/workspace?sample=1");
  });

  it("clears Router Cache with full-document navigation on Navbar Sign Out and keeps safe redirect guarantees", async () => {
    const signOutMock = vi.fn().mockResolvedValue({ ok: true, error: null });
    mockPathname = "/projects";
    mockAuthState = createAuthState({
      user: { id: "user-1", email: "alex@example.com" },
      signOut: signOutMock,
    });

    render(<Navbar />);
    fireEvent.click(screen.getByRole("button", { name: /Sign Out/i }));

    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith("/login");
    });

    mockNavigate.mockClear();
    navigateAfterAuthTransition("/\\evil.com", "/projects");
    expect(mockNavigate).toHaveBeenCalledWith("/projects");
  });

  it("sets no-store and Vary: Cookie on middleware auth redirects while keeping protected route enforcement and public /review open", async () => {
    mockClaimsGet.mockResolvedValueOnce({ data: { claims: null } });
    const unauthWorkspaceRes = await middleware(
      new NextRequest("https://brief-ready-indol.vercel.app/workspace")
    );
    expect(unauthWorkspaceRes.status).toBe(307);
    expect(unauthWorkspaceRes.headers.get("location")).toBe(
      "https://brief-ready-indol.vercel.app/login?redirectTo=%2Fworkspace"
    );
    expect(unauthWorkspaceRes.headers.get("cache-control")).toBe(
      "no-store, private"
    );
    expect(unauthWorkspaceRes.headers.get("vary")).toBe("Cookie");

    mockClaimsGet.mockResolvedValueOnce({
      data: { claims: { sub: "user-123" } },
    });
    const authWorkspaceRes = await middleware(
      new NextRequest("https://brief-ready-indol.vercel.app/workspace")
    );
    expect(authWorkspaceRes.status).toBe(200);
    expect(authWorkspaceRes.headers.get("x-middleware-next")).toBe("1");

    mockClaimsGet.mockResolvedValueOnce({
      data: { claims: { sub: "user-123" } },
    });
    const authLoginRes = await middleware(
      new NextRequest("https://brief-ready-indol.vercel.app/login")
    );
    expect(authLoginRes.status).toBe(307);
    expect(authLoginRes.headers.get("location")).toBe(
      "https://brief-ready-indol.vercel.app/projects"
    );
    expect(authLoginRes.headers.get("cache-control")).toBe("no-store, private");

    mockClaimsGet.mockResolvedValueOnce({ data: { claims: null } });
    const publicReviewRes = await middleware(
      new NextRequest("https://brief-ready-indol.vercel.app/review/demo-token")
    );
    expect(publicReviewRes.status).toBe(200);
    expect(publicReviewRes.headers.get("x-middleware-next")).toBe("1");
  });
});
