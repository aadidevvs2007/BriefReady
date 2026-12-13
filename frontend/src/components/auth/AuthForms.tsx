"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileCheck2,
  KeyRound,
  Loader2,
  LogIn,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { navigateAfterAuthTransition } from "@/lib/authNavigation";
import { sanitizeInternalRedirect } from "@/lib/safeRedirect";
import { getPublicDemoCredentials } from "@/lib/supabase/config";
import { Card } from "@/components/ui/card";

export function LoginForm() {
  const searchParams = useSearchParams();
  const redirectTarget = sanitizeInternalRedirect(
    searchParams?.get("redirectTo") ?? null,
    "/projects"
  );
  const localSignOutWarning =
    searchParams?.get("notice") === "local-signout"
      ? "Signed out on this browser, though server session revocation could not be confirmed."
      : null;
  const {
    isSupabaseEnabled,
    passwordRecoveryEnabled,
    isLoadingSession,
    user,
    sessionExpiredNotice,
    clearSessionExpiredNotice,
    signInWithPassword,
  } = useAuth();

  const demoCreds = getPublicDemoCredentials();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const hasNavigatedRef = useRef(false);

  const completeLoginRedirect = useCallback(() => {
    if (hasNavigatedRef.current) return;
    hasNavigatedRef.current = true;
    navigateAfterAuthTransition(redirectTarget, "/projects");
  }, [redirectTarget]);

  useEffect(() => {
    if (isSupabaseEnabled && !isLoadingSession && user) {
      completeLoginRedirect();
    }
  }, [completeLoginRedirect, isLoadingSession, isSupabaseEnabled, user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearSessionExpiredNotice();
    setErrorMsg(null);
    if (!email.trim() || !password) {
      setErrorMsg("Enter both your email address and password.");
      return;
    }
    setIsSubmitting(true);
    const res = await signInWithPassword(email.trim(), password);
    setIsSubmitting(false);
    if (!res.ok || res.error) {
      setErrorMsg(res.error || "Unable to sign in.");
      return;
    }
    completeLoginRedirect();
  };

  const handleUseDemoCredentials = () => {
    if (!demoCreds) return;
    setEmail(demoCreds.email);
    setPassword(demoCreds.password);
    setErrorMsg(null);
  };

  const handleQuickDemoSignIn = async () => {
    if (!demoCreds) return;
    clearSessionExpiredNotice();
    setErrorMsg(null);
    setEmail(demoCreds.email);
    setPassword(demoCreds.password);
    setIsSubmitting(true);
    const res = await signInWithPassword(demoCreds.email, demoCreds.password);
    setIsSubmitting(false);
    if (!res.ok || res.error) {
      setErrorMsg(res.error || "Unable to sign in.");
      return;
    }
    completeLoginRedirect();
  };

  return (
    <main className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
          <FileCheck2 className="h-5 w-5" />
        </span>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Sign in to BriefReady
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Access your saved project briefs, Decision Ledger history, and Scope
          Readiness workspaces.
        </p>
      </div>

      {!isSupabaseEnabled && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <p className="font-semibold">Cloud authentication is not configured</p>
          <p className="mt-1">
            Configure <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code>{" "}
            and{" "}
            <code className="font-mono">
              NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
            </code>{" "}
            in your environment to enable user accounts and cloud project storage.
          </p>
          <Link
            href="/workspace"
            className="mt-2 inline-block font-semibold text-indigo-700 underline"
          >
            Continue in local mode
          </Link>
        </div>
      )}

      {(sessionExpiredNotice || localSignOutWarning) && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>{sessionExpiredNotice || localSignOutWarning}</span>
        </div>
      )}

      <Card className="border-slate-200 p-6 shadow-sm">
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-semibold text-slate-700"
            >
              Email address
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-slate-700"
              >
                Password
              </label>
              {passwordRecoveryEnabled && (
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                >
                  Forgot password?
                </Link>
              )}
            </div>
            <div className="relative mt-1.5">
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-lg border border-slate-300 py-2 pl-3 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || !isSupabaseEnabled}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Signing in...
              </>
            ) : (
              <>
                <LogIn className="h-4 w-4" />
                Sign In
              </>
            )}
          </button>
        </form>

        <p className="mt-5 border-t border-slate-100 pt-4 text-center text-xs text-slate-600">
          Don&apos;t have an account yet?{" "}
          <Link
            href={`/signup?redirectTo=${encodeURIComponent(redirectTarget)}`}
            className="font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Create an account
          </Link>
        </p>
      </Card>

      {demoCreds && isSupabaseEnabled && (
        <Card
          data-testid="demo-account-card"
          className="mt-5 border-indigo-200 bg-indigo-50/70 p-4 shadow-sm"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-semibold text-slate-900">
                Explore Demo Workspace
              </p>
              <p className="mt-1 text-slate-600">
                Use the configured public demo account to preview saved projects
                without creating a new registration:
              </p>
              <div className="mt-2 rounded-md border border-indigo-200/80 bg-white px-2.5 py-2 font-mono text-[11px] text-slate-700">
                <div>Email: {demoCreds.email}</div>
                <div>Password: {demoCreds.password}</div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleQuickDemoSignIn}
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:bg-slate-300"
                >
                  Sign In to Demo Account
                </button>
                <button
                  type="button"
                  onClick={handleUseDemoCredentials}
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                >
                  Fill Credentials
                </button>
              </div>
            </div>
          </div>
        </Card>
      )}
    </main>
  );
}

