import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

let mockPathname = "/projects";
let mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => mockPathname,
  useSearchParams: () => mockSearchParams,
}));

const mockSupabaseAuth = {
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
};

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => ({
    auth: mockSupabaseAuth,
  }),
}));

vi.mock("@/contexts/AnalysisContext", () => ({
  useAnalysis: () => ({
    analysis: null,
    connectionState: "ready",
    isCloudAuthEnabled: true,
    cloudSyncStatus: "idle",
    setOnboardingOpen: vi.fn(),
    retryConnection: vi.fn(),
    statusDetail: null,
  }),
}));

import { AuthProvider } from "@/contexts/AuthContext";
import { Navbar } from "@/components/Navbar";
import { LoginForm, ResetPasswordForm } from "@/components/auth/AuthForms";
import { authNavigationDriver } from "@/lib/authNavigation";

const TEST_SESSION = {
  access_token: "synthetic-access-token-do-not-leak",
  refresh_token: "synthetic-refresh-token-do-not-leak",
  user: {
    id: "user-123",
    email: "reviewer@example.com",
    user_metadata: { display_name: "Reviewer" },
  },
};

describe("Sign-Out Reliability & ResetPasswordForm Flows", () => {
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalSupabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const mockNavigate = vi.fn();
  let authChangeCallback: ((event: string, session: unknown) => void) | null =
    null;

  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname = "/projects";
    mockSearchParams = new URLSearchParams();
    authChangeCallback = null;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test_key";
    vi.spyOn(authNavigationDriver, "navigate").mockImplementation(mockNavigate);

    mockSupabaseAuth.getSession.mockResolvedValue({
      data: { session: TEST_SESSION },
      error: null,
    });
    mockSupabaseAuth.onAuthStateChange.mockImplementation((cb) => {
      authChangeCallback = cb;
      return {
        data: {
          subscription: {
            unsubscribe: vi.fn(),
          },
        },
      };
    });
    mockSupabaseAuth.signOut.mockResolvedValue({ error: null });
    mockSupabaseAuth.updateUser.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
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
  });

  it("signs out with scope: 'local', verifies empty session, clears user state, and navigates to /login", async () => {
    mockSupabaseAuth.getSession
      .mockResolvedValueOnce({ data: { session: TEST_SESSION }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: null });
    mockSupabaseAuth.signOut.mockImplementation(async () => {
      authChangeCallback?.("SIGNED_OUT", null);
      return { error: null };
    });

    render(
      <AuthProvider>
        <Navbar />
      </AuthProvider>
    );

    await screen.findByText("reviewer@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Sign Out/i }));

    await waitFor(() => {
      expect(mockSupabaseAuth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(mockNavigate).toHaveBeenCalledWith("/login");
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("navigates cleanly when local revocation API returns an error or rejects after clearing local session", async () => {
    mockSupabaseAuth.getSession
      .mockResolvedValueOnce({ data: { session: TEST_SESSION }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: null })
      .mockResolvedValueOnce({ data: { session: TEST_SESSION }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: null });

    // Case 1: returned error object, local session confirmed cleared
    mockSupabaseAuth.signOut.mockResolvedValueOnce({
      error: { message: "Revoke endpoint unreachable" },
    });

    const { unmount } = render(
      <AuthProvider>
        <Navbar />
      </AuthProvider>
    );

    await screen.findByText("reviewer@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Sign Out/i }));

    await waitFor(() => {
      expect(mockSupabaseAuth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(mockNavigate).toHaveBeenCalledWith("/login?notice=local-signout");
    });
    unmount();

    // Case 2: rejected promise, local session confirmed cleared
    mockNavigate.mockReset();
    mockSupabaseAuth.signOut.mockRejectedValueOnce(new Error("Offline"));

    render(
      <AuthProvider>
        <Navbar />
      </AuthProvider>
    );

    await screen.findByText("reviewer@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Sign Out/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith("/login?notice=local-signout");
    });
  });

  it("resets intentionalSignOutRef after verified local cleanup even without SIGNED_OUT, and surfaces local-signout warning on LoginForm", async () => {
    mockSupabaseAuth.getSession
      .mockResolvedValueOnce({ data: { session: TEST_SESSION }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: null });
    // Sign-out completes cleanly without firing onAuthStateChange("SIGNED_OUT")
    mockSupabaseAuth.signOut.mockResolvedValueOnce({ error: null });

    const { rerender, unmount } = render(
      <AuthProvider>
        <Navbar />
        <LoginForm />
      </AuthProvider>
    );

    await screen.findByText("reviewer@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Sign Out/i }));
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith("/login");
    });

    // Re-establish session, then emit an unexpected SIGNED_OUT event.
    // Because intentionalSignOutRef was explicitly reset, sessionExpiredNotice must appear.
    await act(async () => {
      authChangeCallback?.("SIGNED_IN", TEST_SESSION);
    });
    await act(async () => {
      authChangeCallback?.("SIGNED_OUT", null);
    });

    expect(
      screen.getByText(/Your session expired\. Please sign in again/i)
    ).toBeInTheDocument();
    unmount();

    // LoginForm renders allowlisted local-signout warning and ignores unknown notice values
    mockPathname = "/login";
    mockSupabaseAuth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    mockSearchParams = new URLSearchParams("notice=local-signout");
    const { rerender: rerenderNotice } = render(
      <AuthProvider>
        <LoginForm />
      </AuthProvider>
    );
    expect(
      await screen.findByText(
        "Signed out on this browser, though server session revocation could not be confirmed."
      )
    ).toBeInTheDocument();

    mockSearchParams = new URLSearchParams("notice=spoofed-text");
    rerenderNotice(
      <AuthProvider>
        <LoginForm />
      </AuthProvider>
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("blocks /login navigation, preserves active user, surfaces an error alert, and never leaks tokens when local session cleanup fails", async () => {
    // Initial load has active session; post-signOut getSession STILL returns TEST_SESSION
    mockSupabaseAuth.getSession.mockResolvedValue({
      data: { session: TEST_SESSION },
      error: null,
    });
    mockSupabaseAuth.signOut.mockRejectedValueOnce(
      new Error("Storage lock timeout")
    );

    const { unmount } = render(
      <AuthProvider>
        <Navbar />
      </AuthProvider>
    );

    await screen.findByText("reviewer@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Sign Out/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/session is still active/i);
    expect(alert.textContent).not.toContain(TEST_SESSION.access_token);
    expect(alert.textContent).not.toContain(TEST_SESSION.refresh_token);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText("reviewer@example.com")).toBeInTheDocument();
    unmount();

    // Returned { error } where local session ALSO stays active behaves identically
    mockNavigate.mockReset();
    mockSupabaseAuth.signOut.mockResolvedValueOnce({
      error: { message: "Cookie write blocked" },
    });

    render(
      <AuthProvider>
        <Navbar />
      </AuthProvider>
    );

    await screen.findByText("reviewer@example.com");
    fireEvent.click(screen.getByRole("button", { name: /Sign Out/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /session is still active/i
      );
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("handles ResetPasswordForm errors, delayed redirect on success, and cleans up timeout on unmount", async () => {
    mockPathname = "/reset-password";
    mockSupabaseAuth.updateUser.mockResolvedValueOnce({
      error: { message: "Same password rejected" },
    });

    const { unmount } = render(
      <AuthProvider>
        <ResetPasswordForm />
      </AuthProvider>
    );

    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "NewStrongPass123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "NewStrongPass123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Update Password/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Same password rejected"
    );
    expect(mockNavigate).not.toHaveBeenCalled();
    unmount();

    // Success case with fake timers to test delayed navigation & unmount cleanup
    vi.useFakeTimers();
    mockNavigate.mockReset();
    mockSupabaseAuth.updateUser.mockResolvedValue({ error: null });

    const { unmount: unmountSuccess } = render(
      <AuthProvider>
        <ResetPasswordForm />
      </AuthProvider>
    );

    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "BrandNewPass123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "BrandNewPass123" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Update Password/i }));
    });

    expect(screen.getByText("Password updated")).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    // Unmounting before 1000ms cancels the redirect timer
    unmountSuccess();
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(mockNavigate).not.toHaveBeenCalled();

    // Re-mounting and letting the 1000ms timer complete navigates to /projects
    render(
      <AuthProvider>
        <ResetPasswordForm />
      </AuthProvider>
    );
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "BrandNewPass123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "BrandNewPass123" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Update Password/i }));
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith("/projects");
  });
});
