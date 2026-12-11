import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { zipSync, strToU8 } from "fflate";
import { AnalysisProvider, useAnalysis } from "@/contexts/AnalysisContext";
import { ProjectsOverview } from "@/components/projects/ProjectsOverview";
import { BackupImportModal } from "@/components/projects/BackupImportModal";
import { CapabilityStatusPanel } from "@/components/status/CapabilityStatusPanel";
import { OnboardingGuideModal } from "@/components/ui/OnboardingGuideModal";
import {
  buildProjectBackupPayload,
  PROJECT_BACKUP_FORMAT,
  validateProjectBackupText,
} from "@/lib/projectBackup";
import { extractClientRequestFromFile } from "@/lib/documentImport";
import {
  formatCompleteProjectReport,
  generateBriefDocxBlob,
  generateCompleteReportDocxBlob,
} from "@/lib/exportBrief";
import { savePersistedProject } from "@/lib/persistence";
import type { AnalysisResponse, PersistedProjectState } from "@/types/analysis";

function makeHealthJson(geminiConfigured = false) {
  return new Response(
    JSON.stringify({
      status: "ok",
      service: "BriefReady API",
      version: "0.2.0",
      app_env: "development",
      gemini_configured: geminiConfigured,
      gemini_model: geminiConfigured ? "gemini-3.5-flash-lite" : null,
      turnstile_enabled: false,
      turnstile_ready: true,
      config_message: geminiConfigured
        ? null
        : "GEMINI_API_KEY is not configured.",
    }),
    { status: 200 }
  );
}

function makeReadyJson() {
  return new Response(
    JSON.stringify({
      ready: true,
      app_env: "development",
      checks: { gemini_configured: false, redis_reachable: null },
      issues: [],
    }),
    { status: 200 }
  );
}

function makeSampleState(id = "proj_phase2_1"): PersistedProjectState {
  const analysis: AnalysisResponse = {
    analysis_id: id,
    mode: "sample_demo",
    model_used: "sample-demo-deterministic",
    project_type: "Clinic Portal",
    project_summary: "Online appointment portal for physiotherapy clinic.",
    original_request:
      "Build a clinic booking portal with Stripe deposit payments and mobile support.",
    counts: {
      confirmed_requirements: 1,
      unclear_requirements: 0,
      missing_decisions: 1,
      potential_contradictions: 0,
    },
    requirements: [
      {
        id: "REQ-001",
        title: "Stripe Deposit Checkout",
        description: "Collect appointment deposits via Stripe.",
        category: "functional",
        status: "CONFIRMED",
        proposed_status: "CONFIRMED",
        evidence_quote: "Stripe deposit payments",
        evidence_matches: [
          { start: 35, end: 58, matched_text: "Stripe deposit payments" },
        ],
        evidence_verified: true,
        verification_note: null,
        explanation: "Explicitly stated.",
        priority: "HIGH",
        manually_reviewed: false,
      },
    ],
    missing_decisions: [],
    vague_terms: [],
    contradictions: [],
    dependencies: [],
    clarification_questions: [],
    deliverables_checklist: [
      {
        id: "DEL-001",
        title: "Stripe Checkout Integration",
        confirmed: true,
        status_label: "Confirmed",
        source_requirement_id: "REQ-001",
        completed: true,
      },
    ],
    generated_brief: {
      project_overview: "Physiotherapy Clinic Portal overview.",
      project_objectives: ["Online booking"],
      confirmed_requirements: ["REQ-001: Stripe Deposit Checkout"],
      confirmed_deliverables: ["Stripe Checkout Integration"],
      functional_features: ["Booking"],
      constraints_and_deadlines: [],
      responsibilities: [],
      outstanding_decisions: ["Confirm refund policy"],
      draft_acceptance_criteria_suggestions: [],
      optional_ai_suggestions: [],
      traceability_notes: [],
    },
    analysis_warnings: [],
    disclosure: "Sample Fixture",
  };

  return {
    version: 1,
    projectTitle: "Physiotherapy Clinic Portal",
    archived: false,
    archivedAt: null,
    lastOpenedAt: "2026-04-02T10:00:00Z",
    analysis,
    clarificationResponses: {},
    decisionLedger: [
      {
        id: "DEC-001",
        projectId: id,
        title: "Deposit Refund Policy",
        category: "Payments",
        impact: "HIGH",
        status: "Unresolved",
        whyItMatters: "Refund window impacts Stripe setup.",
        evidenceQuote: "Stripe deposit payments",
        evidenceVerified: true,
        linkedRequirementIds: ["REQ-001"],
        linkedQuestionId: null,
        linkedMissingDecisionId: null,
        linkedContradictionId: null,
        clarificationQuestion: "What cancellation notice applies?",
        clientResponse: "",
        decisionSummary: "",
        owner: "",
        notes: "",
        aiSuggestedOptions: ["24-hour notice"],
        createdAt: "2026-04-02T10:00:00Z",
        updatedAt: "2026-04-02T10:00:00Z",
        confirmedAt: null,
        history: [],
      },
    ],
    editableBrief: analysis.generated_brief,
    checklist: analysis.deliverables_checklist,
    editedBriefFields: { project_overview: true },
    removedChecklistIds: [],
    briefMergeConflicts: [],
    updatedAt: "2026-04-02T10:05:00Z",
  };
}

