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
      NEXT_TSCONFIG_PATH: E2E_TSCONFIG_NAME,
      NEXT_PUBLIC_SUPABASE_URL: mockBaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_e2e_test_only",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      NEXT_PUBLIC_API_BASE_URL: mockBaseUrl,
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
      PORT: String(nextPort),
      HOSTNAME: "127.0.0.1",
    };

    const buildRes = (() => {
      try {
        return spawnSync(process.execPath, [nextBin, "build"], {
          cwd: TEST_PROJECT_DIR,
          env: serverEnv,
          stdio: "pipe",
        });
      } finally {
        fs.rmSync(tempTsconfigPath, { force: true });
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
    });
    fs.rmSync(path.join(TEST_PROJECT_DIR, E2E_TSCONFIG_NAME), {
      force: true,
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
});