export function SignUpForm() {
  const searchParams = useSearchParams();
  const redirectTarget = sanitizeInternalRedirect(
    searchParams?.get("redirectTo") ?? null,
    "/projects"
  );
  const localSignOutWarning =
    searchParams?.get("notice") === "local-signout"
      ? "Signed out on this browser, though server session revocation could not be confirmed."
      : null;
  const { isSupabaseEnabled, isLoadingSession, user, signUpWithPassword } =
    useAuth();

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verificationEmailSentTo, setVerificationEmailSentTo] = useState<
    string | null
  >(null);
  const hasNavigatedRef = useRef(false);

  const completeSignUpRedirect = useCallback(() => {
    if (hasNavigatedRef.current) return;
    hasNavigatedRef.current = true;
    navigateAfterAuthTransition(redirectTarget, "/projects");
  }, [redirectTarget]);

  useEffect(() => {
    if (isSupabaseEnabled && !isLoadingSession && user) {
      completeSignUpRedirect();
    }
  }, [completeSignUpRedirect, isLoadingSession, isSupabaseEnabled, user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim() || !password) {
      setErrorMsg("Email address and password are required.");
      return;
    }
    if (password.length < 8) {
      setErrorMsg("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg("Passwords do not match.");
      return;
    }
    setIsSubmitting(true);
    const res = await signUpWithPassword(
      email.trim(),
      password,
      displayName.trim()
    );
    setIsSubmitting(false);
    if (!res.ok || res.error) {
      setErrorMsg(res.error || "Unable to create account.");
      return;
    }
    if (res.needsEmailConfirmation) {
      setVerificationEmailSentTo(email.trim());
      return;
    }
    completeSignUpRedirect();
  };

  return (
    <main className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
          <UserPlus className="h-5 w-5" />
        </span>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Create your BriefReady account
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Save project briefs securely across sessions and devices.
        </p>
      </div>

      {!isSupabaseEnabled && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <p className="font-semibold">Cloud authentication is not configured</p>
          <p className="mt-1">
            Configure Supabase environment keys to enable registration and cloud
            project storage.
          </p>
        </div>
      )}

      {verificationEmailSentTo ? (
        <Card className="border-emerald-200 bg-emerald-50/70 p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Verify your email address
              </h2>
              <p className="mt-1.5 text-sm text-slate-700">
                We sent a confirmation link to{" "}
                <span className="font-semibold">{verificationEmailSentTo}</span>
                . Open the link in your inbox to activate your account and load
                your project workspace.
              </p>
              <Link
                href="/login"
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Return to Sign In
              </Link>
            </div>
          </div>
        </Card>
      ) : (
        <Card className="border-slate-200 p-6 shadow-sm">
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="signup-name"
                className="block text-xs font-semibold text-slate-700"
              >
                Display name (optional)
              </label>
              <input
                id="signup-name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex Rivera"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>

            <div>
              <label
                htmlFor="signup-email"
                className="block text-xs font-semibold text-slate-700"
              >
                Email address
              </label>
              <input
                id="signup-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>

            <div>
              <label
                htmlFor="signup-password"
                className="block text-xs font-semibold text-slate-700"
              >
                Password (min. 8 characters)
              </label>
              <div className="relative mt-1.5">
                <input
                  id="signup-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a strong password"
                  className="w-full rounded-lg border border-slate-300 py-2 pl-3 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="signup-confirm-password"
                className="block text-xs font-semibold text-slate-700"
              >
                Confirm password
              </label>
              <input
                id="signup-confirm-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !isSupabaseEnabled}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating account...
                </>
              ) : (
                <>
                  <UserPlus className="h-4 w-4" />
                  Create Account
                </>
              )}
            </button>
          </form>

          <p className="mt-5 border-t border-slate-100 pt-4 text-center text-xs text-slate-600">
            Already have an account?{" "}
            <Link
              href={`/login?redirectTo=${encodeURIComponent(redirectTarget)}`}
              className="font-semibold text-indigo-600 hover:text-indigo-700"
            >
              Sign in
            </Link>
          </p>
        </Card>
      )}
    </main>
  );
}

