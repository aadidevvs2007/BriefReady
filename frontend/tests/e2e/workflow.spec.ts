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
    await page.getByRole("link", { name: /Analyse a Project Request/i }).click();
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
});
