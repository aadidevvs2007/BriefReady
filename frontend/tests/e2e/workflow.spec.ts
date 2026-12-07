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
    await expect(page.getByText(/Gemini Key Unset|Gemini Ready/i)).toBeVisible();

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

    // 7. Clarification Workspace
    await page.getByRole("link", { name: /Clarification Questions/i }).click();
    await expect(page).toHaveURL(/\/clarifications/);
    const clientRespBoxes = page.getByLabel(/Client Response/i);
    await clientRespBoxes.first().fill("Include all 7 pages in Phase 1.");
    await page
      .getByRole("button", { name: /Mark Confirmed by Client/i })
      .first()
      .click();
    await expect(page.getByText("Recorded in brief")).toBeVisible();

    // 8. Editable Project Brief & Checklist
    await page.getByRole("link", { name: /Review Project Brief/i }).click();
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
});
