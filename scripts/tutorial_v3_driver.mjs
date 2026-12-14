/**
 * Playwright Chromium UI driver for BriefReady Tutorial V3.
 *
 * Drives authentic owner & unauthenticated client browser sessions across all
 * 19 walkthrough topics against the isolated local demo stack (0 Gemini calls,
 * 0 external Supabase calls) and emits crisp 1280x720 PNG frames + cursor events.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(
  path.resolve(process.cwd(), "frontend/node_modules/@playwright/test")
);

function parseArgs() {
  const args = process.argv.slice(2);
  const out = {
    baseUrl: "http://localhost:3100",
    outDir: "",
  };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--base-url" && args[i + 1]) {
      out.baseUrl = args[++i];
    } else if (args[i] === "--out-dir" && args[i + 1]) {
      out.outDir = args[++i];
    }
  }
  if (!out.outDir) {
    throw new Error("--out-dir is required");
  }
  return out;
}

const DEMO_REQUEST =
  "Build a responsive Physiotherapy Clinic Website for Meridian Physiotherapy Clinic. " +
  "The site must show a clinic services overview, mobile-friendly navigation, online appointment booking, " +
  "online payments, and clear contact options. We need an urgent launch ASAP.";

const OWNER_EDITED_REQ005_TITLE =
  "Online Payments Preference — Razorpay (Pending Final Confirmation)";
const OWNER_EDITED_REQ005_DESC =
  "The client prefers Razorpay for online payments. Treat this as a stated preference, " +
  "not a final gateway selection. Confirm the gateway selection and merchant account " +
  "onboarding before implementation.";

const CLIENT_FEEDBACK_COMMENT =
  "Patients should be able to view available slots, select an appointment, enter their contact details, " +
  "and receive booking confirmations. Clinic staff should be able to manage appointment availability. " +
  "We prefer Razorpay for online payments. Please include these 5 website pages: Home, About, Services, " +
  "Appointment Booking, and Contact. The clinic will supply our logo and existing clinic photographs. " +
  "Also add automated monthly SMS promotional blasts.";

async function cleanDevOverlays(page) {
  await page.evaluate(() => {
    document
      .querySelectorAll("nextjs-portal, [data-nextjs-toast]")
      .forEach((el) => el.remove());
  });
}

async function centerOf(locator) {
  try {
    await locator.scrollIntoViewIfNeeded({ timeout: 3000 });
    const box = await locator.boundingBox();
    if (!box) return { x: 640, y: 360 };
    return {
      x: Math.max(24, Math.min(1256, Math.round(box.x + box.width / 2))),
      y: Math.max(24, Math.min(696, Math.round(box.y + box.height / 2))),
    };
  } catch {
    return { x: 640, y: 360 };
  }
}

async function main() {
  const { baseUrl, outDir } = parseArgs();
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const ownerCtx = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await ownerCtx.newPage();

  const scenes = {};
  let shotIndex = 0;

  async function recordShot(sceneName, locatorOrCoords, click = false, waitMs = 250) {
    await page.waitForTimeout(waitMs);
    await cleanDevOverlays(page);
    let pt = { x: 640, y: 360 };
    if (locatorOrCoords) {
      if (typeof locatorOrCoords.boundingBox === "function") {
        pt = await centerOf(locatorOrCoords);
      } else if (typeof locatorOrCoords.x === "number") {
        pt = locatorOrCoords;
      }
    }
    shotIndex += 1;
    const filename = `shot_${String(shotIndex).padStart(4, "0")}_${sceneName}.png`;
    await page.screenshot({ path: path.join(outDir, filename), fullPage: false });
    if (!scenes[sceneName]) {
      scenes[sceneName] = [];
    }
    scenes[sceneName].push({
      file: filename,
      x: pt.x,
      y: pt.y,
      click,
    });
  }

  // Warm routes smoothly to clear Next.js dev initial compile overlays
  for (const r of ["/", "/login", "/workspace", "/projects"]) {
    await page.goto(`${baseUrl}${r}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(400);
  }

  // === CHAPTER 1: Introduction & Project Creation ===
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await cleanDevOverlays(page);
  const startLink = page.getByRole("link", { name: /Sign In|Get Started|Launch/i }).first();
  await recordShot("intro_landing", startLink, false, 350);
  await page.evaluate(() => window.scrollTo({ top: 360, behavior: "instant" }));
  await recordShot("intro_landing", { x: 640, y: 380 }, false, 300);

  // Navigate to /login & Demo Quick Sign-In
  await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
  const demoBtn = page.getByRole("button", { name: /Sign In to Demo Account/i });
  await demoBtn.waitFor({ state: "visible", timeout: 15000 });
  await recordShot("login_projects", demoBtn, true, 300);
  await demoBtn.click();
  await page.waitForURL("**/projects", { timeout: 15000 });
  await page.waitForTimeout(450);
  const newProjBtn = page.getByRole("button", { name: /New Project/i }).first();
  await recordShot("login_projects", newProjBtn, true, 350);

  // Create project request on /workspace
  await newProjBtn.click();
  await page.waitForURL("**/workspace", { timeout: 15000 });
  await page.waitForTimeout(400);
  const reqTextarea = page.locator("textarea").first();
  await reqTextarea.fill(DEMO_REQUEST);
  await recordShot("workspace_create", reqTextarea, false, 300);
  const ackCheckbox = page.locator("#privacy-ack-checkbox");
  await ackCheckbox.check();
  const analyzeBtn = page.getByRole("button", { name: /Analyse Request/i });
  await recordShot("workspace_create", analyzeBtn, true, 300);
  await analyzeBtn.click();
  await page.waitForURL("**/dashboard", { timeout: 15000 });
  await page.waitForTimeout(500);

  await recordShot("dashboard_requirements", page.getByTestId("count-confirmed"), false, 350);
  await recordShot("dashboard_requirements", page.getByTestId("req-card-REQ-004"), false, 300);

  // === CHAPTER 2: Verification, Clarifications & Decision Ledger ===
  const evidenceTab = page.getByRole("tab", { name: /Evidence/i });
  await recordShot("dashboard_evidence", evidenceTab, true, 250);
  await evidenceTab.click();
  await page.getByText(/Evidence Verification Audit Table/i).waitFor({ state: "visible" });
  await recordShot("dashboard_evidence", page.getByTestId("evidence-highlight").first(), false, 350);

  // Stage 2: Clarifications
  const clarifyNav = page.getByRole("link", { name: /Next: Clarifications/i });
  await clarifyNav.click();
  await page.waitForURL("**/clarifications", { timeout: 15000 });
  await page.waitForTimeout(450);
  const noteInput = page.getByPlaceholder(/Internal estimate notes/i).first();
  if (await noteInput.count()) {
    await noteInput.fill("Hold payment integration hours until Razorpay vs Stripe merchant onboarding is signed off.");
    await recordShot("clarifications_notes", noteInput, false, 300);
  } else {
    await recordShot("clarifications_notes", { x: 640, y: 320 }, false, 300);
  }

  // Stage 3: Decision Ledger + Confirmation Guardrail
  await page.getByRole("link", { name: /Next: Decision Ledger/i }).click();
  await page.waitForURL("**/decisions", { timeout: 15000 });
  await page.waitForTimeout(500);
  const confirmActionBtn = page.getByTestId("status-action-Confirmed");
  await confirmActionBtn.click();
  await page.waitForTimeout(300);
  await recordShot("decisions_guardrail", confirmActionBtn, true, 300);

  const clientReplyBox = page.locator("#ledger-edit-client-response");
  await clientReplyBox.fill("Clinic director confirmed patient portal targets adult physiotherapy outpatients in phase 1.");
  await recordShot("decisions_confirm_dec1", clientReplyBox, false, 250);
  await confirmActionBtn.click();
  await recordShot("decisions_confirm_dec1", page.getByTestId("ledger-confirmed-count"), true, 350);

  // === CHAPTER 3: Scope Risk, Readiness & Traceability ===
  await page.getByRole("link", { name: /Next: Risk & Readiness/i }).click();
  await page.waitForURL("**/readiness", { timeout: 15000 });
  await page.waitForTimeout(500);
  await recordShot("readiness_meter", page.getByTestId("readiness-score-value"), false, 350);

  await page.evaluate(() => window.scrollTo({ top: 520, behavior: "instant" }));
  await recordShot("traceability_approve", { x: 640, y: 320 }, false, 350);

  const simTab = page.getByRole("tab", { name: /Simulate Change/i });
  if (await simTab.count()) {
    await simTab.click();
    await page.locator("#sim-summary").fill("Evaluate adding multi-clinic practitioner filtering before locking baseline");
    const simBtn = page.getByTestId("simulate-scope-change-btn");
    await recordShot("scope_impact_preview", simBtn, true, 300);
    await simBtn.click();
    await page.getByTestId("scope-impact-preview").waitFor({ state: "visible", timeout: 8000 });
    const cancelSimBtn = page.getByRole("button", { name: /Cancel Proposal/i });
    await recordShot("scope_impact_preview", cancelSimBtn, true, 350);
    await cancelSimBtn.click();
  } else {
    await recordShot("scope_impact_preview", { x: 640, y: 400 }, false, 300);
  }

  // === CHAPTER 4: Editable Brief, Deliverables & Manual Edit Protection ===
  await page.getByRole("link", { name: /Next: Project Brief/i }).click();
  await page.waitForURL("**/brief", { timeout: 15000 });
  await page.waitForTimeout(550);

  const overviewTextarea = page.getByLabel("1. Project Overview");
  const curOverview = await overviewTextarea.inputValue();
  await overviewTextarea.fill(
    `${curOverview} Verified launch priority emphasizes accessible patient slot selection and clear clinic service descriptions.`
  );
  await recordShot("brief_manual_edit", overviewTextarea, false, 350);

  const customItemInput = page.getByPlaceholder(/Add deliverable checklist item/i);
  await customItemInput.fill("Accessibility WCAG AA Audit & Mobile Pass");
  const addItemBtn = page.getByRole("button", { name: /Add Item/i });
  await recordShot("brief_deliverables_save", addItemBtn, true, 300);
  await addItemBtn.click();
  await page.waitForTimeout(1600); // wait for cloud autosave to complete Revision #1
  await recordShot("brief_deliverables_save", page.getByTestId("navbar-sync-status"), false, 400);

  // === CHAPTER 5: Client Review Link & Frozen Snapshot ===
  const shareBtn = page.getByTestId("share-for-review-btn");
  await recordShot("share_preview", shareBtn, true, 250);
  await shareBtn.click();
  await page.getByTestId("client-review-share-panel").waitFor({ state: "visible" });
  const previewClientBtn = page.getByTestId("preview-client-snapshot-btn");
  await recordShot("share_preview", previewClientBtn, true, 300);
  await previewClientBtn.click();
  await page.getByTestId("owner-client-snapshot-preview").waitFor({ state: "visible" });
  await recordShot("share_preview", page.getByTestId("owner-client-snapshot-preview"), false, 350);

  const createLinkBtn = page.getByTestId("create-review-link-btn");
  await recordShot("share_create_link", createLinkBtn, true, 250);
  await createLinkBtn.click();
  const linkBox = page.getByTestId("newly-issued-review-link-box");
  await linkBox.waitFor({ state: "visible", timeout: 10000 });
  await recordShot("share_create_link", page.getByTestId("copy-review-link-btn"), false, 350);

  const reviewUrlText = await linkBox.innerText();
  const urlMatch = reviewUrlText.match(/https?:\/\/[^\s]+\/review#token=[^\s]+|\/review#token=[^\s]+/);
  if (!urlMatch) {
    throw new Error(`Could not extract issued review link from: ${reviewUrlText}`);
  }
  const fullReviewUrl = urlMatch[0].startsWith("http")
    ? urlMatch[0]
    : `${baseUrl}${urlMatch[0]}`;

  // === CHAPTER 6: Client Feedback Submission (Unauthenticated Session) ===
  const clientCtx = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const cPage = await clientCtx.newPage();

  async function recordClientShot(sceneName, locatorOrCoords, click = false, waitMs = 300) {
    await cPage.waitForTimeout(waitMs);
    await cleanDevOverlays(cPage);
    let pt = { x: 640, y: 360 };
    if (locatorOrCoords) {
      if (typeof locatorOrCoords.boundingBox === "function") {
        await locatorOrCoords.scrollIntoViewIfNeeded().catch(() => {});
        const box = await locatorOrCoords.boundingBox().catch(() => null);
        if (box) {
          pt = {
            x: Math.max(24, Math.min(1256, Math.round(box.x + box.width / 2))),
            y: Math.max(24, Math.min(696, Math.round(box.y + box.height / 2))),
          };
        }
      } else if (typeof locatorOrCoords.x === "number") {
        pt = locatorOrCoords;
      }
    }
    shotIndex += 1;
    const filename = `shot_${String(shotIndex).padStart(4, "0")}_${sceneName}.png`;
    await cPage.screenshot({ path: path.join(outDir, filename), fullPage: false });
    if (!scenes[sceneName]) {
      scenes[sceneName] = [];
    }
    scenes[sceneName].push({ file: filename, x: pt.x, y: pt.y, click });
  }

  await cPage.goto(fullReviewUrl, { waitUntil: "networkidle" });
  await cPage.getByTestId("public-client-review-portal").waitFor({ state: "visible", timeout: 15000 });
  await recordClientShot("review_portal_open", cPage.getByTestId("public-review-status-badge"), false, 400);

  const reqChangesChoice = cPage.getByTestId("review-choice-request_changes");
  await reqChangesChoice.click();
  await cPage.locator("#client-display-name").fill("Dr. Maya Lin (Clinic Coordinator)");
  await cPage.locator("#client-review-comment").fill(CLIENT_FEEDBACK_COMMENT);
  const submitReviewBtn = cPage.getByTestId("submit-client-review-btn");
  await recordClientShot("review_portal_submit", cPage.locator("#client-review-comment"), false, 300);
  await recordClientShot("review_portal_submit", submitReviewBtn, true, 250);
  await submitReviewBtn.click();
  await cPage.getByTestId("client-submit-receipt").waitFor({ state: "visible", timeout: 10000 });
  await recordClientShot("review_portal_submit", cPage.getByTestId("client-submit-receipt"), false, 350);
  await clientCtx.close();

  // === CHAPTER 7: Feedback Intelligence & Provenance ===
  const refreshStatusBtn = page.getByRole("button", { name: /Refresh Status/i });
  await refreshStatusBtn.scrollIntoViewIfNeeded().catch(() => {});
  await refreshStatusBtn.click();
  await page.waitForTimeout(600);
  const firstResponseCheckbox = page.locator('[data-testid^="select-feedback-response-"]').first();
  await firstResponseCheckbox.waitFor({ state: "visible", timeout: 10000 });
  await firstResponseCheckbox.check();
  await recordShot("feedback_load_responses", firstResponseCheckbox, true, 300);

  const fbPrivacyCheck = page.getByTestId("feedback-privacy-checkbox");
  await fbPrivacyCheck.check();
  const analyseFeedbackBtn = page.getByTestId("analyse-feedback-btn");
  await recordShot("feedback_analyze_proposals", analyseFeedbackBtn, true, 250);
  await analyseFeedbackBtn.click();
  await page.getByTestId("feedback-proposals-list").waitFor({ state: "visible", timeout: 12000 });
  await recordShot("feedback_analyze_proposals", page.getByTestId("feedback-proposals-list").locator("li").first(), false, 400);

  // Capture crisp thumbnail base showing live Client Feedback Intelligence UI
  await page.screenshot({ path: path.join(outDir, "thumbnail_base.png"), fullPage: false });

  // === CHAPTER 8: Proposal Triage, Editing & Guardrails ===
  const proposalsList = page.getByTestId("feedback-proposals-list").locator("> li");
  const propCount = await proposalsList.count();
  const propIds = [];
  for (let i = 0; i < propCount; i += 1) {
    const tid = await proposalsList.nth(i).getAttribute("data-testid");
    if (tid && tid.startsWith("feedback-proposal-")) {
      propIds.push(tid.replace("feedback-proposal-", ""));
    }
  }
  const [pReq4, pReq5, pDel, pDec, pSms] = propIds;

  // Accept REQ-004 Booking Workflow
  const acceptReq4 = page.getByTestId(`accept-proposal-${pReq4}`);
  await recordShot("triage_guardrail_accept_booking", acceptReq4, true, 300);
  await acceptReq4.click();
  await page.waitForTimeout(300);
  await recordShot("triage_guardrail_accept_booking", page.getByTestId(`feedback-proposal-${pReq4}`), false, 300);

  // Edit REQ-005 -> Save Edit -> Accept (demonstrates preserved owner edits!)
  const editReq5 = page.getByTestId(`edit-proposal-${pReq5}`);
  await editReq5.click();
  await page.getByTestId(`edit-proposal-title-${pReq5}`).fill(OWNER_EDITED_REQ005_TITLE);
  await page.getByTestId(`edit-proposal-desc-${pReq5}`).fill(OWNER_EDITED_REQ005_DESC);
  const saveEditReq5 = page.getByTestId(`save-edit-proposal-${pReq5}`);
  await recordShot("triage_edit_razorpay", saveEditReq5, true, 300);
  await saveEditReq5.click();
  await page.waitForTimeout(350);
  const acceptReq5 = page.getByTestId(`accept-proposal-${pReq5}`);
  await acceptReq5.click();
  await page.waitForTimeout(300);
  await recordShot("triage_edit_razorpay", page.getByTestId(`feedback-proposal-${pReq5}`), false, 300);

  // Accept Core Pages + Clinic Photos, Reject SMS Blasts
  await page.getByTestId(`accept-proposal-${pDel}`).click();
  await page.waitForTimeout(200);
  await page.getByTestId(`accept-proposal-${pDec}`).click();
  await page.waitForTimeout(200);
  const rejectSms = page.getByTestId(`reject-proposal-${pSms}`);
  await recordShot("triage_pages_logo_reject_sms", rejectSms, true, 250);
  await rejectSms.click();
  await page.waitForTimeout(300);
  await recordShot("triage_pages_logo_reject_sms", page.getByTestId(`feedback-proposal-${pSms}`), false, 300);

  // === CHAPTER 9: Safe Draft Generation & Replacement ===
  const draftPrivacy = page.getByTestId("feedback-draft-privacy-checkbox");
  await draftPrivacy.check();
  await page.getByTestId("feedback-draft-label-input").fill("Draft after Clinic Feedback");
  const genDraftBtn = page.getByTestId("generate-feedback-draft-btn");
  await recordShot("generate_draft_2", genDraftBtn, true, 250);
  await genDraftBtn.click();
  await page.getByTestId("feedback-generated-draft-preview").waitFor({ state: "visible", timeout: 12000 });
  await recordShot("generate_draft_2", page.getByTestId("feedback-generated-draft-preview"), false, 400);

  // Now demonstrate safe draft replacement (Draft #2 open -> Discard Existing Draft & Regenerate -> Draft #3)
  await page.getByTestId("feedback-draft-label-input").fill("Refined Draft after Clinic Review");
  await genDraftBtn.click();
  const conflictBanner = page.getByTestId("feedback-draft-conflict-banner");
  await conflictBanner.waitFor({ state: "visible", timeout: 10000 });
  const replaceDraftBtn = page.getByTestId("replace-open-draft-generate-btn");
  await recordShot("replace_draft_3", replaceDraftBtn, true, 300);
  await replaceDraftBtn.click();
  await page.getByTestId("feedback-draft-conflict-banner").waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(450);
  await recordShot("replace_draft_3", page.getByTestId("feedback-generated-draft-preview"), false, 350);

  // === CHAPTER 10: Comparison, Provenance & Owner Approval ===
  const openCompareBtn = page.getByTestId("open-draft-compare-btn");
  await recordShot("compare_baseline_diffs", openCompareBtn, true, 250);
  await openCompareBtn.click();
  const compareDialog = page.getByTestId("revision-comparison-dialog");
  await compareDialog.waitFor({ state: "visible", timeout: 10000 });
  await page.getByTestId("compare-baseline-status-badge").waitFor({ state: "visible", timeout: 10000 });
  await recordShot("compare_baseline_diffs", page.getByTestId("compare-requirements-section"), false, 400);

  const propSection = page.getByTestId("compare-proposals-section");
  await propSection.scrollIntoViewIfNeeded().catch(() => {});
  const approveCompareBtn = page.getByTestId("compare-approve-draft-btn");
  await recordShot("compare_provenance_approve", propSection, false, 300);
  await recordShot("compare_provenance_approve", approveCompareBtn, true, 300);
  await approveCompareBtn.click();
  await compareDialog.waitFor({ state: "hidden", timeout: 10000 });
  await page.waitForTimeout(400);

  // === CHAPTER 11: Immutable History, Link Replacement & Export ===
  const historyBtn = page.getByTestId("toggle-revisions-panel-btn");
  await historyBtn.click();
  await page.getByTestId("revision-history-panel").waitFor({ state: "visible", timeout: 10000 });
  // Restore Rev 1 -> Rev 4
  const restoreRev1Btn = page.getByTestId("restore-revision-1-btn");
  await recordShot("history_restore_bidirectional", restoreRev1Btn, true, 300);
  await restoreRev1Btn.click();
  await page.waitForTimeout(450);
  // Restore Rev 3 -> Rev 5
  const restoreRev3Btn = page.getByTestId("restore-revision-3-btn");
  await restoreRev3Btn.click();
  await page.waitForTimeout(450);
  await recordShot("history_restore_bidirectional", page.getByTestId("revision-history-list"), false, 350);

  // Revoke Outdated v1 link & create fresh link
  const revokeBtn = page.getByRole("button", { name: /^Revoke$/i }).first();
  if (await revokeBtn.count()) {
    await recordShot("share_revoke_replace_link", revokeBtn, true, 300);
    await revokeBtn.click();
    await page.waitForTimeout(400);
  }
  const createUpdatedLinkBtn = page.getByTestId("create-review-link-btn");
  await createUpdatedLinkBtn.click();
  await page.getByTestId("newly-issued-review-link-box").waitFor({ state: "visible", timeout: 10000 });
  await recordShot("share_revoke_replace_link", page.getByTestId("newly-issued-review-link-box"), false, 350);

  // Export Brief menu
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const exportBtn = page.getByRole("button", { name: /Export Brief/i }).first();
  await exportBtn.click();
  await recordShot("brief_export_menu", page.getByRole("menu", { name: /Export brief options/i }), false, 350);
  await page.keyboard.press("Escape");

  // === CHAPTER 12: Closing ===
  await recordShot("closing_safeguards_recap", { x: 640, y: 260 }, false, 250);
  await recordShot("closing_outro", { x: 640, y: 260 }, false, 200);

  await ownerCtx.close();
  await browser.close();

  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify({ scenes }, null, 2),
    "utf-8"
  );
  console.log(`Captured ${shotIndex} crisp UI frames across ${Object.keys(scenes).length} scenes.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
