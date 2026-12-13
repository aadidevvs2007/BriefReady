"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  isPasswordRecoveryEnabled,
  isSupabaseConfigured,
} from "@/lib/supabase/config";
import type { AuthUser } from "@/types/analysis";

export interface AuthActionResult {
  ok: boolean;
  error: string | null;
  needsEmailConfirmation?: boolean;
  message?: string | null;
}

export interface AuthContextValue {
  isSupabaseEnabled: boolean;
  passwordRecoveryEnabled: boolean;
  isLoadingSession: boolean;
  user: AuthUser | null;
  accessToken: string | null;
  sessionExpiredNotice: string | null;
  clearSessionExpiredNotice: () => void;
  signInWithPassword: (email: string, password: string) => Promise<AuthActionResult>;
  signUpWithPassword: (
    email: string,
    password: string,
    displayName?: string
  ) => Promise<AuthActionResult>;
  requestPasswordReset: (email: string) => Promise<AuthActionResult>;
  updatePassword: (newPassword: string) => Promise<AuthActionResult>;
  signOut: () => Promise<AuthActionResult>;
}

function mapSupabaseUser(user: User | null | undefined): AuthUser | null {
  if (!user) return null;
  const email = user.email ?? "";
  const rawName =
    (user.user_metadata?.display_name as string | undefined)?.trim() ||
    (email ? email.split("@", 1)[0] : user.id.slice(0, 8));
  return {
    id: user.id,
    email,
    displayName: rawName,
  };
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const isSupabaseEnabled = isSupabaseConfigured();
  const passwordRecoveryEnabled = isPasswordRecoveryEnabled();

  const [isLoadingSession, setIsLoadingSession] = useState(isSupabaseEnabled);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(
    null
  );

  const intentionalSignOutRef = useRef(false);
  const hadActiveUserRef = useRef(false);

  const applySession = useCallback((session: Session | null) => {
    const mapped = mapSupabaseUser(session?.user);
    setUser(mapped);
    setAccessToken(session?.access_token ?? null);
    if (mapped) {
      hadActiveUserRef.current = true;
      setSessionExpiredNotice(null);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseEnabled) {
      setIsLoadingSession(false);
      return;
    }

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setIsLoadingSession(false);
      return;
    }

    let mounted = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!mounted) return;
        applySession(data.session ?? null);
      })
      .catch(() => {
        if (!mounted) return;
        applySession(null);
      })
      .finally(() => {
        if (mounted) {
          setIsLoadingSession(false);
        }
      });

    const { data: subscription } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (!mounted) return;
        if (event === "SIGNED_OUT") {
          const wasUnexpected =
            hadActiveUserRef.current && !intentionalSignOutRef.current;
          intentionalSignOutRef.current = false;
          hadActiveUserRef.current = false;
          setUser(null);
          setAccessToken(null);
          if (wasUnexpected) {
            setSessionExpiredNotice(
              "Your session expired. Please sign in again to resume cloud sync."
            );
          }
          return;
        }
        applySession(session ?? null);
      }
    );

    return () => {
      mounted = false;
      subscription.subscription.unsubscribe();
    };
  }, [isSupabaseEnabled, applySession]);

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<AuthActionResult> => {
      const supabase = getSupabaseBrowserClient();
      if (!supabase) {
        return {
          ok: false,
          error:
            "Authentication requires NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to be configured.",
        };
      }
      setSessionExpiredNotice(null);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        return { ok: false, error: error.message || "Unable to sign in." };
      }
      let activeSession: Session | null = data.session ?? null;
      if (!activeSession) {
        const { data: sessionData } = await supabase.auth.getSession();
        activeSession = sessionData.session ?? null;
      }
      if (!activeSession) {
        return {
          ok: false,
          error: "Unable to verify your active session. Please try again.",
        };
      }
      applySession(activeSession);
      return { ok: true, error: null };
    },
    [applySession]
  );

  const signUpWithPassword = useCallback(
    async (
      email: string,
      password: string,
      displayName?: string
    ): Promise<AuthActionResult> => {
      const supabase = getSupabaseBrowserClient();
      if (!supabase) {
        return {
          ok: false,
          error:
            "Account registration requires Supabase Auth environment variables.",
        };
      }
      const trimmedName = (displayName ?? "").trim();
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: trimmedName ? { display_name: trimmedName } : undefined,
          emailRedirectTo: origin ? `${origin}/auth/confirm` : undefined,
        },
      });
      if (error) {
        return {
          ok: false,
          error: error.message || "Unable to create account.",
        };
      }
      if (data.session) {
        applySession(data.session);
        return {
          ok: true,
          error: null,
          needsEmailConfirmation: false,
          message: "Account created cleanly. Opening your project overview.",
        };
      }
      return {
        ok: true,
        error: null,
        needsEmailConfirmation: true,
        message:
          "Verification email sent. Confirm your email address from your inbox, then sign in.",
      };
    },
    [applySession]
  );

  const requestPasswordReset = useCallback(
    async (email: string): Promise<AuthActionResult> => {
      const supabase = getSupabaseBrowserClient();
      if (!supabase) {
        return {
          ok: false,
          error: "Password recovery requires Supabase Auth configuration.",
        };
      }
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        {
          redirectTo: origin
            ? `${origin}/auth/confirm?next=/reset-password`
            : undefined,
        }
      );
      if (error) {
        return {
          ok: false,
          error: error.message || "Unable to send password recovery email.",
        };
      }
      return {
        ok: true,
        error: null,
        message:
          "If an account exists for that email, a password reset link has been sent.",
      };
    },
    []
  );

  const updatePassword = useCallback(
    async (newPassword: string): Promise<AuthActionResult> => {
      const supabase = getSupabaseBrowserClient();
      if (!supabase) {
        return {
          ok: false,
          error: "Password update requires Supabase Auth configuration.",
        };
      }
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (error) {
        return {
          ok: false,
          error: error.message || "Unable to update password.",
        };
      }
      return {
        ok: true,
        error: null,
        message: "Password updated cleanly.",
      };
    },
    []
  );

  const signOut = useCallback(async (): Promise<AuthActionResult> => {
    const prevHadActiveUser = hadActiveUserRef.current;
    intentionalSignOutRef.current = true;
    setSessionExpiredNotice(null);
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      intentionalSignOutRef.current = false;
      hadActiveUserRef.current = false;
      setUser(null);
      setAccessToken(null);
      return { ok: true, error: null };
    }

    let signOutError: string | null = null;
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) {
        signOutError = error.message || "Unable to complete sign out cleanly.";
      }
    } catch (err) {
      signOutError =
        err instanceof Error
          ? err.message
          : "Unable to complete sign out cleanly.";
    }

    // Verify local session storage/cookies are actually cleared before wiping
    // React auth state or navigating to /login (prevents middleware bounce).
    let sessionCleared = false;
    let verificationError: string | null = null;
    try {
      const { data: sessionData, error: getSessionError } =
        await supabase.auth.getSession();
      if (getSessionError) {
        verificationError =
          getSessionError.message || "Unable to verify session cleanup.";
      } else if (sessionData.session) {
        verificationError =
          "Your browser session is still active. Please try signing out again.";
      } else {
        sessionCleared = true;
      }
    } catch (err) {
      verificationError =
        err instanceof Error
          ? err.message
          : "Unable to verify session cleanup.";
    }

    if (!sessionCleared) {
      intentionalSignOutRef.current = false;
      hadActiveUserRef.current = prevHadActiveUser;
      return {
        ok: false,
        error:
          verificationError ||
          signOutError ||
          "Unable to clear your active session. Please try again.",
      };
    }

    // Explicit safe reset after verifying local cleanup (idempotent if the
    // SIGNED_OUT listener already cleared it).
    intentionalSignOutRef.current = false;
    hadActiveUserRef.current = false;
    setUser(null);
    setAccessToken(null);
    if (signOutError) {
      return {
        ok: true,
        error: null,
        message:
          "Signed out on this browser, though server session revocation could not be confirmed.",
      };
    }
    return { ok: true, error: null };
  }, []);

  const clearSessionExpiredNotice = useCallback(() => {
    setSessionExpiredNotice(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      isSupabaseEnabled,
      passwordRecoveryEnabled,
      isLoadingSession,
      user,
      accessToken,
      sessionExpiredNotice,
      clearSessionExpiredNotice,
      signInWithPassword,
      signUpWithPassword,
      requestPasswordReset,
      updatePassword,
      signOut,
    }),
    [
      isSupabaseEnabled,
      passwordRecoveryEnabled,
      isLoadingSession,
      user,
      accessToken,
      sessionExpiredNotice,
      clearSessionExpiredNotice,
      signInWithPassword,
      signUpWithPassword,
      requestPasswordReset,
      updatePassword,
      signOut,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext) ?? null;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside an AuthProvider");
  }
  return ctx;
}
