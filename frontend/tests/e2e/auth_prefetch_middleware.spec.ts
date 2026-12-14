import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";

const TEST_USER_ID = "11111111-1111-4111-8111-111111111111";
const TEST_USER_EMAIL = "judge-e2e@example.com";
const TEST_PROJECT_DIR = path.resolve(__dirname, "../..");
const E2E_DIST_DIR = ".next-e2e-auth";
const E2E_TSCONFIG_NAME = "tsconfig.e2e-auth.json";

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to acquire ephemeral port")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function createSignedJwt(
  privateKey: crypto.KeyObject,
  kid: string,
  expiresOffsetSeconds = 3600
): { jwt: string; expiresAt: number } {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + expiresOffsetSeconds;
  const header = toBase64Url(
    JSON.stringify({ alg: "ES256", typ: "JWT", kid })
  );
  const payload = toBase64Url(
    JSON.stringify({
      aud: "authenticated",
      exp: expiresAt,
      iat: expiresOffsetSeconds >= 0 ? now : now + expiresOffsetSeconds - 60,
      sub: TEST_USER_ID,
      email: TEST_USER_EMAIL,
      role: "authenticated",
      aal: "aal1",
      user_metadata: { display_name: "Judge E2E" },
    })
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return { jwt: `${signingInput}.${toBase64Url(signature)}`, expiresAt };
}

function replaceAccessTokenInCookie(
  rawCookieValue: string,
  nextAccessToken: string,
  nextExpiresAt?: number
): string {
  const isBase64Prefix = rawCookieValue.startsWith("base64-");
  const jsonText = isBase64Prefix
    ? Buffer.from(rawCookieValue.slice("base64-".length), "base64url").toString(
        "utf8"
      )
    : decodeURIComponent(rawCookieValue);
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  parsed.access_token = nextAccessToken;
  if (typeof nextExpiresAt === "number") {
    parsed.expires_at = nextExpiresAt;
  }
  const updatedJson = JSON.stringify(parsed);
  return isBase64Prefix
    ? `base64-${toBase64Url(updatedJson)}`
    : encodeURIComponent(updatedJson);
}

async function waitForHttpReady(url: string, timeoutMs = 45000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) {
        return;
      }
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

test.describe("Real Middleware & Prefetch Cache Auth Regression", () => {
  let mockServer: http.Server | null = null;
  let nextProcess: ChildProcessWithoutNullStreams | null = null;
  let mockBaseUrl = "";
  let nextBaseUrl = "";
  let mockPort = 0;
  let nextPort = 0;

  let privateKeyRef: crypto.KeyObject;
  const kid = "briefready-e2e-es256";

  test.beforeAll(async () => {
    test.setTimeout(180000);

    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
      namedCurve: "P-256",
    });
    privateKeyRef = privateKey;
    const publicJwk = {
      ...(publicKey.export({ format: "jwk" }) as Record<string, unknown>),
      kid,
      use: "sig",
      alg: "ES256",
    };

    mockPort = await getFreePort();
    nextPort = await getFreePort();
    mockBaseUrl = `http://127.0.0.1:${mockPort}`;
    nextBaseUrl = `http://127.0.0.1:${nextPort}`;

    mockServer = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", mockBaseUrl);
      const origin = req.headers.origin || nextBaseUrl;
      const corsHeaders: Record<string, string> = {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":
          "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
      };

      if (req.method === "OPTIONS") {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }

      const sendJson = (status: number, body: unknown) => {
        res.writeHead(status, {
          ...corsHeaders,
          "Content-Type": "application/json",
        });
        res.end(JSON.stringify(body));
      };

      if (reqUrl.pathname === "/auth/v1/.well-known/jwks.json") {
        sendJson(200, { keys: [publicJwk] });
        return;
      }

      if (reqUrl.pathname === "/auth/v1/token") {
        const grantType = reqUrl.searchParams.get("grant_type");
        if (grantType !== "password") {
          sendJson(400, {
            error: "invalid_grant",
            error_description: "Invalid Refresh Token",
          });
          return;
        }
        const { jwt, expiresAt } = createSignedJwt(privateKey, kid);
        sendJson(200, {
          access_token: jwt,
          token_type: "bearer",
          expires_in: 3600,
          expires_at: expiresAt,
          refresh_token: "e2e-refresh-token",
          user: {
            id: TEST_USER_ID,
            aud: "authenticated",
            role: "authenticated",
            email: TEST_USER_EMAIL,
            user_metadata: { display_name: "Judge E2E" },
          },
        });
        return;
      }

      if (reqUrl.pathname === "/auth/v1/user") {
        sendJson(200, {
          id: TEST_USER_ID,
          aud: "authenticated",
          role: "authenticated",
          email: TEST_USER_EMAIL,
          user_metadata: { display_name: "Judge E2E" },
        });
        return;
      }

      if (reqUrl.pathname === "/auth/v1/logout") {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }

      if (reqUrl.pathname === "/health" || reqUrl.pathname === "/ready") {
        sendJson(200, {
          status: "ok",
          ready: true,
          service: "BriefReady E2E Mock API",
          version: "0.2.0",
          app_env: "test",
          gemini_configured: true,
          gemini_model: "gemini-3.5-flash-lite",
          turnstile_enabled: false,
          turnstile_ready: true,
        });
        return;
      }

      if (reqUrl.pathname === "/api/projects") {
        sendJson(200, {
          projects: [],
          max_projects: 12,
          storage_backend: "supabase",
        });
        return;
      }

      sendJson(404, { error: "not_found", path: reqUrl.pathname });
    });

    await new Promise<void>((resolve) =>
      mockServer!.listen(mockPort, "127.0.0.1", () => resolve())
    );

    const nextBin = path.join(TEST_PROJECT_DIR, "node_modules/next/dist/bin/next");
    const tempTsconfigPath = path.join(TEST_PROJECT_DIR, E2E_TSCONFIG_NAME);
    fs.copyFileSync(
      path.join(TEST_PROJECT_DIR, "tsconfig.json"),
      tempTsconfigPath
    );

    const serverEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NEXT_DIST_DIR: E2E_DIST_DIR,
      NEXT_PUBLIC_SUPABASE_URL: mockBaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_e2e_test_only",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      NEXT_PUBLIC_API_BASE_URL: mockBaseUrl,
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
      PORT: String(nextPort),
      HOSTNAME: "127.0.0.1",
    };

    const buildEnv: NodeJS.ProcessEnv = {
      ...serverEnv,
      NEXT_TSCONFIG_PATH: E2E_TSCONFIG_NAME,
    };

    const buildRes = (() => {
      try {
        return spawnSync(process.execPath, [nextBin, "build"], {
          cwd: TEST_PROJECT_DIR,
          env: buildEnv,
          stdio: "pipe",
        });
      } finally {
        fs.rmSync(tempTsconfigPath, {
          force: true,
          maxRetries: 5,
          retryDelay: 150,
        });
      }
    })();
    if (buildRes.status !== 0) {
      throw new Error(
        `Isolated Next.js middleware build failed:\n${buildRes.stdout?.toString() || ""}\n${buildRes.stderr?.toString() || ""}`
      );
    }

    nextProcess = spawn(
      process.execPath,
      [nextBin, "start", "-H", "127.0.0.1", "-p", String(nextPort)],
      {
        cwd: TEST_PROJECT_DIR,
        env: serverEnv,
        stdio: "pipe",
      }
    );

    await waitForHttpReady(`${nextBaseUrl}/`);
  });

  test.afterAll(async () => {
    if (nextProcess && !nextProcess.killed) {
      nextProcess.kill();
      await new Promise((r) => setTimeout(r, 300));
    }
    if (mockServer) {
      await new Promise<void>((resolve) => mockServer!.close(() => resolve()));
    }
    fs.rmSync(path.join(TEST_PROJECT_DIR, E2E_DIST_DIR), {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
    fs.rmSync(path.join(TEST_PROJECT_DIR, E2E_TSCONFIG_NAME), {
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  });

  test("prevents landing prefetch cache poisoning and navigates cleanly from /projects New Project to /workspace after sign-in", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    const unauthWorkspacePrefetches: string[] = [];
    page.on("request", (req) => {
      const reqUrl = new URL(req.url());
      if (
        reqUrl.origin === nextBaseUrl &&
        reqUrl.pathname === "/workspace" &&
        (req.headers()["next-router-prefetch"] === "1" ||
          req.headers()["rsc"] === "1")
      ) {
        unauthWorkspacePrefetches.push(req.url());
      }
    });

    // 1. Verify middleware redirects unauthenticated /workspace with non-cacheable headers
    const rawRedirectRes = await page.request.get(`${nextBaseUrl}/workspace`, {
      maxRedirects: 0,
    });
    expect(rawRedirectRes.status()).toBe(307);
    expect(rawRedirectRes.headers()["location"]).toContain(
      "/login?redirectTo=%2Fworkspace"
    );
    expect(rawRedirectRes.headers()["cache-control"]).toContain("no-store");

    // 2. Visit Landing Page unauthenticated and scroll to Section F (Final CTA)
    await page.goto(`${nextBaseUrl}/`, { waitUntil: "networkidle" });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);

    const workspaceLinksOnLanding = await page
      .locator('a[href^="/workspace"], a[href^="/projects"]')
      .count();
    expect(workspaceLinksOnLanding).toBe(0);
    expect(unauthWorkspacePrefetches).toEqual([]);

    // 3. Sign in on /login (defaulting to /projects)
    await page.goto(`${nextBaseUrl}/login`);
    await page.getByLabel(/Email address/i).fill(TEST_USER_EMAIL);
    await page.getByLabel(/^Password$/i).fill("StrongPass123!");
    await page.getByRole("button", { name: /^Sign In$/i }).click();

    await expect(page).toHaveURL(`${nextBaseUrl}/projects`);
    await expect(page.getByText(TEST_USER_EMAIL).first()).toBeVisible();
    const signedInCookies = await context.cookies();
    const authCookie = signedInCookies.find((c) => c.name.endsWith("-auth-token"));
    expect(authCookie).toBeDefined();
    await expect(
      page.getByRole("button", { name: /New Project/i }).first()
    ).toBeVisible();

    // 4. Click New Project from /projects -> must reach /workspace, NOT /login?redirectTo=%2Fworkspace
    await page.getByRole("button", { name: /New Project/i }).first().click();
    await expect(page).toHaveURL(`${nextBaseUrl}/workspace`);
    await expect(
      page.getByRole("heading", { name: /Project Request Workspace/i })
    ).toBeVisible();

    // 5. Return to /projects via Project Library and test Navbar Workspace link as well
    await page.getByRole("link", { name: /Project Library/i }).first().click();
    await expect(page).toHaveURL(`${nextBaseUrl}/projects`);
    await page.getByRole("link", { name: /^Workspace$/i }).first().click();
    await expect(page).toHaveURL(`${nextBaseUrl}/workspace`);
    await expect(
      page.getByRole("heading", { name: /Project Request Workspace/i })
    ).toBeVisible();

    // 6. Sign Out clears session & protects /workspace again
    await page.getByRole("button", { name: /Sign Out/i }).click();
    await expect(page).toHaveURL(`${nextBaseUrl}/login`);

    await page.goto(`${nextBaseUrl}/workspace`);
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fworkspace$/);

    // 7. Public /review route stays accessible without authentication
    const reviewRes = await page.request.get(`${nextBaseUrl}/review`, {
      maxRedirects: 0,
    });
    expect(reviewRes.status()).toBe(200);

    // 8. Real middleware rejects tampered and expired synthetic JWT cookies
    const validSessionCookie = authCookie!;
    const { jwt: validJwt } = createSignedJwt(privateKeyRef, kid, 3600);
    const jwtParts = validJwt.split(".");
    const tamperedSig =
      jwtParts[2].slice(0, -4) +
      (jwtParts[2].endsWith("AAAA") ? "BBBB" : "AAAA");
    const tamperedJwt = `${jwtParts[0]}.${jwtParts[1]}.${tamperedSig}`;

    const tamperedContext = await browser.newContext();
    await tamperedContext.addCookies([
      {
        ...validSessionCookie,
        value: replaceAccessTokenInCookie(validSessionCookie.value, tamperedJwt),
      },
    ]);
    const tamperedRes = await tamperedContext.request.get(
      `${nextBaseUrl}/workspace`,
      { maxRedirects: 0 }
    );
    expect(tamperedRes.status()).toBe(307);
    expect(tamperedRes.headers()["location"]).toContain(
      "/login?redirectTo=%2Fworkspace"
    );
    expect(tamperedRes.headers()["cache-control"]).toContain("no-store");
    await tamperedContext.close();

    const { jwt: expiredJwt, expiresAt: expiredAt } = createSignedJwt(
      privateKeyRef,
      kid,
      -3600
    );
    const expiredContext = await browser.newContext();
    await expiredContext.addCookies([
      {
        ...validSessionCookie,
        value: replaceAccessTokenInCookie(
          validSessionCookie.value,
          expiredJwt,
          expiredAt
        ),
      },
    ]);
    const expiredRes = await expiredContext.request.get(
      `${nextBaseUrl}/workspace`,
      { maxRedirects: 0 }
    );
    expect(expiredRes.status()).toBe(307);
    expect(expiredRes.headers()["location"]).toContain(
      "/login?redirectTo=%2Fworkspace"
    );
    expect(expiredRes.headers()["cache-control"]).toContain("no-store");
    await expiredContext.close();

    await context.close();
  });

  test("Phase 2 Client Feedback Intelligence: multi-comment submission, explicit Gemini analysis, verified provenance, accept/edit/reject triage, reload persistence, and cross-project isolation", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();

    const makeProjectRecord = (id: string, name: string) => ({
      id,
      owner_id: TEST_USER_ID,
      project_name: name,
      project_type: "Web Portal",
      snippet: "Client scoping request for Phase 2 portal.",
      schema_version: 1,
      version: 1,
      state_hash: id === "proj-e2e-fb-1" ? "a".repeat(64) : "b".repeat(64),
      current_revision_id: `rev_${id}_1`,
      readiness_score: 74,
      readiness_classification: "Ready for Estimation",
      unresolved_decisions: 0,
      total_decisions: 1,
      is_example: false,
      archived: false,
      archived_at: null,
      last_opened_at: null,
      created_at: "2026-12-13T10:00:00Z",
      updated_at: "2026-12-13T10:00:00Z",
      state: {
        version: 1,
        projectTitle: name,
        archived: false,
        archivedAt: null,
        lastOpenedAt: null,
        analysis: {
          analysis_id: id,
          mode: "live_gemini",
          model_used: "gemini-3.5-flash-lite",
          original_request: "Build a client portal with secure SSO and milestone reporting.",
          project_type: "Web Portal",
          project_summary: `Summary for ${name}`,
          counts: {
            confirmed_requirements: 1,
            unclear_requirements: 0,
            missing_decisions: 0,
            potential_contradictions: 0,
          },
          requirements: [
            {
              id: "REQ-001",
              title: "Secure SSO",
              description: "Provide single sign-on authentication.",
              status: "CONFIRMED",
              proposed_status: "CONFIRMED",
              category: "functional",
              evidence_quote: "secure SSO",
              evidence_verified: true,
              evidence_matches: [{ matched_text: "secure SSO", start: 26, end: 36 }],
              verification_note: null,
              explanation: "Explicitly requested.",
              priority: "HIGH",
              manually_reviewed: false,
            },
          ],
          vague_terms: [],
          missing_decisions: [],
          contradictions: [],
          dependencies: [],
          clarification_questions: [],
          deliverables_checklist: [
            {
              id: "DEL-001",
              title: "SSO Auth Module",
              confirmed: true,
              status_label: "Confirmed Scope",
              source_requirement_id: "REQ-001",
              completed: false,
              estimated_hours: 8,
            },
          ],
          generated_brief: {
            project_overview: `Overview for ${name}`,
            project_objectives: ["Deliver portal"],
            confirmed_requirements: ["Secure SSO"],
            confirmed_deliverables: ["SSO Auth Module"],
            functional_features: [],
            constraints_and_deadlines: [],
            responsibilities: [],
            outstanding_decisions: [],
            draft_acceptance_criteria_suggestions: [],
            optional_ai_suggestions: [],
            traceability_notes: [],
          },
          analysis_warnings: [],
          disclosure: "Gemini disclosure.",
        },
        clarificationResponses: {},
        decisionLedger: [
          {
            id: "DEC-001",
            projectId: id,
            title: "Identity Provider",
            category: "Auth",
            impact: "MEDIUM",
            status: "Confirmed",
            whyItMatters: "Defines SSO setup.",
            evidenceQuote: "secure SSO",
            evidenceVerified: true,
            linkedRequirementIds: ["REQ-001"],
            linkedQuestionId: null,
            linkedMissingDecisionId: null,
            linkedContradictionId: null,
            clarificationQuestion: "",
            clientResponse: "Use Google Workspace SAML.",
            decisionSummary: "Confirmed Google SAML.",
            owner: "Client",
            notes: "",
            aiSuggestedOptions: [],
            createdAt: "2026-12-13T10:00:00Z",
            updatedAt: "2026-12-13T10:00:00Z",
            confirmedAt: "2026-12-13T10:00:00Z",
            history: [],
          },
        ],
        editableBrief: {
          project_overview: `Overview for ${name}`,
          project_objectives: ["Deliver portal"],
          confirmed_requirements: ["Secure SSO"],
          confirmed_deliverables: ["SSO Auth Module"],
          functional_features: [],
          constraints_and_deadlines: [],
          responsibilities: [],
          outstanding_decisions: [],
          draft_acceptance_criteria_suggestions: [],
          optional_ai_suggestions: [],
          traceability_notes: [],
        },
        checklist: [
          {
            id: "DEL-001",
            title: "SSO Auth Module",
            confirmed: true,
            status_label: "Confirmed Scope",
            source_requirement_id: "REQ-001",
            completed: false,
            estimated_hours: 8,
          },
        ],
        editedBriefFields: {},
        removedChecklistIds: [],
        briefMergeConflicts: [],
        traceabilityLinks: [],
        scopeChangeHistory: [],
        updatedAt: "2026-12-13T10:00:00Z",
      },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const projectRecords: Record<string, any> = {
      "proj-e2e-fb-1": makeProjectRecord("proj-e2e-fb-1", "Phase 2 Alpha Portal"),
      "proj-e2e-fb-2": makeProjectRecord("proj-e2e-fb-2", "Phase 2 Beta Isolated"),
    };

    const shareRawToken = "e2e_phase2_cap_token_abcdef1234567890";
    const reviewResponses: Array<Record<string, unknown>> = [];
    let reviewLinksCreated = false;
    let feedbackAnalyzeCalls = 0;
    let draftGenerateCalls = 0;
    const batchesByProject: Record<string, Array<Record<string, unknown>>> = {
      "proj-e2e-fb-1": [],
      "proj-e2e-fb-2": [],
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const revisionsByProject: Record<string, any[]> = {
      "proj-e2e-fb-1": [
        {
          id: "rev_proj-e2e-fb-1_1",
          project_id: "proj-e2e-fb-1",
          owner_id: TEST_USER_ID,
          revision_number: 1,
          revision_kind: "initial",
          status: "approved",
          label: "Initial Approved Revision",
          snapshot_project_name: "Phase 2 Alpha Portal",
          snapshot_project_type: "Web Portal",
          snapshot_snippet: "Client scoping request for Phase 2 portal.",
          snapshot_readiness_score: 74,
          snapshot_readiness_classification: "Ready for Estimation",
          snapshot_unresolved_decisions: 0,
          snapshot_total_decisions: 1,
          parent_revision_id: null,
          restored_from_revision_id: null,
          base_project_version: 1,
          base_state_hash: "a".repeat(64),
          snapshot_schema_version: 1,
          snapshot_hash: "a".repeat(64),
          created_at: "2026-12-13T10:00:00Z",
          approved_at: "2026-12-13T10:00:00Z",
          approved_by: TEST_USER_ID,
          discarded_at: null,
          discarded_by: null,
          snapshot_state: makeProjectRecord("proj-e2e-fb-1", "Phase 2 Alpha Portal").state,
        },
      ],
      "proj-e2e-fb-2": [],
    };
    let activeDraftSnapshot: ReturnType<typeof makeProjectRecord>["state"] | null = null;
    const proposalsById = new Map<string, Record<string, unknown>>();
    const proposalsByProject: Record<string, Array<Record<string, unknown>>> = {
      "proj-e2e-fb-1": [],
      "proj-e2e-fb-2": [],
    };

    const installApiHandler = async (targetContext: Awaited<ReturnType<typeof browser.newContext>>) => {
      await targetContext.route(`${mockBaseUrl}/**`, async (route) => {
        const req = route.request();
        const reqUrl = new URL(req.url());
        const pathname = reqUrl.pathname;
        const method = req.method().toUpperCase();

        if (pathname.startsWith("/auth/v1/") || pathname === "/health" || pathname === "/ready" || pathname === "/api/samples") {
          return route.fallback();
        }
        if (pathname === "/api/auth/me") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              id: TEST_USER_ID,
              email: TEST_USER_EMAIL,
              display_name: "Judge E2E",
            }),
          });
        }
        if (pathname === "/api/projects" && method === "GET") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              projects: Object.values(projectRecords),
              max_projects: 12,
              storage_backend: "supabase",
            }),
          });
        }

        const projMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
        if (projMatch && method === "GET") {
          const pid = projMatch[1];
          const rec = projectRecords[pid];
          return route.fulfill({
            status: rec ? 200 : 404,
            contentType: "application/json",
            body: JSON.stringify(rec ?? { detail: { message: "Not found" } }),
          });
        }
        if (projMatch && method === "PUT") {
          const pid = projMatch[1];
          const rec = projectRecords[pid];
          if (!rec) {
            return route.fulfill({
              status: 404,
              contentType: "application/json",
              body: JSON.stringify({ detail: { message: "Not found" } }),
            });
          }
          const body = JSON.parse(req.postData() || "{}");
          const nextVer = Number(rec.version) + 1;
          const updated = {
            ...rec,
            version: nextVer,
            state_hash: `${String.fromCharCode(97 + nextVer)}`.repeat(64).slice(0, 64),
            project_name: body.project_name || rec.project_name,
            state: body.state || rec.state,
            updated_at: "2026-12-13T11:30:00Z",
          };
          projectRecords[pid] = updated;
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(updated),
          });
        }

        const revsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/revisions$/);
        if (revsMatch && method === "GET") {
          const pid = revsMatch[1];
          const rec = projectRecords[pid];
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              project_id: pid,
              current_revision_id: rec?.current_revision_id ?? null,
              current_project_version: rec?.version ?? 1,
              revisions: revisionsByProject[pid] || [],
            }),
          });
        }

        const rlMatch = pathname.match(/^\/api\/projects\/([^/]+)\/review-links$/);
        if (rlMatch) {
          const pid = rlMatch[1];
          if (method === "GET") {
            const links =
              pid === "proj-e2e-fb-1" && reviewLinksCreated
                ? [
                    {
                      id: "crl_e2e_fb_1",
                      project_id: pid,
                      snapshot_version: 1,
                      snapshot_hash: "c".repeat(64),
                      snapshot_is_latest: true,
                      status: reviewResponses.length ? "changes_requested" : "pending",
                      effective_status: reviewResponses.length ? "changes_requested" : "pending",
                      expires_at: "2026-12-30T10:00:00Z",
                      revoked_at: null,
                      replaced_by_id: null,
                      latest_response_at: reviewResponses.length ? "2026-12-13T11:00:00Z" : null,
                      created_at: "2026-12-13T10:30:00Z",
                      updated_at: "2026-12-13T11:00:00Z",
                      snapshot_payload: {
                        project_title: "Phase 2 Alpha Portal",
                        project_type: "Web Portal",
                        review_instructions: "",
                        project_overview: "Overview for Phase 2 Alpha Portal",
                        project_objectives: ["Deliver portal"],
                        requirements: [],
                        deliverables: [],
                        decisions_for_review: [],
                        constraints_and_deadlines: [],
                        responsibilities: [],
                      },
                      responses: reviewResponses,
                    },
                  ]
                : [];
            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({
                project_id: pid,
                current_project_version: 1,
                review_links: links,
              }),
            });
          }
          if (method === "POST") {
            reviewLinksCreated = true;
            const linkRecord = {
              id: "crl_e2e_fb_1",
              project_id: pid,
              snapshot_version: 1,
              snapshot_hash: "c".repeat(64),
              snapshot_is_latest: true,
              status: "pending",
              effective_status: "pending",
              expires_at: "2026-12-30T10:00:00Z",
              revoked_at: null,
              replaced_by_id: null,
              latest_response_at: null,
              created_at: "2026-12-13T10:30:00Z",
              updated_at: "2026-12-13T10:30:00Z",
              snapshot_payload: {
                project_title: "Phase 2 Alpha Portal",
                project_type: "Web Portal",
                review_instructions: "",
                project_overview: "Overview for Phase 2 Alpha Portal",
                project_objectives: ["Deliver portal"],
                requirements: [],
                deliverables: [],
                decisions_for_review: [],
                constraints_and_deadlines: [],
                responsibilities: [],
              },
              responses: [],
            };
            return route.fulfill({
              status: 201,
              contentType: "application/json",
              body: JSON.stringify({
                review_link: linkRecord,
                raw_token: shareRawToken,
                share_fragment_path: `/review#token=${shareRawToken}`,
              }),
            });
          }
        }

        if (pathname === "/api/public/reviews/inspect" && method === "POST") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              review_id: "crl_e2e_fb_1",
              status: reviewResponses.length ? "changes_requested" : "pending",
              snapshot_version: 1,
              snapshot_hash: "c".repeat(64),
              snapshot_is_latest: true,
              expires_at: "2026-12-30T10:00:00Z",
              created_at: "2026-12-13T10:30:00Z",
              latest_response_at: null,
              snapshot_payload: {
                project_title: "Phase 2 Alpha Portal",
                project_type: "Web Portal",
                review_instructions: "",
                project_overview: "Overview for Phase 2 Alpha Portal",
                project_objectives: ["Deliver portal"],
                requirements: [
                  {
                    id: "REQ-001",
                    title: "Secure SSO",
                    description: "Provide single sign-on authentication.",
                    category: "functional",
                    status: "CONFIRMED",
                    evidence_quote: "secure SSO",
                  },
                ],
                deliverables: [
                  {
                    id: "DEL-001",
                    title: "SSO Auth Module",
                    status_label: "Confirmed Scope",
                    confirmed: true,
                    estimated_hours: null,
                  },
                ],
                decisions_for_review: [],
                constraints_and_deadlines: [],
                responsibilities: [],
              },
              responses: reviewResponses,
            }),
          });
        }

        if (pathname === "/api/public/reviews/respond" && method === "POST") {
          const payload = JSON.parse(req.postData() || "{}");
          const createdResp = {
            id: `crr_e2e_${reviewResponses.length + 1}`,
            review_link_id: "crl_e2e_fb_1",
            snapshot_hash: "c".repeat(64),
            response_type: payload.response_type || "request_changes",
            client_display_name: payload.client_display_name || "Client Reviewer",
            comment: payload.comment || "",
            target_item_type: payload.target_item_type || "overall",
            target_item_id: payload.target_item_id ?? null,
            applied_to_ledger: false,
            applied_at: null,
            created_at: `2026-12-13T10:4${reviewResponses.length}:00Z`,
          };
          reviewResponses.push(createdResp);
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              ok: true,
              duplicate: false,
              review_status: "changes_requested",
              response: createdResp,
            }),
          });
        }

        const fbAnalyzeMatch = pathname.match(/^\/api\/projects\/([^/]+)\/feedback\/analyze$/);
        if (fbAnalyzeMatch && method === "POST") {
          const pid = fbAnalyzeMatch[1];
          feedbackAnalyzeCalls += 1;
          const body = JSON.parse(req.postData() || "{}");
          const selectedId = body.response_ids[0];
          const src = reviewResponses.find((r) => r.id === selectedId) || reviewResponses[0];
          const batchId = "fbat_e2e_1";
          const newProps = [
            {
              id: "fprop_e2e_1",
              project_id: pid,
              owner_id: TEST_USER_ID,
              batch_id: batchId,
              source_response_id: src.id,
              source_review_link_id: "crl_e2e_fb_1",
              source_snapshot_hash: "c".repeat(64),
              verbatim_quote: "add CSV export",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "add_deliverable",
              target_entity_id: null,
              proposed_title: "Add CSV export deliverable",
              proposed_description: "Export scoping report as CSV.",
              rationale: "Requested explicitly in client feedback.",
              impact_summary: "Adds CSV serializer deliverable.",
              owner_status: "pending",
              owner_edited_title: null,
              owner_edited_description: null,
              owner_confirmation_note: "",
              linked_decision_id: null,
              created_at: "2026-12-13T11:00:00Z",
              updated_at: "2026-12-13T11:00:00Z",
              source_comment: src.comment,
              source_client_display_name: src.client_display_name,
              source_response_type: src.response_type,
              source_target_item_type: src.target_item_type,
              source_target_item_id: src.target_item_id,
              source_created_at: src.created_at,
            },
            {
              id: "fprop_e2e_2",
              project_id: pid,
              owner_id: TEST_USER_ID,
              batch_id: batchId,
              source_response_id: src.id,
              source_review_link_id: "crl_e2e_fb_1",
              source_snapshot_hash: "c".repeat(64),
              verbatim_quote: "move launch to July 10",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "modify_constraint",
              target_entity_id: null,
              proposed_title: "Shift launch deadline to July 10",
              proposed_description: "Adjust delivery timeline milestone.",
              rationale: "Client specified new target launch date.",
              impact_summary: "Extends delivery schedule.",
              owner_status: "pending",
              owner_edited_title: null,
              owner_edited_description: null,
              owner_confirmation_note: "",
              linked_decision_id: null,
              created_at: "2026-12-13T11:00:01Z",
              updated_at: "2026-12-13T11:00:01Z",
              source_comment: src.comment,
              source_client_display_name: src.client_display_name,
              source_response_type: src.response_type,
              source_target_item_type: src.target_item_type,
              source_target_item_id: src.target_item_id,
              source_created_at: src.created_at,
            },
            {
              id: "fprop_e2e_3",
              project_id: pid,
              owner_id: TEST_USER_ID,
              batch_id: batchId,
              source_response_id: src.id,
              source_review_link_id: "crl_e2e_fb_1",
              source_snapshot_hash: "c".repeat(64),
              verbatim_quote: "audit retention 7 years",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "add_requirement",
              target_entity_id: "REQ-001",
              proposed_title: "Enforce 7-year audit log retention",
              proposed_description: "Retain SSO audit records for 7 years.",
              rationale: "Compliance requirement raised by reviewer.",
              impact_summary: "Expands SSO storage retention.",
              owner_status: "pending",
              owner_edited_title: null,
              owner_edited_description: null,
              owner_confirmation_note: "",
              linked_decision_id: null,
              created_at: "2026-12-13T11:00:02Z",
              updated_at: "2026-12-13T11:00:02Z",
              source_comment: src.comment,
              source_client_display_name: src.client_display_name,
              source_response_type: src.response_type,
              source_target_item_type: src.target_item_type,
              source_target_item_id: src.target_item_id,
              source_created_at: src.created_at,
            },
          ];
          for (const np of newProps) {
            proposalsById.set(np.id, np);
          }
          proposalsByProject[pid] = newProps;
          const batchSummary = {
            id: batchId,
            project_id: pid,
            owner_id: TEST_USER_ID,
            base_revision_id: `rev_${pid}_1`,
            base_project_version: 1,
            base_state_hash: projectRecords[pid].state_hash,
            model_name: "gemini-3.5-flash-lite",
            usage_metadata: null,
            status: "completed",
            response_ids: [src.id],
            proposal_count: 3,
            verified_count: 3,
            pending_count: 3,
            accepted_count: 0,
            edited_count: 0,
            rejected_count: 0,
            created_at: "2026-12-13T11:00:00Z",
          };
          batchesByProject[pid] = [batchSummary];
          return route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({
              batch: batchSummary,
              proposals: newProps,
              rejected_ungrounded_count: 0,
            }),
          });
        }

        const fbBatchesMatch = pathname.match(/^\/api\/projects\/([^/]+)\/feedback\/batches$/);
        if (fbBatchesMatch && method === "GET") {
          const pid = fbBatchesMatch[1];
          const props = proposalsByProject[pid] || [];
          const batches = (batchesByProject[pid] || []).map((b) => ({
            ...b,
            pending_count: props.filter((p) => p.owner_status === "pending").length,
            accepted_count: props.filter((p) => p.owner_status === "accepted").length,
            edited_count: props.filter((p) => p.owner_status === "edited").length,
            rejected_count: props.filter((p) => p.owner_status === "rejected").length,
          }));
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ project_id: pid, batches }),
          });
        }

        const fbBatchDetailMatch = pathname.match(/^\/api\/projects\/([^/]+)\/feedback\/batches\/([^/]+)$/);
        if (fbBatchDetailMatch && method === "GET") {
          const [, pid, bid] = fbBatchDetailMatch;
          const batch = (batchesByProject[pid] || []).find((b) => b.id === bid);
          if (!batch) {
            return route.fulfill({
              status: 404,
              contentType: "application/json",
              body: JSON.stringify({ detail: { message: "Feedback batch not found" } }),
            });
          }
          const props = (proposalsByProject[pid] || []).filter((p) => p.batch_id === bid);
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              batch: {
                ...batch,
                pending_count: props.filter((p) => p.owner_status === "pending").length,
                accepted_count: props.filter((p) => p.owner_status === "accepted").length,
                edited_count: props.filter((p) => p.owner_status === "edited").length,
                rejected_count: props.filter((p) => p.owner_status === "rejected").length,
              },
              source_responses: reviewResponses,
              proposals: props,
            }),
          });
        }

        const triageMatch = pathname.match(/^\/api\/projects\/([^/]+)\/feedback\/proposals\/([^/]+)$/);
        if (triageMatch && method === "PATCH") {
          const [, pid, propId] = triageMatch;
          const existing = proposalsById.get(propId);
          if (!existing || existing.project_id !== pid) {
            return route.fulfill({
              status: 404,
              contentType: "application/json",
              body: JSON.stringify({ detail: { message: "Proposal not found" } }),
            });
          }
          const body = JSON.parse(req.postData() || "{}");
          const isEdited = body.status === "edited";
          const updated = {
            ...existing,
            owner_status: body.status,
            owner_edited_title: isEdited ? body.edited_title : existing.owner_edited_title,
            owner_edited_description: isEdited
              ? body.edited_description
              : existing.owner_edited_description,
            owner_confirmation_note: isEdited
              ? (body.confirmation_note ?? existing.owner_confirmation_note)
              : (body.confirmation_note || existing.owner_confirmation_note),
          };
          proposalsById.set(propId, updated);
          proposalsByProject[pid] = (proposalsByProject[pid] || []).map((p) =>
            p.id === propId ? updated : p
          );
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ proposal: updated }),
          });
        }

        const genDraftMatch = pathname.match(
          /^\/api\/projects\/([^/]+)\/feedback\/batches\/([^/]+)\/generate-draft$/
        );
        if (genDraftMatch && method === "POST") {
          const [, pid, bid] = genDraftMatch;
          const reqBody = JSON.parse(req.postData() || "{}");
          const rec = projectRecords[pid];
          const batchSummary = (batchesByProject[pid] || []).find((b) => b.id === bid);
          if (
            batchSummary &&
            rec.version !== batchSummary.base_project_version &&
            !reqBody.allow_stale_batch_rebase
          ) {
            return route.fulfill({
              status: 409,
              contentType: "application/json",
              body: JSON.stringify({
                detail: {
                  code: "STALE_FEEDBACK_BATCH",
                  message: "Project working state changed since feedback batch creation.",
                },
              }),
            });
          }
          draftGenerateCalls += 1;
          const baselineSnapshot = JSON.parse(JSON.stringify(rec.state));
          const nextState = JSON.parse(JSON.stringify(rec.state));
          nextState.analysis.requirements.push({
            id: "REQ-002",
            title: "CSV Analytics Export",
            description: "Export analytics reports to CSV.",
            category: "deliverable",
            status: "CONFIRMED",
            proposed_status: "CONFIRMED",
            evidence_quote: "add CSV export",
            evidence_matches: [],
            evidence_verified: true,
            verification_note: "Verified from client review response crr_e2e_1.",
            explanation: "Requested by client reviewer.",
            priority: "MEDIUM",
            manually_reviewed: true,
            evidence_source: "client_feedback",
            feedback_provenance: {
              batch_id: bid,
              proposal_id: "fprop_e2e_1",
              source_response_id: "crr_e2e_1",
              source_review_link_id: "crl_e2e_fb_1",
              source_snapshot_hash: "c".repeat(64),
              verbatim_quote: "add CSV export",
              quote_verified: true,
              owner_status: "accepted",
            },
          });
          nextState.editableBrief.confirmed_deliverables = [
            "SSO Auth Module",
            "[REQ-002] CSV Analytics Export: Export analytics reports to CSV.",
          ];
          nextState.editableBrief.constraints_and_deadlines = [
            "Target Launch: July 10",
          ];
          nextState.checklist.push({
            id: "DEL-002",
            title: "CSV Analytics Export",
            confirmed: true,
            status_label: "Confirmed",
            source_requirement_id: "REQ-002",
            completed: false,
            estimated_hours: 6,
          });
          activeDraftSnapshot = nextState;
          const nextRevNum = (revisionsByProject[pid]?.length || 0) + 1;
          const draftId = `rev_e2e_draft_${nextRevNum}`;
          const reviewMetadata = {
            batch_id: bid,
            revision_summary:
              "Added REQ-002 CSV Export and updated Launch target to July 10.",
            applied_proposal_ids: ["fprop_e2e_1", "fprop_e2e_2"],
            skipped_proposals: [
              {
                proposal_id: "fprop_e2e_3",
                code: "NO_APPLIED_DELTA",
                reason: "Audit retention was rejected by owner.",
              },
            ],
            skipped_operations: [],
            reapproval_decision_ids: ["DEC-001"],
            deliverable_changes: [
              {
                deliverable_id: "REQ-002",
                title: "CSV Analytics Export",
                action: "added",
                estimated_hours: 6,
                source_proposal_id: "fprop_e2e_1",
              },
            ],
            warnings: reqBody.allow_stale_batch_rebase
              ? [`Rebased feedback batch ${bid} onto current working v${rec.version}.`]
              : [],
            source_snapshot_warnings: [],
            readiness_before: {
              overall_score: 74,
              raw_score: 74,
              classification: "Ready for Estimation",
              insufficiently_assessed: false,
              blocker_cap_applied: false,
              blocker_reasons: [],
              open_high_risks: 0,
              open_medium_risks: 0,
              open_low_risks: 0,
              unresolved_decisions_count: 0,
              confirmed_decisions_count: 1,
              dimensions: [],
              risks: [],
            },
            readiness_after: {
              overall_score: 82,
              raw_score: 82,
              classification: "Ready for Estimation",
              insufficiently_assessed: false,
              blocker_cap_applied: false,
              blocker_reasons: [],
              open_high_risks: 0,
              open_medium_risks: 0,
              open_low_risks: 0,
              unresolved_decisions_count: 0,
              confirmed_decisions_count: 1,
              dimensions: [],
              risks: [],
            },
            stale_batch_rebase_used: Boolean(reqBody.allow_stale_batch_rebase),
          };
          const draftHeader = {
            id: draftId,
            project_id: pid,
            owner_id: TEST_USER_ID,
            revision_number: nextRevNum,
            revision_kind: "feedback_rerun",
            status: "draft",
            label: reqBody.label || `Feedback Update Draft #${nextRevNum}`,
            snapshot_project_name: rec.project_name,
            snapshot_project_type: rec.project_type,
            snapshot_snippet: rec.snippet,
            snapshot_readiness_score: 82,
            snapshot_readiness_classification: "Ready for Estimation",
            snapshot_unresolved_decisions: 0,
            snapshot_total_decisions: 1,
            parent_revision_id: rec.current_revision_id,
            restored_from_revision_id: null,
            base_project_version: rec.version,
            base_state_hash: rec.state_hash,
            base_snapshot_schema_version: 1,
            base_snapshot_state: baselineSnapshot,
            base_project_metadata: {
              project_name: rec.project_name,
              project_type: rec.project_type,
              snippet: rec.snippet,
              version: rec.version,
              state_hash: rec.state_hash,
              current_revision_id: rec.current_revision_id,
              readiness_score: 74,
              readiness_classification: "Ready for Estimation",
              unresolved_decisions: 0,
              total_decisions: 1,
              is_example: false,
              schema_version: 1,
            },
            review_metadata: reviewMetadata,
            snapshot_schema_version: 1,
            snapshot_state: nextState,
            snapshot_hash: "e".repeat(64),
            created_at: "2026-12-13T11:35:00Z",
            approved_at: null,
            approved_by: null,
            discarded_at: null,
            discarded_by: null,
          };
          revisionsByProject[pid] = [draftHeader, ...(revisionsByProject[pid] || [])];
          return route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({
              revision: draftHeader,
              revision_summary: reviewMetadata.revision_summary,
              applied_proposal_ids: reviewMetadata.applied_proposal_ids,
              skipped_proposals: reviewMetadata.skipped_proposals,
              skipped_operations: [],
              added_requirement_ids: ["REQ-002"],
              modified_requirement_ids: [],
              removed_requirement_ids: [],
              deliverable_changes: reviewMetadata.deliverable_changes,
              readiness_before: reviewMetadata.readiness_before,
              readiness_after: reviewMetadata.readiness_after,
              reapproval_decision_ids: reviewMetadata.reapproval_decision_ids,
              brief_merge_conflicts: [],
              warnings: reviewMetadata.warnings,
            }),
          });
        }

        const compareMatch = pathname.match(
          /^\/api\/projects\/([^/]+)\/revisions\/([^/]+)\/compare$/
        );
        if (compareMatch && method === "GET") {
          const [, pid, revId] = compareMatch;
          const rec = projectRecords[pid];
          const rev = (revisionsByProject[pid] || []).find((r) => r.id === revId);
          if (!rec || !rev) {
            return route.fulfill({
              status: 404,
              contentType: "application/json",
              body: JSON.stringify({ detail: { message: "Revision not found" } }),
            });
          }
          const isStale =
            rev.status === "draft" &&
            (rec.version !== rev.base_project_version ||
              rec.state_hash !== rev.base_state_hash);
          const props = proposalsByProject[pid] || [];
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              project_id: pid,
              current_revision_id: rec.current_revision_id,
              current_project_version: rec.version,
              current_state_hash: rec.state_hash,
              revision: rev,
              baseline_available: Boolean(rev.base_snapshot_state),
              baseline_exact: Boolean(rev.base_snapshot_state),
              baseline_source: rev.base_snapshot_state
                ? "revision_baseline"
                : "unavailable",
              baseline_unavailable_reason: null,
              baseline_state: rev.base_snapshot_state ?? null,
              baseline_project_metadata: rev.base_project_metadata ?? null,
              review_metadata: rev.review_metadata ?? {},
              applied_lineage_proposal_ids:
                rev.review_metadata?.applied_proposal_ids ?? [],
              applied_proposals: props.filter((p) =>
                (rev.review_metadata?.applied_proposal_ids ?? []).includes(p.id)
              ),
              skipped_proposals: props.filter((p) =>
                (rev.review_metadata?.skipped_proposals ?? []).some(
                  (sp: any) => sp.proposal_id === p.id
                )
              ),
              source_responses: reviewResponses.map((r) => ({
                ...r,
                project_id: pid,
                snapshot_version: 1,
              })),
              review_links: [
                {
                  id: "crl_e2e_fb_1",
                  snapshot_version: 1,
                  snapshot_hash: "c".repeat(64),
                  created_at: "2026-12-13T10:30:00Z",
                  expires_at: "2026-12-30T10:00:00Z",
                  revoked_at: null,
                },
              ],
              is_stale_draft: isStale,
              stale_reasons: isStale
                ? [
                    `Project working version advanced from v${rev.base_project_version} to v${rec.version} after this draft was generated.`,
                  ]
                : [],
              lineage_mismatch_warning: null,
            }),
          });
        }

        const discardMatch = pathname.match(
          /^\/api\/projects\/([^/]+)\/revisions\/([^/]+)\/discard$/
        );
        if (discardMatch && method === "POST") {
          const [, pid, revId] = discardMatch;
          const rev = (revisionsByProject[pid] || []).find((r) => r.id === revId);
          if (rev) {
            rev.status = "discarded";
            rev.discarded_at = "2026-12-13T11:37:00Z";
          }
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ revision: rev }),
          });
        }

        const approveMatch = pathname.match(
          /^\/api\/projects\/([^/]+)\/revisions\/([^/]+)\/approve$/
        );
        if (approveMatch && method === "POST") {
          const [, pid, revId] = approveMatch;
          const rec = projectRecords[pid];
          const approvedRev = (revisionsByProject[pid] || []).find((r) => r.id === revId);
          if (approvedRev && rec.version !== approvedRev.base_project_version) {
            return route.fulfill({
              status: 409,
              contentType: "application/json",
              body: JSON.stringify({
                detail: {
                  code: "STALE_DRAFT",
                  message: "Project working state changed after this draft was created.",
                  server_project: rec,
                },
              }),
            });
          }
          if (approvedRev && activeDraftSnapshot) {
            approvedRev.status = "approved";
            approvedRev.approved_at = "2026-12-13T11:40:00Z";
            approvedRev.approved_by = TEST_USER_ID;
            projectRecords[pid] = {
              ...rec,
              version: Number(rec.version) + 1,
              state_hash: approvedRev.snapshot_hash,
              current_revision_id: revId,
              readiness_score: 82,
              state: approvedRev.snapshot_state || activeDraftSnapshot,
            };
            for (const prop of proposalsByProject[pid] || []) {
              if (prop.owner_status === "accepted" || prop.owner_status === "edited") {
                prop.incorporated_revision_id = revId;
              }
            }
          }
            return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              project: projectRecords[pid],
              revision: approvedRev,
            }),
          });
        }

        const restoreMatch = pathname.match(
          /^\/api\/projects\/([^/]+)\/revisions\/([^/]+)\/restore$/
        );
        if (restoreMatch && method === "POST") {
          const [, pid, revId] = restoreMatch;
          const rec = projectRecords[pid];
          const targetRev = (revisionsByProject[pid] || []).find(
            (r) => r.id === revId
          );
          if (!rec || !targetRev || targetRev.status !== "approved") {
            return route.fulfill({
              status: 404,
              contentType: "application/json",
              body: JSON.stringify({
                detail: { message: "Approved historical revision not found" },
              }),
            });
          }
          const reqBody = JSON.parse(req.postData() || "{}");
          const nextRevNum = (revisionsByProject[pid]?.length || 0) + 1;
          const restoredState = JSON.parse(
            JSON.stringify(targetRev.snapshot_state || rec.state)
          );
          const restoredRev = {
            id: `rev_e2e_restore_${nextRevNum}`,
            project_id: pid,
            owner_id: TEST_USER_ID,
            revision_number: nextRevNum,
            revision_kind: "restore",
            status: "approved",
            label:
              reqBody.label ||
              `Restored from Revision #${targetRev.revision_number}`,
            snapshot_project_name: targetRev.snapshot_project_name,
            snapshot_project_type: targetRev.snapshot_project_type,
            snapshot_snippet: targetRev.snapshot_snippet,
            snapshot_readiness_score: targetRev.snapshot_readiness_score,
            snapshot_readiness_classification:
              targetRev.snapshot_readiness_classification,
            snapshot_unresolved_decisions:
              targetRev.snapshot_unresolved_decisions,
            snapshot_total_decisions: targetRev.snapshot_total_decisions,
            parent_revision_id: rec.current_revision_id,
            restored_from_revision_id: targetRev.id,
            base_project_version: rec.version,
            base_state_hash: rec.state_hash,
            snapshot_schema_version: 1,
            snapshot_state: restoredState,
            snapshot_hash: targetRev.snapshot_hash,
            created_at: "2026-12-13T11:45:00Z",
            approved_at: "2026-12-13T11:45:00Z",
            approved_by: TEST_USER_ID,
            discarded_at: null,
            discarded_by: null,
          };
          revisionsByProject[pid] = [
            restoredRev,
            ...(revisionsByProject[pid] || []),
          ];
          projectRecords[pid] = {
            ...rec,
            version: Number(rec.version) + 1,
            state_hash: targetRev.snapshot_hash,
            current_revision_id: restoredRev.id,
            readiness_score: targetRev.snapshot_readiness_score,
            readiness_classification:
              targetRev.snapshot_readiness_classification,
            state: restoredState,
          };
          return route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({
              project: projectRecords[pid],
              revision: restoredRev,
            }),
          });
        }

        return route.fallback();
      });
    };

    await installApiHandler(context);

    // 1. Owner signs in, opens Alpha project, goes to /brief -> Share for review -> creates link
    await page.goto(`${nextBaseUrl}/login`);
    await page.getByLabel(/Email address/i).fill(TEST_USER_EMAIL);
    await page.getByLabel(/^Password$/i).fill("StrongPass123!");
    await page.getByRole("button", { name: /^Sign In$/i }).click();
    await expect(page).toHaveURL(`${nextBaseUrl}/projects`);

    await page.getByTestId("project-row-proj-e2e-fb-1").getByRole("button", { name: /Open Project/i }).click();
    await expect(page).toHaveURL(/\/dashboard|\/workspace/);
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Project Brief/i }).click();
    await expect(page).toHaveURL(`${nextBaseUrl}/brief`);

    // Verify initial Revision #1 is established cleanly before sharing
    await page.getByTestId("toggle-revisions-panel-btn").click();
    await expect(page.getByTestId("revision-row-1")).toContainText("Initial Approved Revision");
    await expect(page.getByTestId("revision-row-1")).toContainText("Current Approved");
    await page.getByTestId("toggle-revisions-panel-btn").click();

    await page.getByTestId("share-for-review-btn").click();
    await page.getByTestId("create-review-link-btn").click();
    await expect(page.getByTestId("newly-issued-review-link-box")).toContainText(`/review#token=${shareRawToken}`);

    // 2. Public client submits multiple comments on /review#token=... (ZERO Gemini calls)
    const clientCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await installApiHandler(clientCtx);
    const cPage = await clientCtx.newPage();
    await cPage.goto(`${nextBaseUrl}/review#token=${shareRawToken}`);
    await expect(cPage.getByTestId("public-client-review-portal")).toBeVisible();

    await cPage.getByTestId("review-choice-request_changes").click();
    await cPage.locator("#client-display-name").fill("Jordan PM");
    await cPage.locator("#client-review-comment").fill("Please add CSV export, move launch to July 10, and keep audit retention 7 years.");
    await cPage.getByTestId("submit-client-review-btn").click();
    await expect(cPage.getByTestId("client-submit-receipt")).toBeVisible();

    await cPage.getByTestId("review-choice-comment").click();
    await cPage.locator("#client-review-comment").fill("Everything else looks clear for Sprint 1.");
    await cPage.getByTestId("submit-client-review-btn").click();
    await expect(cPage.getByTestId("client-submit-receipt")).toBeVisible();
    expect(feedbackAnalyzeCalls).toBe(0);
    await clientCtx.close();

    // 3. Owner sees new submissions, selects first, explicitly triggers Analyse Feedback
    await page.getByRole("button", { name: /Refresh Status/i }).click();
    await expect(page.getByTestId("select-feedback-response-crr_e2e_1")).toBeVisible();
    await expect(page.getByTestId("select-feedback-response-crr_e2e_2")).toBeVisible();

    await page.getByTestId("select-feedback-response-crr_e2e_1").check();
    await page.getByTestId("feedback-privacy-checkbox").check();
    await page.getByTestId("analyse-feedback-btn").click();

    await expect(page.getByTestId("feedback-proposal-fprop_e2e_1")).toBeVisible();
    expect(feedbackAnalyzeCalls).toBe(1);
    await expect(page.getByTestId("proposal-source-comment-fprop_e2e_1")).toContainText("add CSV export");

    // 4. Owner accepts one, edits one, and rejects one
    await page.getByTestId("accept-proposal-fprop_e2e_1").click();
    await expect(page.getByTestId("feedback-proposal-fprop_e2e_1")).toContainText("Accepted");

    await page.getByTestId("edit-proposal-fprop_e2e_2").click();
    await page.getByTestId("edit-proposal-title-fprop_e2e_2").fill("Target Launch: July 10");
    await page.getByTestId("save-edit-proposal-fprop_e2e_2").click();
    await expect(page.getByTestId("feedback-proposal-fprop_e2e_2")).toContainText("Target Launch: July 10");

    await page.getByTestId("reject-proposal-fprop_e2e_3").click();
    await expect(page.getByTestId("feedback-proposal-fprop_e2e_3")).toContainText("Rejected");

    // 5. Full browser reload and reopening Alpha preserves persisted triage state from backend with ZERO additional Gemini calls
    await page.getByRole("link", { name: /Project Library/i }).first().click();
    await expect(page).toHaveURL(`${nextBaseUrl}/projects`);
    await page.reload();
    await page.getByTestId("project-row-proj-e2e-fb-1").getByRole("button", { name: /Open Project/i }).click();
    await expect(page).toHaveURL(/\/dashboard|\/workspace/);
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Project Brief/i }).click();
    await expect(page).toHaveURL(`${nextBaseUrl}/brief`);
    await page.getByTestId("share-for-review-btn").click();
    await expect(page.getByTestId("feedback-proposal-fprop_e2e_1")).toContainText("Accepted");
    await expect(page.getByTestId("feedback-proposal-fprop_e2e_2")).toContainText("Target Launch: July 10");
    await expect(page.getByTestId("feedback-proposal-fprop_e2e_3")).toContainText("Rejected");
    expect(feedbackAnalyzeCalls).toBe(1);

    // 5b. Phase 3 + Phase 4: Generate draft, verify live brief NOT silently overwritten, inspect comparison, reload,
    //     guard unsaved edits, handle stale draft after save, discard, rebase-regenerate, approve, reload & restore
    await page.getByTestId("feedback-draft-privacy-checkbox").check();
    await page.getByTestId("generate-feedback-draft-btn").click();
    await expect(page.getByTestId("feedback-generated-draft-preview")).toBeVisible();
    expect(draftGenerateCalls).toBe(1);
    await expect(page.getByTestId("draft-revision-summary")).toContainText("Added REQ-002 CSV Export");
    await expect(page.getByTestId("draft-reapproval-warning")).toContainText("DEC-001");

    // Verify live working brief was NOT silently overwritten before explicit approval
    await expect(page.getByLabel("1. Project Overview")).toHaveValue("Overview for Phase 2 Alpha Portal");
    await expect(page.getByLabel("4. Confirmed Deliverables")).not.toHaveValue(/CSV Analytics Export/);

    // Inspect persistent side-by-side comparison dialog
    await page.getByTestId("open-draft-compare-btn").click();
    await expect(page.getByTestId("revision-comparison-dialog")).toBeVisible();
    await expect(page.getByTestId("compare-baseline-status-badge")).toContainText("Exact Baseline Captured");
    await expect(page.getByTestId("compare-requirements-section")).toContainText("CSV Analytics Export");
    await expect(page.getByTestId("compare-proposals-section")).toContainText("add CSV export");
    await expect(page.getByTestId("compare-skipped-proposals")).toContainText("Audit retention");
    await expect(page.getByTestId("revision-comparison-dialog")).toContainText("82");
    await page.getByLabel("Close revision comparison").click();

    // Full browser reload & reopen: reconstructs exact comparison and open-draft banner with ZERO Gemini calls
    await page.getByRole("link", { name: /Project Library/i }).first().click();
    await expect(page).toHaveURL(`${nextBaseUrl}/projects`);
    await page.reload();
    await page.getByTestId("project-row-proj-e2e-fb-1").getByRole("button", { name: /Open Project/i }).click();
    await expect(page).toHaveURL(/\/dashboard|\/workspace/);
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Project Brief/i }).click();
    await expect(page).toHaveURL(`${nextBaseUrl}/brief`);
    await expect(page.getByTestId("open-draft-workspace-banner")).toBeVisible();
    await page.getByTestId("share-for-review-btn").click();
    await expect(page.getByTestId("feedback-generated-draft-preview")).toBeVisible();
    await expect(page.getByTestId("draft-skipped-proposals")).toContainText("Audit retention");
    expect(draftGenerateCalls).toBe(1);
    expect(feedbackAnalyzeCalls).toBe(1);

    // Make an unsaved brief edit -> review comparison shows unsaved-edit recovery & blocks silent overwrite
    await page.getByLabel("1. Project Overview").fill("Manual owner overview edited after draft.");
    await page.getByTestId("banner-review-open-draft-btn").click();
    await expect(page.getByTestId("compare-unsaved-edits-banner")).toBeVisible();
    await expect(page.getByTestId("compare-approve-draft-btn")).toBeEnabled();
    await page.getByTestId("compare-approve-draft-btn").click();
    await expect(page.getByTestId("compare-action-error")).toContainText("unsaved edits");

    // Save local edits -> draft becomes stale -> Discard -> Regenerate onto new v2 brief -> Explicit Approve
    await page.getByTestId("compare-save-local-edits-btn").click();
    await expect(page.getByTestId("compare-stale-draft-banner")).toBeVisible();
    await expect(page.getByTestId("compare-approve-draft-btn")).toBeDisabled();
    await page.getByTestId("compare-discard-draft-btn").click();
    await expect(page.getByTestId("workspace-revision-lifecycle-notice")).toContainText("Discarded draft Revision #2");

    // Regenerate -> 409 STALE_FEEDBACK_BATCH -> explicit rebase confirmation -> Draft #3
    await page.getByTestId("feedback-draft-privacy-checkbox").check();
    await page.getByTestId("generate-feedback-draft-btn").click();
    await expect(page.getByTestId("confirm-rebase-generate-btn")).toBeVisible();
    await page.getByTestId("confirm-rebase-generate-btn").click();
    await expect(page.getByTestId("feedback-generated-draft-preview")).toBeVisible();
    expect(draftGenerateCalls).toBe(2);

    await page.getByTestId("approve-generated-draft-btn").click();
    await expect(page.getByTestId("feedback-draft-lifecycle-notice")).toContainText("Approved Revision #3");
    await expect(page.getByTestId("proposal-incorporated-badge-fprop_e2e_1")).toBeVisible();
    await expect(page.locator("body")).toContainText("CSV Analytics Export");

    // Step 10: Refresh/reopen after approval and verify persistence across browser reload (ZERO Gemini calls)
    await page.getByRole("link", { name: /Project Library/i }).first().click();
    await expect(page).toHaveURL(`${nextBaseUrl}/projects`);
    await page.reload();
    await page.getByTestId("project-row-proj-e2e-fb-1").getByRole("button", { name: /Open Project/i }).click();
    await expect(page).toHaveURL(/\/dashboard|\/workspace/);
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Project Brief/i }).click();
    await expect(page).toHaveURL(`${nextBaseUrl}/brief`);
    await expect(page.locator("body")).toContainText("CSV Analytics Export");

    // Step 11: Restore Revision #1 -> creates new Revision #4 without destroying history (#1, #2, #3 preserved)
    await page.getByTestId("toggle-revisions-panel-btn").click();
    await expect(page.getByTestId("revision-row-3")).toContainText("Current Approved");
    await expect(page.getByTestId("restore-revision-1-btn")).toBeEnabled();
    await page.getByTestId("restore-revision-1-btn").click();
    await expect(page.getByTestId("revision-action-message")).toContainText("Restored Revision #1 as new approved Revision #4");
    await expect(page.getByTestId("revision-row-4")).toContainText("Restored Snapshot");
    await expect(page.getByTestId("revision-row-4")).toContainText("Current Approved");
    await expect(page.getByTestId("revision-row-3")).toContainText("approved");
    await expect(page.getByTestId("revision-row-2")).toContainText("discarded");
    await expect(page.getByTestId("revision-row-1")).toContainText("approved");
    await expect(page.getByLabel("4. Confirmed Deliverables")).not.toHaveValue(/CSV Analytics Export/);
    expect(draftGenerateCalls).toBe(2);
    expect(feedbackAnalyzeCalls).toBe(1);

    // 6. Other project (Beta) cannot see Alpha's proposals
    await page.getByRole("link", { name: /Project Library/i }).first().click();
    await expect(page).toHaveURL(`${nextBaseUrl}/projects`);
    await page.getByTestId("project-row-proj-e2e-fb-2").getByRole("button", { name: /Open Project/i }).click();
    await expect(page).toHaveURL(/\/dashboard|\/workspace/);
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Project Brief/i }).click();
    await expect(page).toHaveURL(`${nextBaseUrl}/brief`);
    await page.getByTestId("share-for-review-btn").click();
    await expect(page.getByTestId("feedback-batches-empty")).toBeVisible();
    await expect(page.getByTestId("feedback-proposal-fprop_e2e_1")).toHaveCount(0);

    await context.close();
  });
});
