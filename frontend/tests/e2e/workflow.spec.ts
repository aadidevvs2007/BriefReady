import { test, expect } from "@playwright/test";

test.describe("BriefReady End-to-End Smoke Flow", () => {
  test("navigates from landing page to workspace and runs illustrative sample demo", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByText("Understand the request before building the project.")
    ).toBeVisible();

    await page.getByRole("link", { name: /Analyse a Project Request/i }).click();
    await expect(page).toHaveURL(/\/workspace/);

    await page.getByText(/1\. Vague E-Commerce Request/i).click();
    await page
      .getByRole("button", { name: /Run Illustrative Sample Demo/i })
      .click();

    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByTestId("count-confirmed")).toBeVisible();
    await expect(page.getByTestId("count-unclear")).toBeVisible();
  });
});
