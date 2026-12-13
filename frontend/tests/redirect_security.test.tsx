import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";

const mockReplace = vi.fn();
let mockSearchParams = new URLSearchParams();
const mockSignInWithPassword = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: mockReplace,
    push: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/login",
  useSearchParams: () => mockSearchParams,
}));

const mockVerifyOtp = vi.fn();
const mockExchangeCodeForSession = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: {
      verifyOtp: mockVerifyOtp,
      exchangeCodeForSession: mockExchangeCodeForSession,
    },
  })),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    isSupabaseEnabled: true,
    passwordRecoveryEnabled: true,
    isLoadingSession: false,
    user: null,
    sessionExpiredNotice: null,
    clearSessionExpiredNotice: vi.fn(),
    signInWithPassword: mockSignInWithPassword,
    signUpWithPassword: vi.fn(async () => ({ ok: true, error: null })),
  }),
}));

import { sanitizeInternalRedirect } from "@/lib/safeRedirect";
import { authNavigationDriver } from "@/lib/authNavigation";
import { GET as confirmAuthGet } from "@/app/auth/confirm/route";
import { LoginForm } from "@/components/auth/AuthForms";

const mockAuthNavigate = vi.fn();

describe("Open-Redirect Hardening (sanitizeInternalRedirect, /auth/confirm, LoginForm)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(authNavigationDriver, "navigate").mockImplementation(mockAuthNavigate);
    mockSearchParams = new URLSearchParams();
    mockVerifyOtp.mockResolvedValue({ error: null });
    mockExchangeCodeForSession.mockResolvedValue({ error: null });
    mockSignInWithPassword.mockResolvedValue({ ok: true, error: null });
  });

  it("preserves safe internal paths, queries, fragments, and nested project paths", () => {
    expect(sanitizeInternalRedirect("/projects", "/projects")).toBe("/projects");
    expect(sanitizeInternalRedirect("/workspace?tab=recent", "/projects")).toBe(
      "/workspace?tab=recent"
    );
    expect(sanitizeInternalRedirect("/projects#active", "/projects")).toBe(
      "/projects#active"
    );
    expect(
      sanitizeInternalRedirect(
        "/projects/proj-123/decisions?filter=open#DEC-1",
        "/projects"
      )
    ).toBe("/projects/proj-123/decisions?filter=open#DEC-1");
  });

  it("rejects scheme-relative, backslash, encoded, double-encoded, control-char, external, and malformed redirects", () => {
    const unsafeInputs = [
      "",
      "   ",
      "//evil.com",
      "///evil.com",
      "/\\evil.com",
      "/%5Cevil.com",
      "/%5cevil.com",
      "/%255Cevil.com",
      "/%2Fevil.com",
      "/%252Fevil.com",
      "https://evil.com",
      "http://evil.com/projects",
      "javascript:alert(1)",
      "/projects\r\nSet-Cookie: a=b",
      "/projects\n",
      "/projects\t",
      "/projects\u0000",
      "/%0d%0aevil.com",
      "/%00/projects",
      "/%ZZ",
      "/%2",
      "/%25ZZ",
      " //evil.com",
    ];

    for (const payload of unsafeInputs) {
      expect(sanitizeInternalRedirect(payload, "/projects")).toBe("/projects");
      expect(sanitizeInternalRedirect(payload, "/reset-password")).toBe(
        "/reset-password"
      );
    }
  });

  it("enforces same-origin destinations on GET /auth/confirm for verifyOtp and exchangeCodeForSession", async () => {
    // 1. Unsafe next=/%5Cevil.com or /\evil.com falls back to /projects (or /reset-password for recovery)
    for (const badNext of [
      "/\\evil.com",
      "/%5Cevil.com",
      "/%5cevil.com",
      "/%255Cevil.com",
      "//evil.com",
      "https://evil.com",
      "javascript:alert(1)",
      "/%ZZ",
    ]) {
      const reqSignup = new NextRequest(
        `https://brief-ready-indol.vercel.app/auth/confirm?token_hash=abc123&type=email&next=${encodeURIComponent(
          badNext
        )}`
      );
      const resSignup = await confirmAuthGet(reqSignup);
      expect(resSignup.status).toBe(307);
      expect(resSignup.headers.get("location")).toBe(
        "https://brief-ready-indol.vercel.app/projects"
      );

      const reqRecovery = new NextRequest(
        `https://brief-ready-indol.vercel.app/auth/confirm?token_hash=abc123&type=recovery&next=${encodeURIComponent(
          badNext
        )}`
      );
      const resRecovery = await confirmAuthGet(reqRecovery);
      expect(resRecovery.status).toBe(307);
      expect(resRecovery.headers.get("location")).toBe(
        "https://brief-ready-indol.vercel.app/reset-password"
      );
    }

    // 2. Valid nested destination succeeds cleanly for both OTP and PKCE code flows
    const validOtpReq = new NextRequest(
      "https://brief-ready-indol.vercel.app/auth/confirm?token_hash=tok123&type=email&next=%2Fworkspace%3Ftab%3Drecent"
    );
    const validOtpRes = await confirmAuthGet(validOtpReq);
    expect(validOtpRes.status).toBe(307);
    expect(validOtpRes.headers.get("location")).toBe(
      "https://brief-ready-indol.vercel.app/workspace?tab=recent"
    );

    const validCodeReq = new NextRequest(
      "https://brief-ready-indol.vercel.app/auth/confirm?code=pkce-code&next=%2Fprojects%23active"
    );
    const validCodeRes = await confirmAuthGet(validCodeReq);
    expect(validCodeRes.status).toBe(307);
    expect(validCodeRes.headers.get("location")).toBe(
      "https://brief-ready-indol.vercel.app/projects#active"
    );
  });

  it("blocks unsafe redirectTo values in LoginForm and redirects valid internal paths cleanly", async () => {
    mockSearchParams = new URLSearchParams("redirectTo=%2F%5Cevil.com");
    const { unmount } = render(<LoginForm />);

    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "alice@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^Password$/i), {
      target: { value: "Password123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(mockAuthNavigate).toHaveBeenCalledWith("/projects");
    });
    unmount();

    mockAuthNavigate.mockClear();
    mockSearchParams = new URLSearchParams("redirectTo=%2Fworkspace%3Ftab%3Drecent");
    render(<LoginForm />);
    fireEvent.change(screen.getByLabelText(/Email address/i), {
      target: { value: "alice@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^Password$/i), {
      target: { value: "Password123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(mockAuthNavigate).toHaveBeenCalledWith("/workspace?tab=recent");
    });
  });
});
