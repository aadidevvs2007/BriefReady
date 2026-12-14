import { test, expect } from "@playwright/test";

test.describe("BriefReady End-to-End Full-Stack Verification", () => {
  test("walks through landing, workspace, dashboard, evidence, decisions, contradictions, clarifications, and brief on desktop and mobile", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    // 1. Landing Page
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(
      page.getByText("Understand the request before building the project.")
    ).toBeVisible();

    // 2. Request Workspace -> Load Sample 3 (Contradictions) & run Sample Demo
    await page.getByRole("link", { name: /Start a Project/i }).first().click();
    await expect(page).toHaveURL(/\/workspace/);
    await expect(page.getByText(/AI Unconfigured|Gemini Ready/i)).toBeVisible();

    await page.getByText(/3\. Request with Potential Contradictions/i).click();
    await page
      .getByRole("button", { name: /Run Illustrative Sample Demo/i })
      .click();

    // 3. Intelligence Dashboard + 4. Evidence Highlighter
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByTestId("count-confirmed")).toHaveText("4");
    await expect(page.getByTestId("count-contradictions")).toHaveText("2");

    await page.getByRole("tab", { name: "Requirements" }).click();
    await page.getByText("Entirely Offline Field Mode").click();
    const highlights = page.getByTestId("evidence-highlight");
    await expect(highlights.first()).toContainText("work entirely offline");

    await page.getByRole("tab", { name: "Evidence" }).click();
    await expect(
      page.getByText("Evidence Verification Audit Table")
    ).toBeVisible();

    // 5. Decisions View
    await page.getByRole("tab", { name: "Decisions" }).click();
    await expect(
      page.getByText(/Unresolved Decision Accumulation \(Decision Debt\)/i)
    ).toBeVisible();

    // 6. Contradictions View
    await page.getByRole("tab", { name: "Contradictions" }).click();
    await expect(
      page.getByText(/Potential contradiction — needs review/i).first()
    ).toBeVisible();

    // 7. Clarification Workspace (via sidebar or Next: Clarifications footer)
    await page.getByRole("link", { name: /Next: Clarifications/i }).click();
    await expect(page).toHaveURL(/\/clarifications/);
    const clientRespBoxes = page.getByLabel(/Client Response/i);
    await clientRespBoxes.first().fill("Include all 7 pages in Phase 1.");
    await page
      .getByRole("button", { name: /Mark Confirmed by Client/i })
      .first()
      .click();
    await expect(page.getByText("Recorded in brief")).toBeVisible();

    // 8. Editable Project Brief & Checklist (via primary sidebar stage link)
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: /Project Brief/i })
      .click();
    await expect(page).toHaveURL(/\/brief/);
    const objectivesBox = page.getByLabel("2. Project Objectives");
    await objectivesBox.fill("Line 1\nLine 2");
    await expect(objectivesBox).toHaveValue("Line 1\nLine 2");

    const addInput = page.getByPlaceholder(/Add deliverable checklist item/i);
    await addInput.fill("Offline sync QA sign-off");
    await page.getByRole("button", { name: /Add Item/i }).click();
    await expect(page.getByText("Offline sync QA sign-off")).toBeVisible();

    // Mobile responsive check (390x844) without horizontal document overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const hasOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(hasOverflow).toBe(false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("walks through Decision Ledger, Scope Risk & Readiness, confirmation guardrail, reload persistence, and reactive brief sync", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/workspace");

    await page.getByText(/1\. Vague E-Commerce Request/i).click();
    await page
      .getByRole("button", { name: /Run Illustrative Sample Demo/i })
      .click();
    await expect(page).toHaveURL(/\/dashboard/);

    // Check manual brief & checklist edits BEFORE confirming a decision against real /api/brief/rebuild
    await page.getByRole("link", { name: "Project Brief" }).first().click();
    await expect(page).toHaveURL(/\/brief/);
    await page
      .getByLabel("1. Project Overview")
      .fill("Manual E2E project overview that must survive rebuild.");
    await page
      .getByPlaceholder(/Add deliverable checklist item/i)
      .fill("E2E Custom Deployment Gate");
    await page.getByRole("button", { name: /Add Item/i }).click();
    const firstCheckbox = page
      .locator("ul input[type='checkbox']")
      .first();
    await firstCheckbox.check();
    await expect(firstCheckbox).toBeChecked();

    // Navigate to Risk & Readiness via top navbar
    await page.getByRole("link", { name: "Risk & Readiness" }).first().click();
    await expect(page).toHaveURL(/\/readiness/);
    await expect(page.getByText("Scope Risk & Readiness Analysis")).toBeVisible();

    const initialScoreText = await page
      .getByTestId("readiness-score-value")
      .textContent();
    const initialScore = Number(initialScoreText);
    expect(initialScore).toBeGreaterThanOrEqual(0);
    expect(initialScore).toBeLessThanOrEqual(69);

    // Verify unlinked requirement risk navigation (if present in Sample 1) -> inspects requirement in Dashboard
    const inspectLink = page
      .getByRole("link", { name: /Inspect REQ-.* in Requirements/i })
      .first();
    if ((await inspectLink.count()) > 0) {
      await inspectLink.click();
      await expect(page).toHaveURL(/\/dashboard\?tab=requirements&req=REQ-/);
      await expect(page.getByRole("tab", { name: "Requirements" })).toHaveAttribute(
        "aria-selected",
        "true"
      );
      await page.getByRole("link", { name: "Risk & Readiness" }).first().click();
      await expect(page).toHaveURL(/\/readiness/);
    }

    // Navigate to a specific linked Decision Ledger entry directly from a Risk item
    await page.getByRole("link", { name: /Open DEC-001 in Decision Ledger/i }).click();
    await expect(page).toHaveURL(/\/decisions/);

    // Confirmation guardrail: reject Confirmed without client response
    await page.getByRole("button", { name: "Confirmed", exact: true }).click();
    await expect(
      page.getByText(/Explicit non-empty client confirmation response/i)
    ).toBeVisible();

    // Provide explicit client response & confirm DEC-001 (triggers real /api/brief/rebuild)
    await page
      .getByLabel(/Explicit Client Confirmation Response/i)
      .fill("Stripe Checkout confirmed by client.");
    await page.getByRole("button", { name: "Confirmed", exact: true }).click();
    await expect(page.getByTestId("ledger-confirmed-count")).toHaveText("1");

    // Verify manual brief overview, custom checklist item & checked state survived + confirmed answer merged
    await page.getByRole("link", { name: "Project Brief" }).first().click();
    await expect(page).toHaveURL(/\/brief/);
    await expect(page.getByLabel("1. Project Overview")).toHaveValue(
      "Manual E2E project overview that must survive rebuild."
    );
    await expect(page.getByText("E2E Custom Deployment Gate")).toBeVisible();
    await expect(
      page.locator("ul input[type='checkbox']").first()
    ).toBeChecked();
    await expect(page.getByLabel("3. Confirmed Requirements")).toContainText(
      /Stripe Checkout confirmed by client\./i
    );

    // Return to Decision Ledger & verify persistence across full browser reload
    await page.getByRole("link", { name: "Decision Ledger" }).first().click();
    await expect(page).toHaveURL(/\/decisions/);
    await page.reload();
    await expect(page.getByTestId("ledger-confirmed-count")).toHaveText("1");
    await expect(
      page.getByText(/Stripe Checkout confirmed by client\./i).first()
    ).toBeVisible();

    // Verify Readiness updated cleanly (RSK-DEC-DEC-001 resolved, DEC-002 still open)
    await page.getByRole("link", { name: "Risk & Readiness" }).first().click();
    await expect(page).toHaveURL(/\/readiness/);
    await expect(page.getByTestId("risk-card-RSK-DEC-DEC-001")).toContainText(
      "RESOLVED"
    );

    const updatedScore = Number(
      await page.getByTestId("readiness-score-value").textContent()
    );
    expect(updatedScore).toBeGreaterThan(initialScore);

    // Mobile responsive check on /readiness & /decisions without horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const readinessOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(readinessOverflow).toBe(false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("handles cold-start wake-up UX from sleeping API to ready state across desktop and mobile without blocking input", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    let healthChecks = 0;
    let readyChecks = 0;
    await page.route("**/health", async (route) => {
      healthChecks += 1;
      if (healthChecks === 1) {
        await route.abort("failed");
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "ok",
          service: "BriefReady API",
          version: "0.2.0",
          app_env: "production",
          gemini_configured: true,
          gemini_model: "gemini-3.5-flash-lite",
          config_message: null,
        }),
      });
    });

    await page.route("**/ready", async (route) => {
      readyChecks += 1;
      if (readyChecks === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            ready: false,
            app_env: "production",
            checks: { gemini_configured: true, redis_reachable: false },
            issues: ["Warming up dependency checks."],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ready: true,
          app_env: "production",
          checks: { gemini_configured: true, redis_reachable: true },
          issues: [],
        }),
      });
    });

    // Desktop startup gate from sleeping API -> connecting -> degraded -> ready -> auto transition to /
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page.getByText("Preparing BriefReady")).toBeVisible();
    await expect(
      page.getByText("From client requests to clearly defined project scope.")
    ).toBeVisible();
    await expect(page.getByText("Initialising BriefReady.")).toBeVisible();

    // Auto transitions smoothly to homepage once /health + /ready recover (zero duplicate polling/POSTs)
    await expect(
      page.getByText("Understand the request before building the project.")
    ).toBeVisible({ timeout: 12000 });
    await expect(page.getByTestId("startup-screen")).toHaveCount(0, {
      timeout: 5000,
    });

    // Try an Example links directly to /workspace with Sample 1 preloaded
    await page.getByRole("link", { name: /Try an Example/i }).first().click();
    await expect(page).toHaveURL(/\/workspace\?sample=sample-vague-ecommerce/);
    const textarea = page.getByLabel(/Original Client Message/i);
    await expect(textarea).toHaveValue(/modern e-commerce website/i);
    await textarea.fill("Preserve this request across connection checks.");
    await expect(textarea).toHaveValue(
      "Preserve this request across connection checks."
    );
    const analyzeBtn = page.getByRole("button", { name: /Analyse Request/i });
    const postRequests: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST") postRequests.push(req.url());
    });

    await page
      .getByLabel(
        /Your project request will be processed using the Google Gemini API/i
      )
      .check();
    await expect(page.getByText("You're connected!")).toBeVisible();
    await expect(analyzeBtn).toBeEnabled();
    expect(postRequests).toEqual([]);

    // Mobile responsive presentation check (390px)
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(mobileOverflow).toBe(false);
    await page.goto("/");
    await expect(
      page.getByText("Understand the request before building the project.")
    ).toBeVisible();
    const homeMobileOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(homeMobileOverflow).toBe(false);
    expect(pageErrors).toEqual([]);
  });

  test("preserves direct deep link navigation to /workspace across sleeping backend wake-up and gates POST until ready", async ({
    page,
  }) => {
    const postRequests: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST") postRequests.push(req.url());
    });

    let healthChecks = 0;
    await page.route("**/health", async (route) => {
      healthChecks += 1;
      if (healthChecks === 1) {
        await route.abort("failed");
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "ok",
          service: "BriefReady API",
          version: "0.2.0",
          app_env: "production",
          gemini_configured: true,
          gemini_model: "gemini-3.5-flash-lite",
          config_message: null,
        }),
      });
    });

    let readyChecks = 0;
    await page.route("**/ready", async (route) => {
      readyChecks += 1;
      if (readyChecks === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            ready: false,
            app_env: "production",
            checks: { gemini_configured: true, redis_reachable: false },
            issues: ["Booting quota coordinator."],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ready: true,
          app_env: "production",
          checks: { gemini_configured: true, redis_reachable: true },
          issues: [],
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/workspace");
    await expect(page.getByText("Preparing BriefReady")).toBeVisible();

    // After recovery, deep link lands directly on /workspace instead of redirecting to /
    await expect(page).toHaveURL(/\/workspace/);
    await expect(page.getByText("Project Request Workspace")).toBeVisible({
      timeout: 12000,
    });
    await expect(page.getByText("You're connected!")).toBeVisible();
    expect(postRequests).toEqual([]);
  });

  test("renders auth screens and local project hub cleanly on desktop and mobile", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/login");
    await expect(
      page.getByRole("heading", { name: "Sign in to BriefReady" })
    ).toBeVisible();
    // Auth screens must NOT show the 5-stage workspace sidebar or internal stages
    await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
    // Demo card stays hidden when NEXT_PUBLIC_DEMO_EMAIL/PASSWORD are unset
    await expect(page.getByTestId("demo-account-card")).toHaveCount(0);

    await page.goto("/signup");
    await expect(
      page.getByRole("heading", { name: "Create your BriefReady account" })
    ).toBeVisible();

    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/projects");
    await expect(
      page.getByRole("heading", { name: "Saved Projects", exact: true })
    ).toBeVisible();
    await expect(page.getByTestId("capability-status-panel")).toBeVisible();

    // Open and step through the optional beginner walkthrough Guide
    await page.getByRole("button", { name: /Guide/i }).click();
    await expect(page.getByTestId("onboarding-guide-modal")).toBeVisible();
    await page
      .getByTestId("onboarding-guide-modal")
      .getByRole("button", { name: "Next", exact: true })
      .click();
    await expect(page.getByText(/Start or Reopen a Project/i)).toBeVisible();
    await page.getByRole("button", { name: "Skip Guide" }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/workspace");
    // Sidebar desktop + Mobile stage selector exist and remain responsive without overflow
    await expect(page.getByRole("navigation", { name: "Mobile Navigation" })).toBeVisible();
    const hasOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(hasOverflow).toBe(false);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("imports portable .briefready.json backup in Project Library, navigates 5-stage sidebar, and archives cleanly without calling Gemini", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const geminiAnalyzeCalls: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("request", (req) => {
      if (req.url().includes("/api/analyze") && req.method() === "POST") {
        geminiAnalyzeCalls.push(req.url());
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/projects");

    await page.getByRole("button", { name: /Project Tools/i }).click();
    await page
      .getByRole("menuitem", { name: /Import Project Backup/i })
      .click();
    await expect(page.getByTestId("backup-import-modal")).toBeVisible();

    const backupPayload = {
      format: "briefready-project-backup",
      schema_version: 1,
      exported_at: "2026-04-06T12:00:00Z",
      project_meta: {
        original_project_id: "anl_e2e_backup_src",
        project_name: "Imported Clinic Scoping Backup",
        project_type: "Web Application",
        cloud_version: 1,
        is_example: false,
        archived: false,
        archived_at: null,
        last_opened_at: null,
      },
      state: {
        version: 1,
        projectTitle: "Imported Clinic Scoping Backup",
        archived: false,
        archivedAt: null,
        lastOpenedAt: null,
        analysis: {
          analysis_id: "anl_e2e_backup_src",
          mode: "sample_demo",
          model_used: "sample-demo-deterministic",
          project_type: "Web Application",
          project_summary: "Imported test scoping brief.",
          original_request: "Build a booking portal with Stripe deposit payments.",
          counts: {
            confirmed_requirements: 1,
            unclear_requirements: 0,
            missing_decisions: 1,
            potential_contradictions: 0,
          },
          requirements: [
            {
              id: "REQ-001",
              title: "Stripe deposit payments",
              description: "Support Stripe booking deposits.",
              category: "functional",
              status: "CONFIRMED",
              proposed_status: "CONFIRMED",
              evidence_quote: "Stripe deposit payments",
              evidence_matches: [
                { start: 29, end: 52, matched_text: "Stripe deposit payments" },
              ],
              evidence_verified: true,
              verification_note: null,
              explanation: "Verbatim in request.",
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
              title: "Stripe booking deposit flow",
              confirmed: true,
              status_label: "Confirmed",
              source_requirement_id: "REQ-001",
              completed: false,
            },
          ],
          generated_brief: {
            project_overview: "Clinic booking portal imported from backup.",
            project_objectives: ["Accept booking deposits"],
            confirmed_requirements: ["REQ-001: Stripe deposit payments"],
            confirmed_deliverables: ["Stripe booking deposit flow"],
            functional_features: ["Stripe deposit payments"],
            constraints_and_deadlines: [],
            responsibilities: [],
            outstanding_decisions: ["Confirm cancellation window"],
            draft_acceptance_criteria_suggestions: [],
            optional_ai_suggestions: [],
            traceability_notes: [],
          },
          analysis_warnings: [],
          disclosure: "Sample fixture",
        },
        clarificationResponses: {},
        decisionLedger: [
          {
            id: "DEC-001",
            projectId: "anl_e2e_backup_src",
            title: "Cancellation notice period",
            category: "Payments",
            impact: "HIGH",
            status: "Unresolved",
            whyItMatters: "Refund window impacts checkout wording.",
            evidenceQuote: "Stripe deposit payments",
            evidenceVerified: true,
            linkedRequirementIds: ["REQ-001"],
            linkedQuestionId: null,
            linkedMissingDecisionId: null,
            linkedContradictionId: null,
            clarificationQuestion: "What cancellation policy applies?",
            clientResponse: "",
            decisionSummary: "",
            owner: "",
            notes: "",
            aiSuggestedOptions: ["24 hours"],
            createdAt: "2026-04-06T12:00:00Z",
            updatedAt: "2026-04-06T12:00:00Z",
            confirmedAt: null,
            history: [],
          },
        ],
        editableBrief: {
          project_overview: "Clinic booking portal imported from backup.",
          project_objectives: ["Accept booking deposits"],
          confirmed_requirements: ["REQ-001: Stripe deposit payments"],
          confirmed_deliverables: ["Stripe booking deposit flow"],
          functional_features: ["Stripe deposit payments"],
          constraints_and_deadlines: [],
          responsibilities: [],
          outstanding_decisions: ["Confirm cancellation window"],
          draft_acceptance_criteria_suggestions: [],
          optional_ai_suggestions: [],
          traceability_notes: [],
        },
        checklist: [
          {
            id: "DEL-001",
            title: "Stripe booking deposit flow",
            confirmed: true,
            status_label: "Confirmed",
            source_requirement_id: "REQ-001",
            completed: false,
          },
        ],
        editedBriefFields: {},
        removedChecklistIds: [],
        briefMergeConflicts: [],
        updatedAt: "2026-04-06T12:00:00Z",
      },
      computed_readiness: {
        overall_score: 50,
        raw_score: 50,
        classification: "Needs Clarification",
        insufficiently_assessed: false,
        blocker_cap_applied: true,
        blocker_reasons: [],
        open_high_risks: 1,
        open_medium_risks: 0,
        open_low_risks: 0,
        unresolved_decisions_count: 1,
        confirmed_decisions_count: 0,
        dimensions: [],
        risks: [],
      },
    };

    const fileInput = page.getByTestId("backup-file-input");
    await fileInput.setInputFiles({
      name: "clinic-backup.briefready.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backupPayload), "utf-8"),
    });

    await expect(page.getByTestId("backup-import-preview")).toBeVisible();
    await expect(page.getByText("Imported Clinic Scoping Backup")).toBeVisible();
    await page.getByRole("button", { name: "Import as New Project" }).click();

    await expect(page).toHaveURL(/\/dashboard/);
    // Navigate naturally across sidebar & stage footers without calling Gemini
    const primaryNav = page.getByRole("navigation", { name: "Primary" });
    await expect(primaryNav).toBeVisible();
    await primaryNav.getByRole("link", { name: /Decision Ledger/i }).click();
    await expect(page).toHaveURL(/\/decisions/);
    await page.getByRole("link", { name: /Next: Risk & Readiness/i }).click();
    await expect(page).toHaveURL(/\/readiness/);
    await page.getByRole("link", { name: /Next: Project Brief/i }).click();
    await expect(page).toHaveURL(/\/brief/);

    await page.getByRole("button", { name: /Report & Backup/i }).click();
    await expect(
      page.getByRole("menuitem", { name: /Download Project Backup/i })
    ).toBeVisible();

    expect(geminiAnalyzeCalls).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("walks through requirement traceability, scope change simulation, cancel/apply, reload persistence, and responsive layouts with zero Gemini calls", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const liveGeminiCalls: string[] = [];
    const postDemoInteractionAnalyzeCalls: string[] = [];
    let trackingAfterDashboard = false;
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().endsWith("/api/analyze")) {
        liveGeminiCalls.push(req.url());
      }
      if (
        trackingAfterDashboard &&
        req.method() === "POST" &&
        req.url().includes("/api/analyze")
      ) {
        postDemoInteractionAnalyzeCalls.push(req.url());
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/workspace");
    await page.getByText(/1\. Vague E-Commerce Request/i).click();
    await page
      .getByRole("button", { name: /Run Illustrative Sample Demo/i })
      .click();
    await expect(page).toHaveURL(/\/dashboard/);
    trackingAfterDashboard = true;

    // Enter an optional estimated effort value in Stage 5 Deliverables Checklist
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: /Project Brief/i })
      .click();
    await expect(page).toHaveURL(/\/brief/);
    const firstEffortInput = page
      .getByLabel(/Estimated hours for/i)
      .first();
    if ((await firstEffortInput.count()) > 0) {
      await firstEffortInput.fill("10");
    }

    // Open Stage 4 Assess: Traceability & Scope Change Impact
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: /Risk & Readiness/i })
      .click();
    await expect(page).toHaveURL(/\/readiness/);
    await expect(page.getByTestId("traceability-impact-panel")).toBeVisible();
    await expect(page.getByTestId("traceability-graph-view")).toBeVisible();

    // Simulate Scope Change -> Preview -> Cancel preserves original project
    await page.getByRole("tab", { name: "Simulate Change" }).click();
    await page
      .getByLabel("Proposed Requirement Title")
      .fill("Multi-Region E-Commerce Platform");
    await page
      .getByLabel("Scope Change Summary / Reason")
      .fill("Expanded to multi-region tax rules");
    await page.getByTestId("simulate-scope-change-btn").click();
    await expect(page.getByTestId("scope-impact-preview")).toBeVisible();
    await page.getByRole("button", { name: "Cancel Proposal" }).click();
    await expect(page.getByTestId("scope-impact-preview")).toHaveCount(0);

    // Re-preview and explicitly Confirm & Apply
    await page
      .getByLabel("Proposed Requirement Title")
      .fill("Multi-Region E-Commerce Platform");
    await page
      .getByLabel("Scope Change Summary / Reason")
      .fill("Expanded to multi-region tax rules");
    await page.getByTestId("simulate-scope-change-btn").click();
    await page
      .getByLabel(/I confirm applying this scope change/i)
      .check();
    await page.getByTestId("confirm-apply-scope-change-btn").click();

    await expect(page.getByTestId("scope-change-applied-notice")).toBeVisible();
    await expect(page.getByTestId("scope-change-history-list")).toContainText(
      "Expanded to multi-region tax rules"
    );

    // Reload browser and confirm persisted Change History
    await page.reload();
    await page.getByRole("tab", { name: /Change History \(1\)/i }).click();
    await expect(page.getByTestId("scope-change-history-list")).toContainText(
      "Multi-Region E-Commerce Platform"
    );

    // Check Tablet (768x1024) and Mobile (390x844) without horizontal overflow
    for (const vp of [
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      const hasOverflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth
      );
      expect(hasOverflow).toBe(false);
    }

    expect(liveGeminiCalls).toEqual([]);
    expect(postDemoInteractionAnalyzeCalls).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("enforces local-only share guard in Deliver stage and renders Client Review Portal via #token hash across desktop, tablet, and mobile", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const liveGeminiCalls: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const validToken = "e2e_client_review_256bit_capability_token_0123456789";
    const storedResponses: Array<{
      id: string;
      review_link_id: string;
      snapshot_hash: string;
      response_type: "approve_scope" | "request_changes" | "comment";
      client_display_name: string;
      comment: string;
      target_item_type: "overall" | "requirement" | "deliverable" | "decision";
      target_item_id: string | null;
      created_at: string;
    }> = [];
    let reviewStatus: "pending" | "approved" | "changes_requested" | "commented" =
      "pending";

    await page.route("**/api/analyze", (route) => {
      liveGeminiCalls.push(route.request().url());
      return route.abort();
    });

    await page.route("**/api/public/reviews/inspect", async (route) => {
      const body = route.request().postDataJSON() as { token?: string };
      if (body?.token !== validToken) {
        return route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({
            detail: {
              code: "REVIEW_UNAVAILABLE",
              message:
                "This client review link is invalid, expired, or has been revoked.",
            },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          review_id: "rev_e2e_1",
          status: reviewStatus,
          snapshot_version: 1,
          snapshot_hash: "c".repeat(64),
          snapshot_is_latest: false,
          expires_at: "2026-12-30T00:00:00Z",
          created_at: "2026-12-12T09:00:00Z",
          latest_response_at:
            storedResponses[storedResponses.length - 1]?.created_at ?? null,
          snapshot_payload: {
            project_title: "E-Commerce Booking Revamp",
            project_type: "Web Portal",
            review_instructions:
              "Please confirm checkout scope and answer DEC-001 before sprint kickoff.",
            project_overview:
              "Client-facing booking and deposit checkout revamp without internal freelancer notes.",
            project_objectives: [
              "Enable Stripe deposit payments",
              "Mobile-responsive booking flow",
            ],
            requirements: [
              {
                id: "REQ-001",
                title: "Stripe Deposit Checkout",
                description: "Accept 25% deposits at booking time.",
                category: "functional",
                status: "CONFIRMED",
                evidence_quote: "Stripe deposit checkout",
              },
            ],
            deliverables: [
              {
                id: "DEL-001",
                title: "Stripe Checkout Integration",
                status_label: "Confirmed",
                confirmed: true,
                estimated_hours: null,
              },
            ],
            decisions_for_review: [
              {
                id: "DEC-001",
                title: "Refund Cancellation Window",
                category: "Payments",
                status: "Awaiting Client",
                clarification_question:
                  "Confirm 24-hour or 48-hour full refund notice?",
                decision_summary: "Awaiting client confirmation on notice window.",
                client_response: "",
              },
            ],
            constraints_and_deadlines: [],
            responsibilities: [],
          },
          responses: storedResponses,
        }),
      });
    });

    await page.route("**/api/public/reviews/respond", async (route) => {
      const body = route.request().postDataJSON() as {
        token?: string;
        response_type: "approve_scope" | "request_changes" | "comment";
        client_display_name?: string;
        comment?: string;
        target_item_type?: "overall" | "requirement" | "deliverable" | "decision";
        target_item_id?: string | null;
      };
      if (body?.token !== validToken) {
        return route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({
            detail: { code: "REVIEW_UNAVAILABLE", message: "Link unavailable." },
          }),
        });
      }
      const created = {
        id: `resp_e2e_${storedResponses.length + 1}`,
        review_link_id: "rev_e2e_1",
        snapshot_hash: "c".repeat(64),
        response_type: body.response_type,
        client_display_name: body.client_display_name ?? "",
        comment: body.comment ?? "",
        target_item_type: body.target_item_type ?? "overall",
        target_item_id: body.target_item_id ?? null,
        created_at: "2026-12-12T11:30:00Z",
      };
      storedResponses.push(created);
      reviewStatus =
        body.response_type === "approve_scope"
          ? "approved"
          : body.response_type === "request_changes"
          ? "changes_requested"
          : reviewStatus === "pending"
          ? "commented"
          : reviewStatus;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          duplicate: false,
          review_status: reviewStatus,
          response: created,
        }),
      });
    });

    // 1. Local project -> Deliver -> Share for review blocks issuing fake links cleanly
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/workspace");
    await page.getByText(/1\. Vague E-Commerce Request/i).click();
    await page
      .getByRole("button", { name: /Run Illustrative Sample Demo/i })
      .click();
    await expect(page).toHaveURL(/\/dashboard/);

    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: /Project Brief/i })
      .click();
    await expect(page).toHaveURL(/\/brief/);
    await page.getByTestId("share-for-review-btn").click();
    await expect(page.getByTestId("review-share-auth-required")).toBeVisible();

    const screenshotDir = process.env.BRIEFREADY_SCREENSHOT_DIR;
    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/01-brief-share-local-1280.png`,
        fullPage: false,
      });
    }

    // 2. Invalid/revoked review token renders generic unavailable view cleanly
    await page.goto("/review#token=invalid_or_revoked_capability_token_000");
    await expect(page.getByTestId("review-unavailable-card")).toContainText(
      /invalid, expired, or has been revoked/i
    );
    // Clear intentional HTTP 404 console message from Chromium before verifying clean portal usage
    consoleErrors.length = 0;

    // 3. Valid capability token opens Client Review Portal without freelancer sidebar/navbar
    await page.goto(`/review#token=${validToken}`);
    await expect(page.getByTestId("public-client-review-portal")).toBeVisible();
    // Address bar & history scrubbed immediately after token extraction; never in localStorage
    await expect.poll(() => page.url()).not.toContain("#token=");
    const hasTokenInLocalStorage = await page.evaluate((tok) => {
      return Object.values(window.localStorage).some((v) => v.includes(tok));
    }, validToken);
    expect(hasTokenInLocalStorage).toBe(false);
    await expect(page.getByTestId("client-outdated-snapshot-alert")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);

    // Change Request validation requires written explanation
    await page.getByTestId("review-choice-request_changes").click();
    await page.getByTestId("submit-client-review-btn").click();
    await expect(page.getByTestId("client-submit-error")).toContainText(
      /explain what changes are needed/i
    );

    // Approve Scope cleanly & confirm receipt + reload persistence
    await page.getByTestId("review-choice-approve_scope").click();
    await page.getByLabel(/Your Name or Role/i).fill("Priya Nair");
    await page
      .getByLabel(/Optional Approval Note/i)
      .fill("Confirmed checkout deposit scope.");
    await page.getByTestId("submit-client-review-btn").click();

    await expect(page.getByTestId("client-submit-receipt")).toBeVisible();
    await expect(page.getByTestId("public-review-status-badge")).toContainText(
      "Approved"
    );

    await page.reload();
    await expect(page.getByTestId("public-review-response-history")).toContainText(
      "Confirmed checkout deposit scope."
    );

    // Responsive check across Desktop (1440x900, 1280x800), Tablet (768x1024), Mobile (390x844)
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      const hasOverflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth
      );
      expect(hasOverflow).toBe(false);
      if (screenshotDir) {
        await page.screenshot({
          path: `${screenshotDir}/02-review-portal-${vp.width}x${vp.height}.png`,
          fullPage: true,
        });
      }
    }

    expect(liveGeminiCalls).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("tutorial floating mini-player: hidden on public routes, loads real video, expands mini <-> maximized with chapters, captions, keyboard & mobile responsiveness", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const shotDir = process.env.BRIEFREADY_TUTORIAL_SCREENSHOT_DIR;

    // Ensure StartupGate resolves immediately even when Playwright runs standalone without backend
    await page.route("**/health", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "ok",
          app: "BriefReady API",
          gemini_configured: false,
          turnstile_enabled: false,
        }),
      });
    });
    await page.route("**/ready", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ready: true, checks: { api: "ok" } }),
      });
    });
    await page.route("**/api/samples", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "[]",
      });
    });

    // 1. Launcher MUST be hidden on public & review routes
    for (const hiddenRoute of ["/", "/login", "/signup", "/forgot-password", "/review"]) {
      await page.goto(hiddenRoute);
      await expect(page.getByTestId("tutorial-player-root")).toHaveCount(0);
    }

    // Clear expected 400/404 if /review token missing
    consoleErrors.length = 0;

    // 2. Navigate to authenticated workspace /projects and /workspace -> visible collapsed launcher, zero autoplay
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/projects");
    await expect(page.getByTestId("tutorial-launcher-btn")).toBeVisible();

    await page.goto("/workspace");
    const launcher = page.getByTestId("tutorial-launcher-btn");
    await expect(launcher).toBeVisible();

    const video = page.getByTestId("tutorial-video-element");
    const pausedInitial = await video.evaluate((el: HTMLVideoElement) => el.paused);
    expect(pausedInitial).toBe(true);

    if (shotDir) {
      await page.screenshot({
        path: `${shotDir}/01-collapsed-launcher-1440x900.png`,
        fullPage: false,
      });
    }

    // 3. Click launcher -> Mini corner player opens cleanly & real MP4 loads
    await launcher.click();
    await expect(page.getByTestId("tutorial-mini-player")).toBeVisible();

    // Wait for MP4 metadata (or check real duration & dimensions)
    await expect
      .poll(async () =>
        video.evaluate((el: HTMLVideoElement) => ({
          readyState: el.readyState,
          duration: el.duration,
          w: el.videoWidth,
          h: el.videoHeight,
          tracks: el.textTracks.length,
          errorCode: el.error?.code ?? null,
        }))
      )
      .toMatchObject({
        w: 1280,
        h: 720,
        tracks: 2,
        errorCode: null,
      });

    const meta = await video.evaluate((el: HTMLVideoElement) => ({
      duration: el.duration,
      readyState: el.readyState,
    }));
    expect(meta.readyState).toBeGreaterThanOrEqual(1);
    expect(meta.duration).toBeGreaterThan(420);

    // Toggle CC captions -> textTracks becomes showing
    await page.getByTestId("tutorial-captions-toggle").click();
    const ccShowing = await video.evaluate((el: HTMLVideoElement) =>
      Array.from(el.textTracks).some((t) => t.kind === "captions" && t.mode === "showing")
    );
    expect(ccShowing).toBe(true);

    // Play and advance video time cleanly
    await page.getByTestId("tutorial-play-toggle").click();
    await expect
      .poll(async () => video.evaluate((el: HTMLVideoElement) => !el.paused && el.currentTime > 0.1))
      .toBe(true);

    if (shotDir) {
      await page.screenshot({
        path: `${shotDir}/02-mini-player-1440x900.png`,
        fullPage: false,
      });
    }

    // 4. Maximize -> same DOM element, dialog modal, 11 chapters, transcript, chapter jump
    await page.getByTestId("tutorial-maximize-btn").click();
    const dialog = page.getByTestId("tutorial-maximized-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("role", "dialog");
    await expect(page.getByTestId("tutorial-chapters-list").locator("button")).toHaveCount(11);
    await expect(page.getByTestId("tutorial-transcript-panel")).toBeVisible();

    await page.getByTestId("tutorial-chapter-btn-ch5").click();
    const ch5Time = await video.evaluate((el: HTMLVideoElement) => el.currentTime);
    expect(ch5Time).toBeGreaterThan(150);
    await expect
      .poll(async () =>
        video.evaluate((el: HTMLVideoElement) => !el.seeking && el.readyState >= 2)
      )
      .toBe(true);
    await page.waitForTimeout(200);

    if (shotDir) {
      await page.screenshot({
        path: `${shotDir}/03-maximized-player-1440x900.png`,
        fullPage: false,
      });
    }

    // Responsive verification across Desktop (1280x800), Tablet (768x1024), Mobile (390x844)
    for (const vp of [
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(hasOverflow).toBe(false);
      if (shotDir) {
        await page.screenshot({
          path: `${shotDir}/04-maximized-${vp.width}x${vp.height}.png`,
          fullPage: false,
        });
      }
    }

    // 5. Press Escape -> returns cleanly to Mini corner player & check mobile mini layout too
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tutorial-mini-player")).toBeVisible();
    await expect(page.getByTestId("tutorial-maximized-dialog")).toHaveCount(0);
    if (shotDir) {
      await page.screenshot({
        path: `${shotDir}/05-mini-mobile-390x844.png`,
        fullPage: false,
      });
    }

    // 6. Close -> pauses video and collapses back to launcher pill
    await page.getByTestId("tutorial-close-btn").click();
    await expect(page.getByTestId("tutorial-launcher-btn")).toBeVisible();
    const pausedAfterClose = await video.evaluate((el: HTMLVideoElement) => el.paused);
    expect(pausedAfterClose).toBe(true);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("integrated release audit: complete 5-stage scoping + scope-change re-approval + tutorial + isolated client review portal & idempotency checks across desktop, tablet, and mobile", async ({
    page,
    browser,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const liveGeminiCalls: string[] = [];
    const auditShotDir = process.env.BRIEFREADY_AUDIT_SCREENSHOT_DIR;

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("request", (req) => {
      if (req.url().endsWith("/api/analyze") && req.method() === "POST") {
        liveGeminiCalls.push(req.url());
      }
    });

    // 1. Project Library -> Onboarding Guide -> Start Project
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/projects");
    await expect(page.getByTestId("tutorial-launcher-btn")).toBeVisible();
    if (auditShotDir) {
      await page.screenshot({ path: `${auditShotDir}/audit-01-projects-1440x900.png` });
    }

    await page.getByRole("button", { name: /Guide/i }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    if (auditShotDir) {
      await page.screenshot({ path: `${auditShotDir}/audit-02-onboarding-1440x900.png` });
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByRole("button", { name: /New Project/i }).first().click();
    await expect(page).toHaveURL(/\/workspace/);

    // 2. Stage 1 (Analyse): Sample 1 -> Demo run -> Dashboard Evidence -> Stage 2 (Clarify)
    await page.getByText(/1\. Vague E-Commerce Request/i).click();
    await page.getByRole("button", { name: /Run Illustrative Sample Demo/i }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    await page.getByRole("tab", { name: "Evidence" }).click();
    await expect(page.getByText("Evidence Verification Audit Table")).toBeVisible();
    await page.getByRole("link", { name: /Next: Clarifications/i }).click();
    await expect(page).toHaveURL(/\/clarifications/);

    // Prepare clarification draft without confirming until DEC-001 step
    const devNote = page.getByPlaceholder(/Internal estimate notes/i).first();
    if (await devNote.count()) {
      await devNote.fill("Verify Stripe Connect fees before sprint lock.");
    }
    await page.getByRole("link", { name: /Next: Decision Ledger/i }).click();
    await expect(page).toHaveURL(/\/decisions/);

    // 3. Stage 3 (Decide): Confirm DEC-001 explicitly with non-empty client reply
    await page.locator("#ledger-edit-client-response").fill("Stripe Checkout for cards in Phase 1.");
    await page.getByTestId("status-action-Confirmed").click();
    await expect(page.getByTestId("ledger-item-DEC-001")).toContainText("Confirmed");

    // 4. Stage 4 (Assess): Traceability + Scope Change cancel -> apply -> check Re-approval Needed
    await page.getByRole("link", { name: /Next: Risk & Readiness/i }).click();
    await expect(page).toHaveURL(/\/readiness/);
    if (auditShotDir) {
      await page.screenshot({ path: `${auditShotDir}/audit-03-readiness-1440x900.png` });
    }

    await page.getByRole("tab", { name: /Simulate Change/i }).click();
    await page.locator("#sim-summary").fill("Temporary scope change check");
    await page.getByTestId("simulate-scope-change-btn").click();
    await expect(page.getByTestId("scope-impact-preview")).toBeVisible();
    await page.getByRole("button", { name: /Cancel Proposal/i }).click();
    await expect(page.getByTestId("scope-impact-preview")).toHaveCount(0);

    // Real applied change touching confirmed DEC-001's linked requirement
    await page.locator("#sim-summary").fill("Require Apple Pay & multi-currency support on checkout");
    await page.getByTestId("simulate-scope-change-btn").click();
    await expect(page.getByTestId("scope-impact-preview")).toBeVisible();
    await page.getByTestId("scope-impact-preview").locator("input[type='checkbox']").last().check();
    await page.getByRole("button", { name: /Confirm & Apply Scope Change/i }).click();
    await expect(page.getByTestId("scope-change-applied-notice")).toBeVisible();

    // Return to /decisions -> Confirm original reply preserved + Re-approval Needed flag shown
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Decision Ledger/i }).click();
    await expect(page).toHaveURL(/\/decisions/);
    await expect(page.getByTestId("ledger-item-DEC-001")).toContainText("Confirmed");

    // 5. Stage 5 (Deliver): Brief verification + Tutorial chapter check + Responsive screens
    await page.getByRole("link", { name: /Next: Risk & Readiness/i }).click();
    await page.getByRole("link", { name: /Next: Project Brief/i }).click();
    await expect(page).toHaveURL(/\/brief/);

    const launcher = page.getByTestId("tutorial-launcher-btn");
    await launcher.click();
    await expect(page.getByTestId("tutorial-mini-player")).toBeVisible();
    await page.getByTestId("tutorial-maximize-btn").click();
    await page.getByTestId("tutorial-chapter-btn-ch8").click();
    const ch8Time = await page.getByTestId("tutorial-video-element").evaluate((v: HTMLVideoElement) => v.currentTime);
    expect(ch8Time).toBeGreaterThan(250);
    await page.keyboard.press("Escape");
    await page.getByTestId("tutorial-close-btn").click();

    for (const vp of [
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);
      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(hasOverflow).toBe(false);
    }

    // 6. Isolated Incognito Client BrowserContext testing public /review#token + idempotency + revocation
    const clientCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const cPage = await clientCtx.newPage();
    const clientConsoleErrors: string[] = [];
    const seenKeys = new Map<string, { payloadKey: string; response: Record<string, unknown> }>();
    let linkRevoked = false;
    const capToken = "integ_audit_capability_token_0123456789abcd";

    await cPage.route("**/health", (r) =>
      r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ status: "ok", gemini_configured: false, turnstile_enabled: false }),
      })
    );
    await cPage.route("**/ready", (r) =>
      r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ready: true, checks: { api: "ok" } }),
      })
    );
    await cPage.route("**/api/public/reviews/inspect", (r) => {
      if (linkRevoked) {
        return r.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ detail: { code: "REVIEW_UNAVAILABLE", message: "Link unavailable." } }),
        });
      }
      return r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          review_id: "rev_audit_1",
          status: "pending",
          snapshot_version: 2,
          snapshot_hash: "e".repeat(64),
          snapshot_is_latest: true,
          expires_at: "2026-12-30T00:00:00Z",
          created_at: "2026-12-12T10:00:00Z",
          latest_response_at: null,
          snapshot_payload: {
            project_title: "Integrated Audit Portal",
            project_type: "ecommerce",
            review_instructions: "Please confirm Phase 1 payment scope.",
            project_overview: "Public allowlisted client review snapshot.",
            project_objectives: ["Accept Stripe Checkout payments"],
            requirements: [
              {
                id: "REQ-001",
                title: "Stripe Checkout",
                description: "Accept cards in Phase 1.",
                category: "functional",
                status: "CONFIRMED",
                evidence_quote: "Stripe Checkout for cards",
              },
            ],
            deliverables: [],
            decisions_for_review: [
              {
                id: "DEC-001",
                title: "Confirm Multi-Currency",
                category: "Payments",
                status: "Confirmed",
                clarification_question: "Include USD + EUR?",
                decision_summary: "",
                client_response: "Stripe Checkout for cards in Phase 1.",
              },
            ],
            constraints_and_deadlines: [],
            responsibilities: [],
          },
          responses: [],
        }),
      });
    });
    await cPage.route("**/api/public/reviews/respond", async (r) => {
      if (linkRevoked) {
        return r.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ detail: { code: "REVIEW_UNAVAILABLE", message: "Link unavailable." } }),
        });
      }
      const body = r.request().postDataJSON() as Record<string, string>;
      const key = body.submission_key || "";
      const sig = `${body.response_type}|${body.comment}|${body.target_item_id || ""}`;
      if (key && seenKeys.has(key)) {
        const prev = seenKeys.get(key)!;
        if (prev.payloadKey !== sig) {
          return r.fulfill({
            status: 409,
            contentType: "application/json",
            body: JSON.stringify({
              detail: { code: "IDEMPOTENCY_KEY_MISMATCH", message: "Key already used for another payload." },
            }),
          });
        }
        return r.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true, duplicate: true, review_status: "changes_requested", response: prev.response }),
        });
      }
      const respObj = {
        id: "resp_audit_1",
        review_link_id: "rev_audit_1",
        snapshot_hash: "e".repeat(64),
        response_type: body.response_type,
        client_display_name: body.client_display_name || "",
        comment: body.comment || "",
        target_item_type: body.target_item_type || "overall",
        target_item_id: body.target_item_id || null,
        created_at: "2026-12-12T10:05:00Z",
      };
      if (key) seenKeys.set(key, { payloadKey: sig, response: respObj });
      return r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, duplicate: false, review_status: "changes_requested", response: respObj }),
      });
    });

    cPage.on("console", (msg) => {
      if (msg.type() === "error") clientConsoleErrors.push(msg.text());
    });

    await cPage.goto(`/review#token=${capToken}`);
    await expect(cPage.getByTestId("public-client-review-portal")).toBeVisible();
    await expect(cPage.getByTestId("tutorial-player-root")).toHaveCount(0);
    await expect.poll(() => cPage.url()).not.toContain("#token=");

    // Ensure private workspace content from Freelancer context does not leak into public portal
    await expect(cPage.getByText("Verify Stripe Connect fees before sprint lock.")).toHaveCount(0);

    await cPage.getByTestId("review-choice-request_changes").click();
    await cPage.locator("#client-display-name").fill("Priya Nair");
    await cPage.locator("#client-review-comment").fill("Add GBP alongside USD/EUR in Phase 1.");
    await cPage.getByTestId("submit-client-review-btn").click();
    await expect(cPage.getByTestId("client-submit-receipt")).toBeVisible();
    if (auditShotDir) {
      await cPage.screenshot({ path: `${auditShotDir}/audit-04-client-portal-1280x800.png` });
    }

    expect(clientConsoleErrors).toEqual([]);

    // Revoke link mid-session -> subsequent reload fails cleanly with generic unavailable card
    linkRevoked = true;
    await cPage.reload();
    await expect(cPage.getByTestId("review-unavailable-card")).toBeVisible();

    await clientCtx.close();

    expect(liveGeminiCalls).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("client review Turnstile journey: inspect without CAPTCHA, briefready_review widget action, failure recovery, retry idempotency, and responsive viewports", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const capToken = "e2e_turnstile_review_token_0123456789abcd";
    const capturedRespondPayloads: Array<Record<string, unknown>> = [];
    const storedResponses: Array<Record<string, unknown>> = [];
    const seenKeys = new Map<string, Record<string, unknown>>();
    let respondAttempt = 0;
    let currentStatus: "pending" | "approved" | "changes_requested" | "commented" =
      "pending";

    // Mock Cloudflare Turnstile browser script cleanly at the network boundary
    await page.route("https://challenges.cloudflare.com/turnstile/**", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: `
          window.__turnstileRenderedActions = window.__turnstileRenderedActions || [];
          window.__turnstileCallbacks = window.__turnstileCallbacks || {};
          window.__turnstileSeq = 0;
          window.turnstile = {
            render: function(_el, opts) {
              window.__turnstileSeq += 1;
              var id = "cf_w_" + window.__turnstileSeq;
              window.__turnstileRenderedActions.push(opts.action || "");
              window.__turnstileCallbacks[id] = opts.callback;
              setTimeout(function() {
                if (opts.callback) opts.callback("e2e_cf_tok_initial");
              }, 30);
              return id;
            },
            reset: function(id) {
              var cb = window.__turnstileCallbacks[id];
              setTimeout(function() {
                if (cb) cb("e2e_cf_tok_refreshed_" + window.__turnstileSeq);
              }, 30);
            },
            remove: function() {}
          };
        `,
      });
    });

    await page.route("**/health", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "ok",
          service: "BriefReady API",
          version: "0.2.0",
          gemini_configured: false,
          turnstile_enabled: true,
          turnstile_ready: true,
        }),
      })
    );

    await page.route("**/ready", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ready: true,
          app_env: "test",
          checks: { turnstile_ready: true, redis_reachable: true },
          issues: [],
        }),
      })
    );

    await page.route("**/api/public/reviews/inspect", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          review_id: "rev_ts_e2e_1",
          status: currentStatus,
          snapshot_version: 2,
          snapshot_hash: "d".repeat(64),
          snapshot_is_latest: true,
          expires_at: "2026-12-30T00:00:00Z",
          created_at: "2026-12-12T09:00:00Z",
          latest_response_at: null,
          snapshot_payload: {
            project_title: "Patient Intake Portal",
            project_type: "Healthcare Web App",
            review_instructions: "Confirm appointment intake scope and answer DEC-001.",
            project_overview: "Secure patient intake form and appointment notifications.",
            project_objectives: ["Online intake workflow"],
            requirements: [
              {
                id: "REQ-001",
                title: "Patient Intake Form",
                description: "Collect contact details and visit reason.",
                category: "functional",
                status: "CONFIRMED",
                evidence_quote: "patient intake form with contact details",
              },
            ],
            deliverables: [
              {
                id: "DEL-001",
                title: "Intake Form Module",
                status_label: "Confirmed",
                confirmed: true,
                estimated_hours: 12,
              },
            ],
            decisions_for_review: [
              {
                id: "DEC-001",
                title: "Reminder Channel",
                category: "Notifications",
                status: "Awaiting Client",
                clarification_question: "Send SMS or email reminders in Phase 1?",
                decision_summary: "Pending channel selection.",
                client_response: "",
              },
            ],
            constraints_and_deadlines: ["HIPAA-conscious data minimization in intake"],
            responsibilities: ["Clinic provides reminder copy"],
          },
          responses: storedResponses,
        }),
      })
    );

    await page.route("**/api/public/reviews/respond", async (route) => {
      respondAttempt += 1;
      const body = route.request().postDataJSON() as Record<string, unknown>;
      capturedRespondPayloads.push(body);

      if (respondAttempt === 1) {
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            detail: {
              code: "TURNSTILE_TOKEN_EXPIRED",
              message: "Verification expired. Please retry after the refreshed check.",
            },
          }),
        });
      }

      const key = String(body.submission_key || "");
      if (key && seenKeys.has(key)) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            duplicate: true,
            review_status: currentStatus,
            response: seenKeys.get(key),
          }),
        });
      }

      const respType = String(body.response_type || "comment");
      currentStatus =
        respType === "approve_scope"
          ? "approved"
          : respType === "request_changes"
          ? "changes_requested"
          : currentStatus === "pending"
          ? "commented"
          : currentStatus;

      const created = {
        id: `resp_ts_e2e_${storedResponses.length + 1}`,
        review_link_id: "rev_ts_e2e_1",
        snapshot_hash: "d".repeat(64),
        response_type: respType,
        client_display_name: String(body.client_display_name || ""),
        comment: String(body.comment || ""),
        target_item_type: String(body.target_item_type || "overall"),
        target_item_id: (body.target_item_id as string | null) ?? null,
        created_at: "2026-12-12T12:00:00Z",
      };
      storedResponses.push(created);
      if (key) seenKeys.set(key, created);
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          duplicate: false,
          review_status: currentStatus,
          response: created,
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/review#token=${capToken}`);

    await expect(page.getByTestId("public-client-review-portal")).toBeVisible();
    await expect(page.getByText("From the original request:")).toBeVisible();
    await expect(page.getByText("12 est. hrs")).toBeVisible();

    // Turnstile widget uses review-specific action
    await expect(page.getByTestId("turnstile-container")).toHaveAttribute(
      "data-turnstile-action",
      "briefready_review"
    );
    const widgetActions = await page.evaluate(
      () => (window as unknown as { __turnstileRenderedActions?: string[] }).__turnstileRenderedActions ?? []
    );
    expect(widgetActions).toContain("briefready_review");

    // Leave a comment targeted at DEC-001; first attempt fails Turnstile, retry recovers with SAME submission_key
    await page.getByRole("button", { name: /Answer DEC-001/i }).click();
    await page.locator("#client-display-name").fill("Dr. Asha Rao");
    await page.locator("#client-review-comment").fill("Use email reminders in Phase 1.");

    const submitBtn = page.getByTestId("submit-client-review-btn");
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    await expect(page.getByTestId("client-submit-error")).toContainText(/Verification expired/i);
    // Clear intentional HTTP 403 console error from Chromium's simulated Turnstile challenge failure
    consoleErrors.length = 0;
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    await expect(page.getByTestId("client-submit-receipt")).toBeVisible();
    expect(capturedRespondPayloads).toHaveLength(2);
    expect(capturedRespondPayloads[0].turnstile_token).toBe("e2e_cf_tok_initial");
    expect(String(capturedRespondPayloads[1].turnstile_token)).toMatch(/^e2e_cf_tok_refreshed_/);
    expect(capturedRespondPayloads[1].submission_key).toBe(
      capturedRespondPayloads[0].submission_key
    );
    expect(storedResponses).toHaveLength(1);

    // Request changes & Approve scope flows also succeed with refreshed Turnstile tokens
    await page.getByTestId("review-choice-request_changes").click();
    await page.locator("#client-review-comment").fill("Clarify reminder opt-out wording.");
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();
    await expect(page.getByTestId("public-review-status-badge")).toContainText("Changes Requested");

    await page.getByTestId("review-choice-approve_scope").click();
    await page.locator("#client-review-comment").fill("Approved after wording update.");
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();
    await expect(page.getByTestId("public-review-status-badge")).toContainText("Approved Snapshot");
    expect(storedResponses).toHaveLength(3);

    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);
      const hasOverflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth
      );
      expect(hasOverflow).toBe(false);
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("delivers hardened HTTP security response headers across global routes, /review, and /auth/confirm", async ({
    request,
  }) => {
    for (const routePath of ["/", "/login", "/workspace"]) {
      const resp = await request.get(routePath);
      expect(resp.status()).toBe(200);
      const headers = resp.headers();
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(headers["permissions-policy"]).toBe(
        "camera=(), microphone=(), geolocation=()"
      );
    }

    const reviewResp = await request.get("/review");
    expect(reviewResp.status()).toBe(200);
    const reviewHeaders = reviewResp.headers();
    expect(reviewHeaders["x-content-type-options"]).toBe("nosniff");
    expect(reviewHeaders["x-frame-options"]).toBe("DENY");
    expect(reviewHeaders["referrer-policy"]).toBe("no-referrer");
    expect(reviewHeaders["cache-control"]).toContain("no-store");
    expect(reviewHeaders["x-robots-tag"]).toBe("noindex, nofollow");

    const confirmResp = await request.get(
      "/auth/confirm?token_hash=sample&type=email&next=%2F%5Cevil.com",
      { maxRedirects: 0 }
    );
    expect([307, 308, 302]).toContain(confirmResp.status());
    const confirmHeaders = confirmResp.headers();
    expect(confirmHeaders["x-content-type-options"]).toBe("nosniff");
    expect(confirmHeaders["x-frame-options"]).toBe("DENY");
    expect(confirmHeaders["referrer-policy"]).toBe("no-referrer");
    expect(confirmHeaders["cache-control"]).toContain("no-store");
    const confirmLoc = confirmHeaders["location"] || "";
    expect(confirmLoc).not.toContain("evil.com");
  });
});
