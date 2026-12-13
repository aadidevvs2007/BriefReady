import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { PGlite } from "@electric-sql/pglite";

const MIGRATION_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/001_init_profiles_and_projects.sql"
);
const MIGRATION_002_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/002_client_review_links.sql"
);
const MIGRATION_003_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/003_harden_client_review_permissions.sql"
);
const MIGRATION_004_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/004_enable_server_gateway_review_rpc.sql"
);
const MIGRATION_005_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/005_restrict_review_rpc_to_server_gateway.sql"
);
const MIGRATION_006_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/006_restrict_trigger_function_execution.sql"
);

const USER_A_ID = "11111111-1111-4111-8111-111111111111";
const USER_B_ID = "22222222-2222-4222-8222-222222222222";

async function setupSupabasePostgresMock(): Promise<PGlite> {
  const db = new PGlite();

  // Simulate realistic Supabase PostgreSQL role, schema USAGE, default table grants, and auth.uid() defaults
  await db.exec(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin noinherit;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin noinherit;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role service_role nologin noinherit bypassrls;
      end if;
    end $$;

    -- Supabase default public schema USAGE permissions (do NOT strip anon schema USAGE)
    grant usage on schema public to public, anon, authenticated, service_role;

    -- Simulate permissive default table privileges in schema public before running our migration
    -- so tests prove the migration explicitly strips unwanted anon and service_role table privileges.
    alter default privileges in schema public
      grant select, insert, update, delete on tables to anon, authenticated, service_role;

    create schema if not exists auth;
    grant usage on schema auth to authenticated, anon, service_role;

    create table if not exists auth.users (
      id uuid primary key,
      email text,
      raw_user_meta_data jsonb not null default '{}'::jsonb
    );

    create or replace function auth.uid()
    returns uuid
    language sql
    stable
    as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
  `);

  const migrationSql = readFileSync(MIGRATION_PATH, "utf-8");
  const migration002Sql = readFileSync(MIGRATION_002_PATH, "utf-8");
  const migration003Sql = readFileSync(MIGRATION_003_PATH, "utf-8");
  await db.exec(migrationSql);
  await db.exec(migration002Sql);
  await db.exec(migration003Sql);
  return db;
}

describe("Supabase Migration PostgreSQL Security, Privileges, Triggers & RLS", () => {
  let db: PGlite;

  beforeEach(async () => {
    db = await setupSupabasePostgresMock();
  });

  afterEach(async () => {
    await db.close();
  });

  it("preserves schema USAGE while stripping unwanted anon/service_role grants and granting least-privilege permissions to authenticated", async () => {
    // 1. Verify schema usage for authenticated (and preserved existing Supabase schema usage)
    const schemaCheck = await db.query<{
      anon_usage: boolean;
      auth_usage: boolean;
    }>(`
      select
        has_schema_privilege('anon', 'public', 'USAGE') as anon_usage,
        has_schema_privilege('authenticated', 'public', 'USAGE') as auth_usage;
    `);
    expect(schemaCheck.rows[0].auth_usage).toBe(true);
    expect(schemaCheck.rows[0].anon_usage).toBe(true);

    // 2. Verify public.profiles privileges: anon & service_role have NONE; authenticated has ONLY SELECT, INSERT, UPDATE (no DELETE)
    const profilesPrivs = await db.query<{
      grantee: string;
      privilege_type: string;
    }>(`
      select grantee, privilege_type
      from information_schema.table_privileges
      where table_schema = 'public'
        and table_name = 'profiles'
        and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
      order by grantee, privilege_type;
    `);
    expect(
      profilesPrivs.rows.filter((r) => r.grantee === "anon")
    ).toEqual([]);
    expect(
      profilesPrivs.rows.filter((r) => r.grantee === "service_role")
    ).toEqual([]);
    expect(
      profilesPrivs.rows
        .filter((r) => r.grantee === "authenticated")
        .map((r) => r.privilege_type)
        .sort()
    ).toEqual(["INSERT", "SELECT", "UPDATE"]);

    // 3. Verify public.projects privileges: anon & service_role have NONE; authenticated has ONLY SELECT, INSERT, UPDATE, DELETE
    const projectsPrivs = await db.query<{
      grantee: string;
      privilege_type: string;
    }>(`
      select grantee, privilege_type
      from information_schema.table_privileges
      where table_schema = 'public'
        and table_name = 'projects'
        and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
      order by grantee, privilege_type;
    `);
    expect(
      projectsPrivs.rows.filter((r) => r.grantee === "anon")
    ).toEqual([]);
    expect(
      projectsPrivs.rows.filter((r) => r.grantee === "service_role")
    ).toEqual([]);
    expect(
      projectsPrivs.rows
        .filter((r) => r.grantee === "authenticated")
        .map((r) => r.privilege_type)
        .sort()
    ).toEqual(["DELETE", "INSERT", "SELECT", "UPDATE"]);

    // 4. Verify FORCE ROW LEVEL SECURITY is enabled on both tables
    const rlsFlags = await db.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(`
      select relname, relrowsecurity, relforcerowsecurity
      from pg_class
      where relnamespace = 'public'::regnamespace
        and relname in ('profiles', 'projects')
      order by relname;
    `);
    expect(rlsFlags.rows).toEqual([
      { relname: "profiles", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "projects", relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it("runs the signup trigger automatically on auth.users insert and enforces anon denial and profile delete protections", async () => {
    // Insert two users in auth.users -> triggers handle_new_user() automatically
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1, 'alice@example.com', '{"display_name": "Alice Rivera"}'::jsonb),
              ($2, 'bob@example.com', '{}'::jsonb);`,
      [USER_A_ID, USER_B_ID]
    );

    const triggered = await db.query<{ id: string; display_name: string }>(
      `select id::text, display_name from public.profiles order by id;`
    );
    expect(triggered.rows).toEqual([
      { id: USER_A_ID, display_name: "Alice Rivera" },
      { id: USER_B_ID, display_name: "bob" },
    ]);

    // Anonymous role cannot access either table even with schema USAGE
    await expect(
      db.transaction(async (tx) => {
        await tx.exec("set local role anon;");
        await tx.query("select * from public.profiles;");
      })
    ).rejects.toThrow(/permission denied/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec("set local role anon;");
        await tx.query("select * from public.projects;");
      })
    ).rejects.toThrow(/permission denied/i);

    // service_role also has no application-table privileges
    await expect(
      db.transaction(async (tx) => {
        await tx.exec("set local role service_role;");
        await tx.query("select * from public.projects;");
      })
    ).rejects.toThrow(/permission denied/i);

    // Authenticated user A can SELECT and UPDATE own profile, but CANNOT DELETE own profile
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const visibleProfiles = await tx.query<{ id: string; display_name: string }>(
        `select id::text, display_name from public.profiles;`
      );
      expect(visibleProfiles.rows).toEqual([
        { id: USER_A_ID, display_name: "Alice Rivera" },
      ]);

      await tx.exec(
        `update public.profiles set display_name = 'Alice Updated' where id = '${USER_A_ID}';`
      );
      const updated = await tx.query<{ display_name: string }>(
        `select display_name from public.profiles where id = '${USER_A_ID}';`
      );
      expect(updated.rows[0].display_name).toBe("Alice Updated");
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(`delete from public.profiles where id = '${USER_A_ID}';`);
      })
    ).rejects.toThrow(/permission denied/i);
  });

  it("allows owner CRUD on public.projects while blocking unauthenticated access and cross-user reads/writes", async () => {
    await db.query(
      `insert into auth.users (id, email) values ($1, 'alice@example.com'), ($2, 'bob@example.com');`,
      [USER_A_ID, USER_B_ID]
    );

    // Unauthenticated (no sub claim) cannot read or write projects
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '', true); set local role authenticated;`
      );
      const rows = await tx.query(`select * from public.projects;`);
      expect(rows.rows).toEqual([]);
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '', true); set local role authenticated;`
        );
        await tx.query(
          `insert into public.projects (id, owner_id, project_name, state)
           values ('unauth-1', '${USER_A_ID}', 'Bypass', '{}'::jsonb);`
        );
      })
    ).rejects.toThrow(/row-level security policy/i);

    // User A inserts and updates their own project
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`
        insert into public.projects (id, owner_id, project_name, project_type, snippet, readiness_score, state)
        values ('proj-a-1', '${USER_A_ID}', 'Alice Portal', 'Web App', 'Portal spec', 75, '{"analysis":{"analysis_id":"proj-a-1"}}'::jsonb);
      `);
      const owned = await tx.query<{ id: string; project_name: string }>(
        `select id, project_name from public.projects;`
      );
      expect(owned.rows).toEqual([
        { id: "proj-a-1", project_name: "Alice Portal" },
      ]);
    });

    // User B cannot SELECT, UPDATE, DELETE, or spoof owner_id on User A's project
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      const visibleToBob = await tx.query(`select * from public.projects;`);
      expect(visibleToBob.rows).toEqual([]);

      const updateRes = await tx.query(
        `update public.projects set project_name = 'Hijacked' where id = 'proj-a-1' returning id;`
      );
      expect(updateRes.rows).toEqual([]);

      const deleteRes = await tx.query(
        `delete from public.projects where id = 'proj-a-1' returning id;`
      );
      expect(deleteRes.rows).toEqual([]);
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `insert into public.projects (id, owner_id, project_name, state)
           values ('proj-spoof', '${USER_A_ID}', 'Spoofed Owner', '{}'::jsonb);`
        );
      })
    ).rejects.toThrow(/row-level security policy/i);

    // Confirm User A's project remained completely intact and deletable by User A
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const stillThere = await tx.query<{ project_name: string }>(
        `select project_name from public.projects where id = 'proj-a-1';`
      );
      expect(stillThere.rows).toEqual([{ project_name: "Alice Portal" }]);

      const deleted = await tx.query<{ id: string }>(
        `delete from public.projects where id = 'proj-a-1' returning id;`
      );
      expect(deleted.rows).toEqual([{ id: "proj-a-1" }]);
    });
  });

  it("can be applied cleanly twice without duplicate object errors", async () => {
    const migrationSql = readFileSync(MIGRATION_PATH, "utf-8");
    const migration002Sql = readFileSync(MIGRATION_002_PATH, "utf-8");
    const migration003Sql = readFileSync(MIGRATION_003_PATH, "utf-8");
    await expect(db.exec(migrationSql)).resolves.toBeDefined();
    await expect(db.exec(migration002Sql)).resolves.toBeDefined();
    await expect(db.exec(migration003Sql)).resolves.toBeDefined();
    await expect(db.exec(migration003Sql)).resolves.toBeDefined();
  });

  it("enforces zero anon/service_role grants, strict owner RLS, column-scoped response updates, and narrow capability RPC rules on client_review_links", async () => {
    // 1. Verify least-privilege table grants on 002/003 tables
    for (const [tableName, expectedAuthPrivs] of [
      ["client_review_links", ["DELETE", "INSERT", "SELECT", "UPDATE"]],
      ["client_review_responses", ["SELECT"]],
    ] as const) {
      const privs = await db.query<{ grantee: string; privilege_type: string }>(`
        select grantee, privilege_type
        from information_schema.table_privileges
        where table_schema = 'public'
          and table_name = '${tableName}'
          and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
        order by grantee, privilege_type;
      `);
      expect(privs.rows.filter((r) => r.grantee === "anon")).toEqual([]);
      expect(privs.rows.filter((r) => r.grantee === "service_role")).toEqual([]);
      expect(
        privs.rows
          .filter((r) => r.grantee === "authenticated")
          .map((r) => r.privilege_type)
          .sort()
      ).toEqual([...expectedAuthPrivs]);
    }

    // Verify column-level UPDATE privileges on client_review_responses (ONLY applied_to_ledger, applied_at)
    const responseColPrivs = await db.query<{
      grantee: string;
      column_name: string;
      privilege_type: string;
    }>(`
      select grantee, column_name, privilege_type
      from information_schema.column_privileges
      where table_schema = 'public'
        and table_name = 'client_review_responses'
        and privilege_type = 'UPDATE'
        and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
      order by grantee, column_name;
    `);
    expect(responseColPrivs.rows).toEqual([
      { grantee: "authenticated", column_name: "applied_at", privilege_type: "UPDATE" },
      { grantee: "authenticated", column_name: "applied_to_ledger", privilege_type: "UPDATE" },
    ]);

    // Verify RLS and FORCE ROW LEVEL SECURITY remain active on both review tables
    const reviewRlsFlags = await db.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(`
      select relname, relrowsecurity, relforcerowsecurity
      from pg_class
      where relnamespace = 'public'::regnamespace
        and relname in ('client_review_links', 'client_review_responses')
      order by relname;
    `);
    expect(reviewRlsFlags.rows).toEqual([
      { relname: "client_review_links", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "client_review_responses", relrowsecurity: true, relforcerowsecurity: true },
    ]);

    // Seed Auth Users + Owner Project
    await db.exec(`
      insert into auth.users (id, email) values
        ('${USER_A_ID}', 'alice@example.com'),
        ('${USER_B_ID}', 'bob@example.com');
    `);
    const snapshotPayload = {
      project_title: "Alice Shared Scope",
      project_type: "SaaS",
      review_instructions: "Review items below.",
      project_overview: "Overview",
      project_objectives: ["Launch v1"],
      requirements: [{ id: "REQ-001", title: "SSO", description: "SAML login", category: "security", status: "CONFIRMED", evidence_quote: "SAML login" }],
      deliverables: [{ id: "DEL-001", title: "SSO Setup", status_label: "Confirmed", confirmed: true, estimated_hours: null }],
      decisions_for_review: [{ id: "DEC-001", title: "IdP choice", category: "Auth", status: "Awaiting Client", clarification_question: "Okta or Azure AD?", decision_summary: "Pick IdP", client_response: "" }],
      constraints_and_deadlines: [],
      responsibilities: [],
    };
    const snapshotHash = createHash("sha256").update(JSON.stringify(snapshotPayload)).digest("hex");
    const rawToken = "test_256bit_secret_capability_token_value_123456";
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`
        insert into public.projects (id, owner_id, project_name, project_type, snippet, version, readiness_score, state)
        values ('proj-rev-1', '${USER_A_ID}', 'Alice Shared Scope', 'SaaS', 'Spec', 1, 72, '{"analysis":{"analysis_id":"proj-rev-1"}}'::jsonb);
      `);
      await tx.query(
        `insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, status, expires_at)
         values ('rev-1', 'proj-rev-1', '${USER_A_ID}', $1, 1, $2, $3::jsonb, 'pending', now() + interval '14 days')`,
        [tokenHash, snapshotHash, JSON.stringify(snapshotPayload)]
      );
    });

    // 2. Anon is blocked from direct table SELECT/INSERT/UPDATE
    await expect(
      db.transaction(async (tx) => {
        await tx.exec("set local role anon;");
        await tx.query("select * from public.client_review_links;");
      })
    ).rejects.toThrow(/permission denied/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec("set local role anon;");
        await tx.query("select * from public.client_review_responses;");
      })
    ).rejects.toThrow(/permission denied/i);

    // 3. Cross-user isolation: User B cannot read or spoof links on User A's project
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      const bobLinks = await tx.query("select * from public.client_review_links;");
      expect(bobLinks.rows).toEqual([]);
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, status, expires_at)
           values ('rev-spoof', 'proj-rev-1', '${USER_B_ID}', '${"b".repeat(64)}', 1, '${"c".repeat(64)}', '{}'::jsonb, 'pending', now() + interval '7 days')`
        );
      })
    ).rejects.toThrow(/row-level security policy/i);

    // 4. Anon RPC behavior: anti-enumeration, target check, comment requirement, idempotency
    await db.transaction(async (tx) => {
      await tx.exec("set local role anon;");

      // Wrong / short token -> identical generic REVIEW_UNAVAILABLE
      const badLookup = await tx.query<{ get_public_client_review: { ok: boolean; code: string } }>(
        `select public.get_public_client_review($1)`,
        ["not-a-hash"]
      );
      expect(badLookup.rows[0].get_public_client_review).toEqual({
        ok: false,
        code: "REVIEW_UNAVAILABLE",
      });

      const validLookup = await tx.query<{
        get_public_client_review: { ok: boolean; review_id: string; snapshot_version: number; snapshot_is_latest: boolean; token_hash?: string };
      }>(`select public.get_public_client_review($1)`, [tokenHash]);
      expect(validLookup.rows[0].get_public_client_review.ok).toBe(true);
      expect(validLookup.rows[0].get_public_client_review.review_id).toBe("rev-1");
      expect(validLookup.rows[0].get_public_client_review.token_hash).toBeUndefined();

      // Reject forged target item not in snapshot_payload
      const forgedTarget = await tx.query<{ submit_public_client_review: { ok: boolean; code: string } }>(
        `select public.submit_public_client_review($1, 'comment', 'Client', 'Ok with item', 'decision', 'DEC-FORGED', 'sub_1')`,
        [tokenHash]
      );
      expect(forgedTarget.rows[0].submit_public_client_review).toEqual({
        ok: false,
        code: "INVALID_TARGET_ITEM",
      });

      // Valid submission + idempotent duplicate replay
      const firstSub = await tx.query<{ submit_public_client_review: { ok: boolean; duplicate: boolean; review_status: string } }>(
        `select public.submit_public_client_review($1, 'comment', 'Priya', 'Okta SSO approved', 'decision', 'DEC-001', 'sub_idem_1')`,
        [tokenHash]
      );
      expect(firstSub.rows[0].submit_public_client_review.ok).toBe(true);
      expect(firstSub.rows[0].submit_public_client_review.duplicate).toBe(false);
      expect(firstSub.rows[0].submit_public_client_review.review_status).toBe("commented");

      const retrySub = await tx.query<{ submit_public_client_review: { ok: boolean; duplicate: boolean } }>(
        `select public.submit_public_client_review($1, 'comment', 'Priya', 'Okta SSO approved', 'decision', 'DEC-001', 'sub_idem_1')`,
        [tokenHash]
      );
      expect(retrySub.rows[0].submit_public_client_review.ok).toBe(true);
      expect(retrySub.rows[0].submit_public_client_review.duplicate).toBe(true);

      // Altered replay under SAME submission_key MUST be rejected (not silently accept duplicate!)
      const alteredReplay = await tx.query<{ submit_public_client_review: { ok: boolean; code: string } }>(
        `select public.submit_public_client_review($1, 'request_changes', 'Priya', 'Changed to Azure AD!', 'decision', 'DEC-001', 'sub_idem_1')`,
        [tokenHash]
      );
      expect(alteredReplay.rows[0].submit_public_client_review).toEqual({
        ok: false,
        code: "IDEMPOTENCY_KEY_MISMATCH",
      });
    });

    // Inspect actual PostgreSQL function metadata, ownership, SECURITY DEFINER config, search_path, and privileges
    const fnMeta = await db.query<{
      proname: string;
      owner_name: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      pub_exec: boolean;
      anon_exec: boolean;
      auth_exec: boolean;
    }>(`
      select
        p.proname,
        pg_get_userbyid(p.proowner) as owner_name,
        p.prosecdef,
        p.proconfig,
        has_function_privilege('public', p.oid, 'EXECUTE') as pub_exec,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('get_public_client_review', 'submit_public_client_review')
      order by p.proname;
    `);
    expect(fnMeta.rows).toHaveLength(2);
    for (const fn of fnMeta.rows) {
      expect(fn.owner_name).toBeTruthy();
      expect(fn.prosecdef).toBe(true);
      expect(fn.proconfig).toEqual(['search_path=""']);
      expect(fn.pub_exec).toBe(false);
      expect(fn.anon_exec).toBe(true);
      expect(fn.auth_exec).toBe(true);
    }

    // Bob cannot update Alice's client_review_responses under FORCE RLS
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      const bobUpdate = await tx.query(
        `update public.client_review_responses set applied_to_ledger = true returning id;`
      );
      expect(bobUpdate.rows).toEqual([]);
    });

    // Alice (owner) can update applied_to_ledger / applied_at, but CANNOT alter immutable response comment/type
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const ownerApply = await tx.query<{
        id: string;
        applied_to_ledger: boolean;
      }>(
        `update public.client_review_responses set applied_to_ledger = true, applied_at = now() returning id, applied_to_ledger;`
      );
      expect(ownerApply.rows).toHaveLength(1);
      expect(ownerApply.rows[0].applied_to_ledger).toBe(true);
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `update public.client_review_responses set comment = 'Tampered owner edit';`
        );
      })
    ).rejects.toThrow(/permission denied/i);

    // Owner cannot update client_review_links.project_id to another user's project under hardened crl_update_own
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      await tx.exec(`
        insert into public.projects (id, owner_id, project_name, project_type, snippet, version, readiness_score, state)
        values ('proj-bob-1', '${USER_B_ID}', 'Bob Project', 'SaaS', 'Spec', 1, 50, '{}'::jsonb);
      `);
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `update public.client_review_links set project_id = 'proj-bob-1' where id = 'rev-1';`
        );
      })
    ).rejects.toThrow(/row-level security policy/i);

    // 5. Revocation immediately causes public RPCs to return REVIEW_UNAVAILABLE
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`update public.client_review_links set revoked_at = now() where id = 'rev-1';`);
    });

    await db.transaction(async (tx) => {
      await tx.exec("set local role anon;");
      const afterRevoke = await tx.query<{ get_public_client_review: { ok: boolean; code: string } }>(
        `select public.get_public_client_review($1)`,
        [tokenHash]
      );
      expect(afterRevoke.rows[0].get_public_client_review).toEqual({
        ok: false,
        code: "REVIEW_UNAVAILABLE",
      });
    });
  });

  it("executes migrations 004 -> 005 -> 006 with transitional grants, final service_role-only RPC lockdown, zero service_role table privileges, trigger execution preservation, and idempotency", async () => {
    const sql004 = readFileSync(MIGRATION_004_PATH, "utf-8");
    const sql005 = readFileSync(MIGRATION_005_PATH, "utf-8");
    const sql006 = readFileSync(MIGRATION_006_PATH, "utf-8");

    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data) values
        ('${USER_A_ID}', 'alice@example.com', '{"display_name": "Alice"}'::jsonb),
        ('${USER_B_ID}', 'bob@example.com', '{}'::jsonb);
    `);
    const snapshotPayload = {
      project_title: "Alice Gateway Scope",
      project_type: "SaaS",
      review_instructions: "Review items.",
      project_overview: "Overview",
      project_objectives: ["Launch v1"],
      requirements: [{ id: "REQ-001", title: "SSO", description: "SAML", category: "security", status: "CONFIRMED", evidence_quote: "SAML" }],
      deliverables: [{ id: "DEL-001", title: "SSO Setup", status_label: "Confirmed", confirmed: true, estimated_hours: null }],
      decisions_for_review: [{ id: "DEC-001", title: "IdP", category: "Auth", status: "Awaiting Client", clarification_question: "Okta?", decision_summary: "Pick IdP", client_response: "" }],
      constraints_and_deadlines: [],
      responsibilities: [],
    };
    const snapshotHash = createHash("sha256").update(JSON.stringify(snapshotPayload)).digest("hex");
    const rawToken = "test_256bit_gateway_token_value_1234567890abcd";
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`
        insert into public.projects (id, owner_id, project_name, project_type, snippet, version, readiness_score, state)
        values ('proj-gw-1', '${USER_A_ID}', 'Alice Gateway Scope', 'SaaS', 'Spec', 1, 80, '{"analysis":{"analysis_id":"proj-gw-1"}}'::jsonb);
      `);
      await tx.query(
        `insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, status, expires_at)
         values ('rev-gw-1', 'proj-gw-1', '${USER_A_ID}', $1, 1, $2, $3::jsonb, 'pending', now() + interval '14 days')`,
        [tokenHash, snapshotHash, JSON.stringify(snapshotPayload)]
      );
    });

    // --- Step 1: Apply Migration 004 (transitional server-gateway grants) ---
    await db.exec(sql004);

    const privs004 = await db.query<{
      proname: string;
      pub_exec: boolean;
      anon_exec: boolean;
      auth_exec: boolean;
      service_exec: boolean;
    }>(`
      select
        p.proname,
        has_function_privilege('public', p.oid, 'EXECUTE') as pub_exec,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
        has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('get_public_client_review', 'submit_public_client_review')
      order by p.proname;
    `);
    expect(privs004.rows).toHaveLength(2);
    for (const row of privs004.rows) {
      expect(row.pub_exec).toBe(false);
      expect(row.anon_exec).toBe(true);
      expect(row.auth_exec).toBe(true);
      expect(row.service_exec).toBe(true);
    }

    // service_role can execute inspect during transition
    await db.transaction(async (tx) => {
      await tx.exec("set local role service_role;");
      const res = await tx.query<{ get_public_client_review: { ok: boolean; review_id: string } }>(
        `select public.get_public_client_review($1)`,
        [tokenHash]
      );
      expect(res.rows[0].get_public_client_review.ok).toBe(true);
    });

    // --- Step 2: Apply Migration 005 (final RPC isolation to service_role only) ---
    await db.exec(sql005);

    const privs005 = await db.query<{
      proname: string;
      owner_name: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      pub_exec: boolean;
      anon_exec: boolean;
      auth_exec: boolean;
      service_exec: boolean;
      owner_exec: boolean;
    }>(`
      select
        p.proname,
        pg_get_userbyid(p.proowner) as owner_name,
        p.prosecdef,
        p.proconfig,
        has_function_privilege('public', p.oid, 'EXECUTE') as pub_exec,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
        has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec,
        has_function_privilege(pg_get_userbyid(p.proowner), p.oid, 'EXECUTE') as owner_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('get_public_client_review', 'submit_public_client_review')
      order by p.proname;
    `);
    expect(privs005.rows).toHaveLength(2);
    for (const row of privs005.rows) {
      expect(row.prosecdef).toBe(true);
      expect(row.proconfig).toEqual(['search_path=""']);
      expect(row.pub_exec).toBe(false);
      expect(row.anon_exec).toBe(false);
      expect(row.auth_exec).toBe(false);
      expect(row.service_exec).toBe(true);
      expect(row.owner_exec).toBe(true);
    }

    // Both anon and authenticated are blocked from direct RPC execution after 005
    for (const roleName of ["anon", "authenticated"]) {
      await expect(
        db.transaction(async (tx) => {
          await tx.exec(`set local role ${roleName};`);
          await tx.query(`select public.get_public_client_review($1)`, [tokenHash]);
        })
      ).rejects.toThrow(/permission denied/i);

      await expect(
        db.transaction(async (tx) => {
          await tx.exec(`set local role ${roleName};`);
          await tx.query(
            `select public.submit_public_client_review($1, 'comment', 'Bob', 'Bypass attempt', 'overall', null, 'bypass_1')`,
            [tokenHash]
          );
        })
      ).rejects.toThrow(/permission denied/i);
    }

    // service_role succeeds on both RPCs while still having ZERO direct table grants on all 4 tables
    await db.transaction(async (tx) => {
      await tx.exec("set local role service_role;");
      const inspectRes = await tx.query<{ get_public_client_review: { ok: boolean } }>(
        `select public.get_public_client_review($1)`,
        [tokenHash]
      );
      expect(inspectRes.rows[0].get_public_client_review.ok).toBe(true);

      const submitRes = await tx.query<{ submit_public_client_review: { ok: boolean; review_status: string } }>(
        `select public.submit_public_client_review($1, 'approve_scope', 'Priya', 'Gateway approved', 'overall', null, 'sub_gw_1')`,
        [tokenHash]
      );
      expect(submitRes.rows[0].submit_public_client_review.ok).toBe(true);
      expect(submitRes.rows[0].submit_public_client_review.review_status).toBe("approved");
    });

    const serviceTablePrivs = await db.query<{
      table_name: string;
      privilege_type: string;
    }>(`
      select table_name, privilege_type
      from information_schema.table_privileges
      where table_schema = 'public'
        and grantee = 'service_role'
        and table_name in ('profiles', 'projects', 'client_review_links', 'client_review_responses');
    `);
    expect(serviceTablePrivs.rows).toEqual([]);

    // --- Step 3: Apply Migration 006 (revoke direct EXECUTE on trigger functions) ---
    await db.exec(sql006);

    const triggerFnPrivs = await db.query<{
      proname: string;
      pub_exec: boolean;
      anon_exec: boolean;
      auth_exec: boolean;
      service_exec: boolean;
    }>(`
      select
        p.proname,
        has_function_privilege('public', p.oid, 'EXECUTE') as pub_exec,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
        has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('handle_new_user', 'set_updated_at')
      order by p.proname;
    `);
    expect(triggerFnPrivs.rows).toHaveLength(2);
    for (const row of triggerFnPrivs.rows) {
      expect(row.pub_exec).toBe(false);
      expect(row.anon_exec).toBe(false);
      expect(row.auth_exec).toBe(false);
      expect(row.service_exec).toBe(false);
    }

    // Re-running 004, 005, 006 (and 005/006 repeatability) remains safe and idempotent
    await db.exec(sql005);
    await db.exec(sql006);

    // Owner CRUD + set_updated_at trigger still fire cleanly after Migration 006
    const beforeUpd = await db.query<{ updated_at: string }>(
      `select updated_at::text from public.projects where id = 'proj-gw-1';`
    );
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.query(
        `update public.projects set project_name = 'Alice Updated After 006' where id = 'proj-gw-1';`
      );
    });
    const afterUpd = await db.query<{ project_name: string; updated_at: string }>(
      `select project_name, updated_at::text from public.projects where id = 'proj-gw-1';`
    );
    expect(afterUpd.rows[0].project_name).toBe("Alice Updated After 006");
    expect(afterUpd.rows[0].updated_at >= beforeUpd.rows[0].updated_at).toBe(true);

    // auth.users signup trigger handle_new_user() still runs cleanly after Migration 006
    const USER_C_ID = "33333333-3333-4333-8333-333333333333";
    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data)
      values ('${USER_C_ID}', 'carol@example.com', '{"display_name": "Carol"}'::jsonb);
    `);
    const carolProfile = await db.query<{ display_name: string }>(
      `select display_name from public.profiles where id = '${USER_C_ID}';`
    );
    expect(carolProfile.rows).toEqual([{ display_name: "Carol" }]);

    // Applying 004 then 005 again remains idempotent
    await db.exec(sql004);
    await db.exec(sql005);
  });
});