function GuideTrigger() {
  const { setOnboardingOpen } = useAnalysis();
  return (
    <button type="button" onClick={() => setOnboardingOpen(true)}>
      Open Guide
    </button>
  );
}

describe("Phase 2: Project Library, Backup/Restore, Document Import, Exports & Onboarding", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/health")) return Promise.resolve(makeHealthJson(false));
        if (url.endsWith("/ready")) return Promise.resolve(makeReadyJson());
        if (url.endsWith("/api/samples")) {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      })
    );
  });

  it("builds portable .briefready.json backups without secrets and rejects invalid backups cleanly", () => {
    const state = makeSampleState("proj_bkp_1");
    const backup = buildProjectBackupPayload({
      projectName: "Physiotherapy Clinic Portal",
      state,
      cloudVersion: 3,
      isExample: false,
    });

    const jsonStr = JSON.stringify(backup);
    expect(backup.format).toBe(PROJECT_BACKUP_FORMAT);
    expect(jsonStr).not.toContain("AIza");
    expect(jsonStr).not.toContain("Bearer");

    // Valid import generates non-overwriting project ID & preview
    const valid = validateProjectBackupText(jsonStr, {
      byteLength: jsonStr.length,
      forceNewProjectId: true,
    });
    expect(valid.ok).toBe(true);
    expect(valid.preview?.projectName).toBe("Physiotherapy Clinic Portal");
    expect(valid.preview?.generatedNewProjectId).toMatch(/^imp_proj_bkp_1_/);
    expect(valid.normalizedState?.analysis.analysis_id).toBe(
      valid.preview?.generatedNewProjectId
    );

    // Unsupported version rejected cleanly
    const wrongVer = validateProjectBackupText(
      JSON.stringify({ ...backup, schema_version: 999 })
    );
    expect(wrongVer.ok).toBe(false);
    expect(wrongVer.errors[0]).toMatch(/Unsupported backup schema_version/i);

    // Confirmed decision without clientResponse rejected cleanly
    const brokenConfirmed = structuredClone(backup);
    brokenConfirmed.state.decisionLedger[0].status = "Confirmed";
    brokenConfirmed.state.decisionLedger[0].clientResponse = "   ";
    const rejectedConfirm = validateProjectBackupText(
      JSON.stringify(brokenConfirmed)
    );
    expect(rejectedConfirm.ok).toBe(false);
    expect(rejectedConfirm.errors.join(" ")).toMatch(/without a non-empty clientResponse/i);
  });

  it("extracts readable text from .txt, .md, and .docx while rejecting unsupported files and empty PDFs", async () => {
    const txtFile = new File(
      ["Need an inventory dashboard\r\nwith Stripe billing."],
      "client-email.txt",
      { type: "text/plain" }
    );
    const txtRes = await extractClientRequestFromFile(txtFile);
    expect(txtRes.ok).toBe(true);
    expect(txtRes.extractedText).toBe(
      "Need an inventory dashboard\nwith Stripe billing."
    );

    // Build genuine minimal DOCX ZIP archive with word/document.xml
    const docxXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>Client wants an analytics portal.</w:t></w:r></w:p>
          <w:p><w:r><w:t>Launch target: Q3 2026.</w:t></w:r></w:p>
        </w:body>
      </w:document>`;
    const zipped = zipSync({
      "word/document.xml": strToU8(docxXml),
    });
    const docxFile = new File([new Uint8Array(zipped)], "scope.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const docxRes = await extractClientRequestFromFile(docxFile);
    expect(docxRes.ok).toBe(true);
    expect(docxRes.extractedText).toContain("Client wants an analytics portal.");
    expect(docxRes.extractedText).toContain("Launch target: Q3 2026.");

    // Unsupported HTML/script extension rejected
    const htmlFile = new File(["<script>alert(1)</script>"], "evil.html", {
      type: "text/html",
    });
    const htmlRes = await extractClientRequestFromFile(htmlFile);
    expect(htmlRes.ok).toBe(false);
    expect(htmlRes.error).toMatch(/Unsupported file type/i);

    // Corrupt/scanned PDF rejected with helpful non-OCR message
    const fakePdf = new File(["not-a-valid-pdf"], "scan.pdf", {
      type: "application/pdf",
    });
    const pdfRes = await extractClientRequestFromFile(fakePdf);
    expect(pdfRes.ok).toBe(false);
    expect(pdfRes.error).toMatch(/scanned|OCR|paste/i);
  });

  it("supports search, reversible archiving, and non-destructive backup import preview in Project Library", async () => {
    const state1 = makeSampleState("proj_alpha");
    const state2 = makeSampleState("proj_beta");
    state2.projectTitle = "Warehouse Mobile Scanner";
    state2.analysis.original_request = "Build an offline barcode scanner app.";
    savePersistedProject(state1);
    savePersistedProject(state2);

    render(
      <AnalysisProvider>
        <ProjectsOverview />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Physiotherapy Clinic Portal")).toBeInTheDocument();
      expect(screen.getByText("Warehouse Mobile Scanner")).toBeInTheDocument();
    });

    // Search narrows down visible projects
    fireEvent.change(screen.getByLabelText("Search saved projects"), {
      target: { value: "Warehouse" },
    });
    expect(screen.getByText("Warehouse Mobile Scanner")).toBeInTheDocument();
    expect(screen.queryByText("Physiotherapy Clinic Portal")).not.toBeInTheDocument();

    // Clear search and reversibly archive Warehouse Mobile Scanner
    fireEvent.change(screen.getByLabelText("Search saved projects"), {
      target: { value: "" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Archive Warehouse Mobile Scanner" })
    );
    await waitFor(() => {
      expect(screen.queryByText("Warehouse Mobile Scanner")).not.toBeInTheDocument();
    });

    // Switch to Archived tab -> project is preserved and can be Restored
    fireEvent.click(screen.getByRole("button", { name: /Archived \(1\)/i }));
    expect(screen.getByText("Warehouse Mobile Scanner")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Restore Warehouse Mobile Scanner" })
    );
    fireEvent.click(screen.getByRole("button", { name: /Active \(2\)/i }));
    expect(screen.getByText("Warehouse Mobile Scanner")).toBeInTheDocument();
  });

  it("renders CapabilityStatusPanel honestly when Gemini is unconfigured and supports optional reopenable Onboarding Guide", async () => {
    render(
      <AnalysisProvider>
        <CapabilityStatusPanel />
        <GuideTrigger />
        <OnboardingGuideModal />
      </AnalysisProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Connected")).toBeInTheDocument();
      expect(screen.getByText("AI Unconfigured")).toBeInTheDocument();
    });
    expect(
      screen.getByText(/All non-AI workflows—opening saved projects/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open Guide" }));
    expect(screen.getByTestId("onboarding-guide-modal")).toBeInTheDocument();
    expect(screen.getByText(/What BriefReady Does/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText(/Start or Reopen a Project/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Skip Guide" }));
    expect(
      screen.queryByTestId("onboarding-guide-modal")
    ).not.toBeInTheDocument();
  });

  it("generates human-readable complete project reports and valid binary DOCX exports without calling Gemini", async () => {
    const state = makeSampleState("proj_export");
    const report = formatCompleteProjectReport({
      projectName: "Physiotherapy Clinic Portal",
      analysis: state.analysis,
      brief: state.editableBrief!,
      checklist: state.checklist,
      questions: [],
      responses: {},
      decisions: state.decisionLedger,
      readiness: null,
      format: "markdown",
    });

    expect(report).toContain("Human-readable report");
    expect(report).toContain("Download Project Backup (.briefready.json)");
    expect(report).toContain("Stripe deposit payments");
    expect(report).toContain("Deposit Refund Policy");

    const briefDocx = await generateBriefDocxBlob({
      projectType: state.analysis.project_type,
      mode: "sample_demo",
      brief: state.editableBrief!,
      checklist: state.checklist,
      questions: [],
      responses: {},
    });
    expect(briefDocx.size).toBeGreaterThan(500);

    const reportDocx = await generateCompleteReportDocxBlob({
      projectName: "Physiotherapy Clinic Portal",
      analysis: state.analysis,
      brief: state.editableBrief!,
      checklist: state.checklist,
      questions: [],
      responses: {},
      decisions: state.decisionLedger,
      readiness: null,
    });
    expect(reportDocx.size).toBeGreaterThan(500);
  });

  it("hardens backup and document imports against duplicate IDs, dangling links, empty/oversized inputs, Unicode, and script payloads", async () => {
    const baseState = makeSampleState("proj_harden");
    baseState.projectTitle = "Clinic Portal — 日本語 & Café <script>alert(1)</script>";
    const backup = buildProjectBackupPayload({
      projectName: baseState.projectTitle,
      state: baseState,
      cloudVersion: 1,
      isExample: false,
    });

    // Duplicate requirement ID rejected cleanly
    const dupReqBackup = structuredClone(backup);
    dupReqBackup.state.analysis.requirements.push({
      ...dupReqBackup.state.analysis.requirements[0],
    });
    const dupRes = validateProjectBackupText(JSON.stringify(dupReqBackup));
    expect(dupRes.ok).toBe(false);
    expect(dupRes.errors.join(" ")).toMatch(/Duplicate requirement ID/i);

    // Dangling link emits explicit non-blocking warning while preserving project integrity
    const danglingBackup = structuredClone(backup);
    danglingBackup.state.decisionLedger[0].linkedRequirementIds = ["REQ-999"];
    const danglingRes = validateProjectBackupText(JSON.stringify(danglingBackup));
    expect(danglingRes.ok).toBe(true);
    expect(danglingRes.warnings.join(" ")).toMatch(/REQ-999/i);
    expect(danglingRes.preview?.projectName).toContain("Café <script>alert(1)</script>");

    // Empty file rejected
    const emptyFile = new File(["   \n\t  "], "blank.txt", { type: "text/plain" });
    const emptyRes = await extractClientRequestFromFile(emptyFile);
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.error).toMatch(/No readable text/i);

    // Oversized backup rejected
    const tooBig = validateProjectBackupText(JSON.stringify(backup), {
      byteLength: 6 * 1024 * 1024,
    });
    expect(tooBig.ok).toBe(false);
    expect(tooBig.errors[0]).toMatch(/maximum allowed size/i);
  });
});
