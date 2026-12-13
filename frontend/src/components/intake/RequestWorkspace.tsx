"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  FileUp,
  FlaskConical,
  Loader2,
  Trash2,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import { TurnstileWidget } from "@/components/intake/TurnstileWidget";
import { DocumentImportModal } from "@/components/projects/DocumentImportModal";
import { BackendConnectionStatus } from "@/components/status/BackendConnectionStatus";
import { CapabilityStatusPanel } from "@/components/status/CapabilityStatusPanel";
import { WorkflowStageHeader } from "@/components/ui/WorkflowStageHeader";
import { StageFooterNav } from "@/components/ui/StageFooterNav";
import { MAX_REQUEST_CHARS } from "@/lib/utils";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

const PROJECT_TYPE_OPTIONS = [
  { value: "", label: "Auto-detect from request" },
  { value: "website", label: "Website / Portfolio" },
  { value: "ecommerce", label: "E-Commerce Website" },
  { value: "mobile_app", label: "Mobile Application" },
  { value: "software_platform", label: "Software Platform / SaaS" },
  { value: "general", label: "General Software Project" },
];

export function RequestWorkspace() {
  const router = useRouter();
  const {
    analysis,
    originalRequest,
    setOriginalRequest,
    optionalProjectType,
    setOptionalProjectType,
    samples,
    backendHealth,
    connectionState,
    privacyAcknowledged,
    setPrivacyAcknowledged,
    turnstileToken,
    setTurnstileToken,
    turnstileResetSignal,
    isAnalyzing,
    errorMessage,
    errorCode,
    runLiveAnalysis,
    runSampleDemoAnalysis,
    clearWorkspace,
    loadSamplePreset,
  } = useAnalysis();
  const [importModalOpen, setImportModalOpen] = useState(false);

  const charCount = originalRequest.length;
  const isOverLimit = charCount > MAX_REQUEST_CHARS;
  const isEmpty = !originalRequest.trim();

  const turnstileEnabled = Boolean(backendHealth?.turnstile_enabled);
  const turnstileSiteKey =
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || "";
  const needsTurnstileToken = turnstileEnabled;
  const turnstileBlockedByMissingSiteKey =
    turnstileEnabled && !turnstileSiteKey;

  const matchesSample = samples.some(
    (s) => s.original_request.trim() === originalRequest.trim()
  );

  const isBackendReady = connectionState === "ready";
  const appliedQuerySampleRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sampleParam = new URLSearchParams(window.location.search).get(
      "sample"
    );
    if (!sampleParam || appliedQuerySampleRef.current === sampleParam) return;
    const matched = samples.find((s) => s.id === sampleParam);
    if (matched) {
      appliedQuerySampleRef.current = sampleParam;
      loadSamplePreset(matched);
    }
  }, [samples, loadSamplePreset]);

  const handleAnalyze = async () => {
    const ok = await runLiveAnalysis();
    if (ok) {
      router.push("/dashboard");
    }
  };

  const handleSampleDemo = async () => {
    const ok = await runSampleDemoAnalysis();
    if (ok) {
      router.push("/dashboard");
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <WorkflowStageHeader
        stage={1}
        title="Project Request Workspace"
        description="Paste the client's raw email, chat message, or brief—or pick an illustrative sample below. Your original wording is preserved verbatim for character-offset evidence verification."
        actions={
          analysis ? (
            <Link href="/dashboard">
              <Button variant="outline" size="sm" className="gap-1.5">
                <span>View Analysis Results</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          ) : undefined
        }
      />
      <div className="mb-6 space-y-3">
        <BackendConnectionStatus compact />
        <CapabilityStatusPanel compact showRetry={false} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 cols: Request Editor */}
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Client Request Input</CardTitle>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isAnalyzing}
                    onClick={() => setImportModalOpen(true)}
                    className="gap-1.5 text-xs"
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    <span>Import File (.txt, .md, .docx, .pdf)</span>
                  </Button>
                  <span
                    className={`text-xs font-medium ${
                      isOverLimit ? "text-red-600" : "text-slate-500"
                    }`}
                  >
                    {charCount.toLocaleString()} /{" "}
                    {MAX_REQUEST_CHARS.toLocaleString()} characters
                  </span>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label
                  htmlFor="project-type-select"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600"
                >
                  Project Type (Optional)
                </label>
                <select
                  id="project-type-select"
                  value={optionalProjectType}
                  onChange={(e) => setOptionalProjectType(e.target.value)}
                  disabled={isAnalyzing}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600 sm:w-72"
                >
                  {PROJECT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value || "auto"} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="request-textarea"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600"
                >
                  Original Client Message
                </label>
                <Textarea
                  id="request-textarea"
                  rows={12}
                  value={originalRequest}
                  onChange={(e) => setOriginalRequest(e.target.value)}
                  disabled={isAnalyzing}
                  placeholder="Paste the informal client email or chat message here..."
                  className="min-h-[260px] resize-y font-normal leading-relaxed"
                />
              </div>

              {errorMessage && (
                <Alert variant="error" className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      {errorCode === "GEMINI_NOT_CONFIGURED"
                        ? "Gemini API Key Required for Live Analysis"
                        : "Analysis Could Not Complete"}
                    </p>
                    <p>{errorMessage}</p>
                    {errorCode === "GEMINI_NOT_CONFIGURED" && matchesSample && (
                      <p className="text-xs text-red-800">
                        Because a built-in sample preset is loaded, you can
                        preview the workflow using the clearly labelled{" "}
                        <strong>Run Illustrative Sample Demo</strong> button
                        below.
                      </p>
                    )}
                  </div>
                </Alert>
              )}

              <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-amber-950">
                <label
                  htmlFor="privacy-ack-checkbox"
                  className="flex cursor-pointer items-start gap-2.5"
                >
                  <input
                    id="privacy-ack-checkbox"
                    type="checkbox"
                    checked={privacyAcknowledged}
                    onChange={(e) => setPrivacyAcknowledged(e.target.checked)}
                    disabled={isAnalyzing}
                    className="mt-0.5 h-4 w-4 rounded border-amber-400 text-indigo-600 focus:ring-indigo-600"
                  />
                  <span>
                    Your project request will be processed using the Google
                    Gemini API. When using the Gemini Free Tier, submitted
                    content may be used by Google to improve its products. Do
                    not submit confidential client information unless you have
                    permission to share it.
                  </span>
                </label>
              </div>

              {turnstileEnabled && turnstileSiteKey && (
                <TurnstileWidget
                  siteKey={turnstileSiteKey}
                  resetSignal={turnstileResetSignal}
                  onTokenChange={setTurnstileToken}
                />
              )}

              {turnstileBlockedByMissingSiteKey && (
                <Alert variant="warning" className="text-xs">
                  Turnstile bot protection is enabled on the backend, but{" "}
                  <code>NEXT_PUBLIC_TURNSTILE_SITE_KEY</code> is not configured
                  on the frontend.
                </Alert>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    onClick={handleAnalyze}
                    disabled={
                      isAnalyzing ||
                      !isBackendReady ||
                      isEmpty ||
                      isOverLimit ||
                      !privacyAcknowledged ||
                      (needsTurnstileToken && !turnstileToken)
                    }
                  >
                    {isAnalyzing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Analysing Request...</span>
                      </>
                    ) : (
                      <>
                        <span>Analyse Request</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>

                  {matchesSample && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleSampleDemo}
                      disabled={isAnalyzing || !isBackendReady}
                      title="Runs deterministic pipeline using illustrative sample fixture data (not a live Gemini call)"
                    >
                      <FlaskConical className="h-4 w-4" />
                      <span>Run Illustrative Sample Demo</span>
                    </Button>
                  )}
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  onClick={clearWorkspace}
                  disabled={isAnalyzing || !originalRequest}
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Clear Input</span>
                </Button>
              </div>

              {!isBackendReady && (
                <p
                  data-testid="backend-not-ready-hint"
                  className="text-xs font-medium text-indigo-800"
                >
                  {connectionState === "error"
                    ? "Demo server is unavailable right now. Use Retry above once ready — your entered text is preserved."
                    : "Demo server is still connecting — analysis actions will automatically enable once connected. Your text is preserved."}
                </p>
              )}

              <p className="text-xs text-slate-500">
                Disclosure: Live analysis sends submitted text to the Google
                Gemini API during this session. Your original text is never
                rewritten or auto-corrected.
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Right col: Illustrative Sample Presets & Input Guidance */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Illustrative Sample Requests</CardTitle>
              <p className="text-xs text-slate-500">
                Synthetic examples for quick testing without real client data.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              {samples.map((preset) => {
                const selected =
                  originalRequest.trim() === preset.original_request.trim();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => loadSamplePreset(preset)}
                    disabled={isAnalyzing}
                    className={`w-full rounded-lg border p-3 text-left transition-colors ${
                      selected
                        ? "border-indigo-500 bg-indigo-50/70"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {preset.title}
                      </span>
                      <Badge variant="neutral">{preset.optional_project_type}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      {preset.subtitle}
                    </p>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Input Guidelines</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs leading-relaxed text-slate-600">
              <p>
                • Paste raw client emails, WhatsApp/Slack messages, or RFP notes
                without tidying them up first.
              </p>
              <p>
                • BriefReady checks every extracted claim against exact phrases
                in your text and flags anything unverified.
              </p>
              <p>
                • Maximum request size is{" "}
                {MAX_REQUEST_CHARS.toLocaleString()} characters.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      <StageFooterNav
        nextHref={analysis ? "/dashboard" : undefined}
        nextLabel={analysis ? "Next: Intelligence Dashboard" : undefined}
      />

      <DocumentImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onUseTextDirectly={(txt) => setOriginalRequest(txt)}
      />
    </main>
  );
}