export function ForgotPasswordForm() {
  const { isSupabaseEnabled, passwordRecoveryEnabled, requestPasswordReset } =
    useAuth();
  const [email, setEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim()) {
      setErrorMsg("Enter the email address for your account.");
      return;
    }
    setIsSubmitting(true);
    const res = await requestPasswordReset(email.trim());
    setIsSubmitting(false);
    if (res.error) {
      setErrorMsg(res.error);
      return;
    }
    setSentTo(email.trim());
  };

  return (
    <main className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
          <KeyRound className="h-5 w-5" />
        </span>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Reset your password
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          We&apos;ll send a recovery link to your registered email address.
        </p>
      </div>

      {!passwordRecoveryEnabled ? (
        <Card className="border-slate-200 p-6 text-sm text-slate-700 shadow-sm">
          <p>
            Password recovery emails are disabled in this deployment. Contact
            your workspace administrator or sign in with your existing
            credentials.
          </p>
          <Link
            href="/login"
            className="mt-4 inline-block text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            Back to Sign In
          </Link>
        </Card>
      ) : sentTo ? (
        <Card className="border-emerald-200 bg-emerald-50/70 p-6 shadow-sm">
          <div className="flex items-start gap-2.5 text-sm text-slate-800">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <p className="font-semibold">Check your email inbox</p>
              <p className="mt-1 text-xs text-slate-600">
                If an account exists for <span className="font-semibold">{sentTo}</span>,
                you will receive a password recovery email shortly.
              </p>
              <Link
                href="/login"
                className="mt-4 inline-block text-xs font-semibold text-indigo-600 hover:text-indigo-700"
              >
                Return to Sign In
              </Link>
            </div>
          </div>
        </Card>
      ) : (
        <Card className="border-slate-200 p-6 shadow-sm">
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}
            <div>
              <label
                htmlFor="reset-email"
                className="block text-xs font-semibold text-slate-700"
              >
                Account email
              </label>
              <input
                id="reset-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmitting || !isSupabaseEnabled}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:bg-slate-300"
            >
              {isSubmitting ? "Sending link..." : "Send Recovery Link"}
            </button>
          </form>
          <p className="mt-4 text-center text-xs">
            <Link
              href="/login"
              className="font-semibold text-indigo-600 hover:text-indigo-700"
            >
              Back to Sign In
            </Link>
          </p>
        </Card>
      )}
    </main>
  );
}

export function ResetPasswordForm() {
  const { updatePassword } = useAuth();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (password.length < 8) {
      setErrorMsg("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg("Passwords do not match.");
      return;
    }
    setIsSubmitting(true);
    const res = await updatePassword(password);
    setIsSubmitting(false);
    if (!res.ok || res.error) {
      setErrorMsg(res.error || "Unable to update password.");
      return;
    }
    setDone(true);
    if (redirectTimerRef.current !== null) {
      clearTimeout(redirectTimerRef.current);
    }
    redirectTimerRef.current = setTimeout(() => {
      navigateAfterAuthTransition("/projects", "/projects");
    }, 1000);
  };

  return (
    <main className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
          <KeyRound className="h-5 w-5" />
        </span>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Set a new password
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Choose a new password for your BriefReady account.
        </p>
      </div>

      <Card className="border-slate-200 p-6 shadow-sm">
        {done ? (
          <div className="flex items-start gap-2.5 text-sm text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <p className="font-semibold">Password updated</p>
              <p className="mt-1 text-xs text-slate-600">
                Redirecting to your cloud projects...
              </p>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}
            <div>
              <label
                htmlFor="new-password"
                className="block text-xs font-semibold text-slate-700"
              >
                New password
              </label>
              <input
                id="new-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <div>
              <label
                htmlFor="confirm-new-password"
                className="block text-xs font-semibold text-slate-700"
              >
                Confirm new password
              </label>
              <input
                id="confirm-new-password"
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:bg-slate-300"
            >
              {isSubmitting ? "Updating password..." : "Update Password"}
            </button>
          </form>
        )}
      </Card>
    </main>
  );
}
