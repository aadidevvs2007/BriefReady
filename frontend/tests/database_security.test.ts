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
const MIGRATION_007_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/007_immutable_project_revisions.sql"
);
const MIGRATION_008_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/008_enforce_project_revision_invariants.sql"
);
const MIGRATION_009_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/009_client_feedback_intelligence.sql"
);
const MIGRATION_010_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/010_phase3_feedback_revision_lineage.sql"
);
const MIGRATION_011_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/011_phase4_draft_baseline_and_review_metadata.sql"
);
const MIGRATION_012_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/012_schema_capability_probe.sql"
);
const MIGRATION_013_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/013_preserve_edited_proposal_on_accept.sql"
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
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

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
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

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
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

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

    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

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
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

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
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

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

    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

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
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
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

  it("enforces Phase 1 migrations 007 and 008: canonical hashing, backfill, atomic RPCs, immutability, composite FKs, cross-tenant isolation, stale rollback, and cascade deletion", async () => {
    const sql004 = readFileSync(MIGRATION_004_PATH, "utf-8");
    const sql005 = readFileSync(MIGRATION_005_PATH, "utf-8");
    const sql006 = readFileSync(MIGRATION_006_PATH, "utf-8");
    const sql007 = readFileSync(MIGRATION_007_PATH, "utf-8");
    const sql008 = readFileSync(MIGRATION_008_PATH, "utf-8");
    await db.exec(sql004);
    await db.exec(sql005);
    await db.exec(sql006);

    await db.exec(`
      insert into auth.users (id, email) values
        ('${USER_A_ID}', 'alice@example.com'),
        ('${USER_B_ID}', 'bob@example.com');
    `);

    // Seed pre-007 legacy project row for Revision 1 backfill
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`
        insert into public.projects (id, owner_id, project_name, project_type, snippet, version, readiness_score, state)
        values ('proj-legacy', '${USER_A_ID}', 'Legacy Scope', 'Web', 'Orig', 3, 60, '{"b":2,"a":{"y":true,"x":[1,2]}}'::jsonb);
      `);
    });

    // Apply Migration 007 (backfills proj-legacy, adds RPCs, keeps transition INSERT)
    await db.exec(sql007);

    // 1. Canonical hash consistency & backfill verification
    const legacyRows = await db.query<{
      state_hash: string;
      current_revision_id: string;
    }>(`select state_hash, current_revision_id from public.projects where id = 'proj-legacy';`);
    expect(legacyRows.rows).toHaveLength(1);
    expect(legacyRows.rows[0].current_revision_id).toMatch(/^rev_/);
    const reorderedHash = await db.query<{ h: string }>(
      `select public.compute_project_state_hash(1, '{"a":{"x":[1,2],"y":true},"b":2}'::jsonb) as h;`
    );
    expect(legacyRows.rows[0].state_hash).toBe(reorderedHash.rows[0].h);

    const legacyRev = await db.query<{
      revision_number: number;
      revision_kind: string;
      status: string;
      snapshot_project_name: string;
      snapshot_project_type: string;
      snapshot_snippet: string;
      snapshot_readiness_score: number;
      snapshot_readiness_classification: string;
      snapshot_unresolved_decisions: number;
      snapshot_total_decisions: number;
      base_project_version: number;
      snapshot_hash: string;
    }>(
      `select
         revision_number, revision_kind, status, snapshot_project_name,
         snapshot_project_type, snapshot_snippet, snapshot_readiness_score,
         snapshot_readiness_classification, snapshot_unresolved_decisions, snapshot_total_decisions,
         base_project_version, snapshot_hash
       from public.project_revisions where project_id = 'proj-legacy';`
    );
    expect(legacyRev.rows).toEqual([
      {
        revision_number: 1,
        revision_kind: "initial",
        status: "approved",
        snapshot_project_name: "Legacy Scope",
        snapshot_project_type: "Web",
        snapshot_snippet: "Orig",
        snapshot_readiness_score: 60,
        snapshot_readiness_classification: "Needs Clarification",
        snapshot_unresolved_decisions: 0,
        snapshot_total_decisions: 0,
        base_project_version: 3,
        snapshot_hash: legacyRows.rows[0].state_hash,
      },
    ]);

    // 1b. Direct authenticated UPDATE cannot forge version, downgrade schema_version, or mutate is_example
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(`update public.projects set is_example = true where id = 'proj-legacy';`);
      })
    ).rejects.toThrow(/permission denied/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `update public.projects set state = '{"mutated":true}'::jsonb where id = 'proj-legacy';`
        );
      })
    ).rejects.toThrow(/PROJECT_VERSION_TAMPERED/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `update public.projects set version = 2, state = '{"downgraded":true}'::jsonb where id = 'proj-legacy';`
        );
      })
    ).rejects.toThrow(/PROJECT_VERSION_TAMPERED/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `update public.projects set version = 999, state = '{"jumped":true}'::jsonb where id = 'proj-legacy';`
        );
      })
    ).rejects.toThrow(/PROJECT_VERSION_TAMPERED/i);

    // Direct authenticated UPDATE cannot change schema_version (2 or 999), while normal autosave without schema_version succeeds
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `update public.projects set version = 4, schema_version = 2 where id = 'proj-legacy' and version = 3;`
        );
      })
    ).rejects.toThrow(/permission denied|PROJECT_COLUMN_IMMUTABLE/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `update public.projects set version = 4, schema_version = 999 where id = 'proj-legacy' and version = 3;`
        );
      })
    ).rejects.toThrow(/permission denied|PROJECT_COLUMN_IMMUTABLE/i);

    // Valid ordinary autosave without schema_version increments version cleanly, keeping schema_version=1
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(
        `update public.projects set version = 4, project_name = 'Legacy Autosaved', readiness_classification = 'Needs Clarification', state = '{"v":4}'::jsonb where id = 'proj-legacy' and version = 3;`
      );
    });
    const legacySchemaCheck = await db.query<{ schema_version: number }>(
      `select schema_version from public.projects where id = 'proj-legacy';`
    );
    expect(legacySchemaCheck.rows[0].schema_version).toBe(1);

    // Creation and draft RPCs reject unsupported schema_version = 999 and contradictory metadata
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.create_cloud_project_with_initial_revision(
             'proj-bad-schema', 'Bad Schema', 'SaaS', 'Spec', 999, 70, 'Ready for Estimation', 0, 0, false, '{"a":1}'::jsonb
           );`
        );
      })
    ).rejects.toThrow(/BRIEFREADY_INVALID_STATE/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.create_cloud_project_with_initial_revision(
             'proj-bad-meta', 'Bad Meta', 'Mobile', 'Spec', 1, 95, 'Ready for Agreement', 1, 2, false,
             '{"analysis":{"project_type":"SaaS"},"decisionLedger":[{"id":"D1","status":"Unresolved"},{"id":"D2","status":"Confirmed"}]}'::jsonb
           );`
        );
      })
    ).rejects.toThrow(/PROJECT_METADATA_CONFLICT/i);

    // Privileged controlled database operation retains schema migration capability cleanly
    await db.exec(`update public.projects set schema_version = 2 where id = 'proj-legacy';`);
    await db.exec(`update public.projects set schema_version = 1 where id = 'proj-legacy';`);

    // 2. Forged state_hash & current_revision_id prevention on direct UPDATE
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `update public.projects set state_hash = '${"0".repeat(64)}' where id = 'proj-legacy';`
        );
      })
    ).rejects.toThrow(/permission denied/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `update public.projects set current_revision_id = 'rev_forged' where id = 'proj-legacy';`
        );
      })
    ).rejects.toThrow(/permission denied/i);

    // Direct transition INSERT (007 compatibility window) ignores forged state_hash/current_revision_id
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`
        insert into public.projects (id, owner_id, project_name, version, state, state_hash, current_revision_id)
        values ('proj-transition', '${USER_A_ID}', 'During 007', 1, '{"k":1}'::jsonb, '${"f".repeat(64)}', 'rev_forged');
      `);
    });
    const transRow = await db.query<{ state_hash: string; current_revision_id: string | null }>(
      `select state_hash, current_revision_id from public.projects where id = 'proj-transition';`
    );
    expect(transRow.rows[0].state_hash).not.toBe("f".repeat(64));
    expect(transRow.rows[0].current_revision_id).toBeNull();

    // 3. Atomic creation RPC for new project + manual checkpoint + draft/approve/stale/restore
    let projNewId = "proj-atomic";
    let rev1Id = "";
    let rev3Id = "";
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const created = await tx.query<{ res: { current_revision_id: string; state_hash: string; version: number } }>(
        `select public.create_cloud_project_with_initial_revision(
           $1, 'Atomic Project', 'SaaS', 'Snippet', 1, 80, 'Ready for Estimation', 1, 2, false, '{"v":1}'::jsonb
         ) as res;`,
        [projNewId]
      );
      rev1Id = created.rows[0].res.current_revision_id;
      expect(created.rows[0].res.version).toBe(1);

      const cp = await tx.query<{ res: { project: { version: number; state_hash: string }; revision: { revision_number: number } } }>(
        `select public.create_manual_revision_checkpoint($1, 1, 'Milestone 2') as res;`,
        [projNewId]
      );
      expect(cp.rows[0].res.project.version).toBe(2);
      expect(cp.rows[0].res.revision.revision_number).toBe(2);

      // Single open-draft constraint: create draft -> second draft rejected cleanly
      const draft = await tx.query<{ res: { id: string; revision_number: number } }>(
        `select public.create_project_revision_draft($1, 2, $2, 1, '{"v":3}'::jsonb, 'Draft 3') as res;`,
        [projNewId, cp.rows[0].res.project.state_hash]
      );
      rev3Id = draft.rows[0].res.id;
      expect(draft.rows[0].res.revision_number).toBe(3);
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        const h = await tx.query<{ state_hash: string }>(
          `select state_hash from public.projects where id = $1;`,
          [projNewId]
        );
        await tx.query(
          `select public.create_project_revision_draft($1, 2, $2, 1, '{"v":4}'::jsonb, 'Competing Draft', 'feedback_rerun', false);`,
          [projNewId, h.rows[0].state_hash]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_OPEN_DRAFT_EXISTS/i);

    // 4. Cross-tenant isolation (User B blocked from User A project/revisions)
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      const bobVisible = await tx.query(`select * from public.project_revisions where project_id = $1;`, [projNewId]);
      expect(bobVisible.rows).toEqual([]);
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
        );
        await tx.query(`select public.approve_project_revision($1, $2, 2);`, [projNewId, rev3Id]);
      })
    ).rejects.toThrow(/BRIEFREADY_FORBIDDEN/i);

    // 5. Approval rollback when working state changes (stale version / base_state_hash)
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `update public.projects set version = 3, state = '{"v":99}'::jsonb where id = '${projNewId}' and version = 2;`
        );
        await tx.query(`select public.approve_project_revision($1, $2, 3);`, [projNewId, rev3Id]);
      })
    ).rejects.toThrow(/BRIEFREADY_STALE_DRAFT/i);

    // Previous failed transaction rolled back: version is still 2 and draft is still 'draft'!
    const postRollback = await db.query<{ status: string }>(
      `select status from public.project_revisions where id = $1;`,
      [rev3Id]
    );
    expect(postRollback.rows[0].status).toBe("draft");

    // Atomic approval succeeds when version/hash match
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const approved = await tx.query<{ res: { project: { version: number; current_revision_id: string }; revision: { status: string } } }>(
        `select public.approve_project_revision($1, $2, 2) as res;`,
        [projNewId, rev3Id]
      );
      expect(approved.rows[0].res.project.version).toBe(3);
      expect(approved.rows[0].res.project.current_revision_id).toBe(rev3Id);
      expect(approved.rows[0].res.revision.status).toBe("approved");
    });

    // 6. Discarded draft immutability + restore without rewriting history
    let rev4DiscardedId = "";
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const h = await tx.query<{ state_hash: string }>(
        `select state_hash from public.projects where id = $1;`,
        [projNewId]
      );
      const d4 = await tx.query<{ res: { id: string } }>(
        `select public.create_project_revision_draft($1, 3, $2, 1, '{"v":4}'::jsonb, 'Draft 4') as res;`,
        [projNewId, h.rows[0].state_hash]
      );
      rev4DiscardedId = d4.rows[0].res.id;
      const disc = await tx.query<{ res: { status: string } }>(
        `select public.discard_project_revision($1, $2) as res;`,
        [projNewId, rev4DiscardedId]
      );
      expect(disc.rows[0].res.status).toBe("discarded");

      const restored = await tx.query<{ res: { revision: { revision_number: number; revision_kind: string; restored_from_revision_id: string } } }>(
        `select public.restore_project_revision($1, $2, 3, false, 'Restore Rev 1') as res;`,
        [projNewId, rev1Id]
      );
      expect(restored.rows[0].res.revision.revision_number).toBe(5);
      expect(restored.rows[0].res.revision.revision_kind).toBe("restore");
      expect(restored.rows[0].res.revision.restored_from_revision_id).toBe(rev1Id);
    });

    // Unsupported snapshot_schema_version = 999 rejected on draft creation
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        const hCurr = await tx.query<{ state_hash: string }>(
          `select state_hash from public.projects where id = $1;`,
          [projNewId]
        );
        await tx.query(
          `select public.create_project_revision_draft($1, 3, $2, 999, '{"v":999}'::jsonb, 'Bad Schema Draft');`,
          [projNewId, hCurr.rows[0].state_hash]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_INVALID_STATE/i);

    // Immutability triggers block updates on ALL snapshot metadata fields & direct deletes on approved/discarded revisions
    await expect(
      db.exec(`update public.project_revisions set label = 'Tampered' where id = '${rev1Id}';`)
    ).rejects.toThrow(/REVISION_IMMUTABLE/i);

    for (const colExpr of [
      `snapshot_project_name = 'Tampered Name'`,
      `snapshot_project_type = 'Tampered Type'`,
      `snapshot_snippet = 'Tampered Snippet'`,
      `snapshot_readiness_score = 99`,
      `snapshot_readiness_classification = 'Ready for Agreement'`,
      `snapshot_unresolved_decisions = 0`,
      `snapshot_total_decisions = 99`,
    ]) {
      await expect(
        db.exec(`update public.project_revisions set ${colExpr} where id = '${rev1Id}';`)
      ).rejects.toThrow(/REVISION_IMMUTABLE/i);
      await expect(
        db.exec(`update public.project_revisions set ${colExpr} where id = '${rev4DiscardedId}';`)
      ).rejects.toThrow(/REVISION_IMMUTABLE/i);
    }

    await expect(
      db.exec(`update public.project_revisions set status = 'approved' where id = '${rev4DiscardedId}';`)
    ).rejects.toThrow(/REVISION_IMMUTABLE/i);

    await expect(
      db.exec(`delete from public.project_revisions where id = '${rev1Id}';`)
    ).rejects.toThrow(/REVISION_DELETE_FORBIDDEN/i);

    // Checkpoint preserves an existing open draft while advancing version (making old draft stale)
    let openDraft6Id = "";
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(
        `update public.projects set version = 5, project_name = 'Renamed Working v5', state = '{"v":5}'::jsonb where id = '${projNewId}' and version = 4;`
      );
      const h5 = await tx.query<{ state_hash: string }>(
        `select state_hash from public.projects where id = $1;`,
        [projNewId]
      );
      const openDraftBeforeCp = await tx.query<{ res: { id: string } }>(
        `select public.create_project_revision_draft($1, 5, $2, 1, '{"v":6}'::jsonb, 'Open Draft 6', 'feedback_rerun', false, 'Draft Named 6') as res;`,
        [projNewId, h5.rows[0].state_hash]
      );
      openDraft6Id = openDraftBeforeCp.rows[0].res.id;
      const cpDuringDraft = await tx.query<{ res: { project: { version: number } } }>(
        `select public.create_manual_revision_checkpoint($1, 5, 'Checkpoint During Open Draft') as res;`,
        [projNewId]
      );
      expect(cpDuringDraft.rows[0].res.project.version).toBe(6);

      const draftStillOpen = await tx.query<{ status: string; snapshot_project_name: string }>(
        `select status, snapshot_project_name from public.project_revisions where id = $1;`,
        [openDraft6Id]
      );
      expect(draftStillOpen.rows[0]).toEqual({
        status: "draft",
        snapshot_project_name: "Draft Named 6",
      });
    });

    // Approving stale draft now fails with BRIEFREADY_STALE_DRAFT without discarding or mutating
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(`select public.approve_project_revision($1, $2, 6);`, [
          projNewId,
          openDraft6Id,
        ]);
      })
    ).rejects.toThrow(/BRIEFREADY_STALE_DRAFT/i);

    // Discard draft 6 cleanly and restore Rev 1 -> reproduces exact 'Atomic Project' name!
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.query(`select public.discard_project_revision($1, $2);`, [projNewId, openDraft6Id]);
      const restExact = await tx.query<{
        res: {
          project: {
            project_name: string;
            project_type: string;
            snippet: string;
            readiness_score: number;
            readiness_classification: string;
            unresolved_decisions: number;
            total_decisions: number;
            schema_version: number;
          };
          revision: {
            snapshot_project_name: string;
            snapshot_project_type: string;
            snapshot_snippet: string;
            snapshot_readiness_score: number;
            snapshot_readiness_classification: string;
            snapshot_unresolved_decisions: number;
            snapshot_total_decisions: number;
            snapshot_schema_version: number;
          };
        };
      }>(
        `select public.restore_project_revision($1, $2, 6, false, 'Restore Exact Name') as res;`,
        [projNewId, rev1Id]
      );
      expect(restExact.rows[0].res.project).toMatchObject({
        project_name: "Atomic Project",
        project_type: "SaaS",
        snippet: "Snippet",
        readiness_score: 80,
        readiness_classification: "Ready for Estimation",
        unresolved_decisions: 1,
        total_decisions: 2,
        schema_version: 1,
      });
      expect(restExact.rows[0].res.revision).toMatchObject({
        snapshot_project_name: "Atomic Project",
        snapshot_project_type: "SaaS",
        snapshot_snippet: "Snippet",
        snapshot_readiness_score: 80,
        snapshot_readiness_classification: "Ready for Estimation",
        snapshot_unresolved_decisions: 1,
        snapshot_total_decisions: 2,
        snapshot_schema_version: 1,
      });
    });

    // Exact metadata preservation across distinct Revision 1 -> Revision 2 -> Restore Rev 1 + RPC anti-forgery checks
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const cMeta = await tx.query<{ res: { id: string; current_revision_id: string } }>(
        `select public.create_cloud_project_with_initial_revision(
           'proj-meta-exact',
           'Original Rev1 Name',
           'Fintech Portal',
           'Original exact historical snippet',
           1,
           45,
           'Needs Clarification',
           2,
           5,
           false,
           '{"v":1,"historicalNote":"distinct"}'::jsonb
         ) as res;`
      );
      const rev1ExactId = cMeta.rows[0].res.current_revision_id;
      await tx.exec(
        `update public.projects set
           version = 2,
           project_name = 'Modified Rev2 Name',
           project_type = 'Enterprise AI',
           snippet = 'Modified v2 snippet',
           readiness_score = 92,
           readiness_classification = 'Ready for Agreement',
           unresolved_decisions = 0,
           total_decisions = 3,
           state = '{"v":2}'::jsonb
         where id = 'proj-meta-exact' and version = 1;`
      );
      await tx.query(
        `select public.create_manual_revision_checkpoint('proj-meta-exact', 2, 'Rev2 Checkpoint');`
      );
      const restoredExact = await tx.query<{
        res: {
          project: {
            project_name: string;
            project_type: string;
            snippet: string;
            readiness_score: number;
            readiness_classification: string;
            unresolved_decisions: number;
            total_decisions: number;
            schema_version: number;
          };
        };
      }>(
        `select public.restore_project_revision('proj-meta-exact', $1, 3, false, 'Back to Rev1') as res;`,
        [rev1ExactId]
      );
      expect(restoredExact.rows[0].res.project).toMatchObject({
        project_name: "Original Rev1 Name",
        project_type: "Fintech Portal",
        snippet: "Original exact historical snippet",
        readiness_score: 45,
        readiness_classification: "Needs Clarification",
        unresolved_decisions: 2,
        total_decisions: 5,
        schema_version: 1,
      });
    });

    // Verify caller-forgable signature variants no longer exist (cannot forge metadata via RPC)
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.restore_project_revision($1, $2, 7, false, 'Forge', 'ForgedType', 'ForgedSnip', 100, 'Ready for Agreement', 0, 1);`,
          [projNewId, rev1Id]
        );
      })
    ).rejects.toThrow(/does not exist/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.approve_project_revision($1, $2, 7, 'ForgedType', 'ForgedSnip', 100, 'Ready for Agreement', 0, 1);`,
          [projNewId, rev1Id]
        );
      })
    ).rejects.toThrow(/does not exist/i);

    // Authenticated direct INSERT/UPDATE/DELETE on public.project_revisions denied
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(`delete from public.project_revisions where id = '${rev1Id}';`);
      })
    ).rejects.toThrow(/permission denied/i);

    // 7. Composite FK restrictions: current_revision_id, parent_revision_id, restored_from_revision_id
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      await tx.query(
        `select public.create_cloud_project_with_initial_revision(
           'proj-bob-2', 'Bob Scope', 'SaaS', 'Spec', 1, 70, 'Ready for Estimation', 0, 1, false, '{"b":1}'::jsonb
         );`
      );
    });
    const bobRev = await db.query<{ id: string; snapshot_hash: string; snapshot_state: unknown }>(
      `select id, snapshot_hash, snapshot_state from public.project_revisions where project_id = 'proj-bob-2';`
    );
    const projNewState = await db.query<{ state_hash: string; state: unknown }>(
      `select state_hash, state from public.projects where id = '${projNewId}';`
    );
    await expect(
      db.exec(
        `update public.projects set current_revision_id = '${bobRev.rows[0].id}' where id = '${projNewId}';`
      )
    ).rejects.toThrow(/INVALID_CURRENT_REVISION|foreign key constraint/i);

    await expect(
      db.query(
        `insert into public.project_revisions (
           id, project_id, owner_id, revision_number, revision_kind, status, label, snapshot_project_name,
           parent_revision_id, restored_from_revision_id, base_project_version, base_state_hash,
           snapshot_schema_version, snapshot_state, snapshot_hash, approved_at
         ) values (
           'rev_cross_parent', $1, $2, 99, 'manual_checkpoint', 'approved', 'Bad Parent', 'Atomic Project',
           $3, null, 7, $4, 1, $5::jsonb, $4, now()
         );`,
        [
          projNewId,
          USER_A_ID,
          bobRev.rows[0].id,
          projNewState.rows[0].state_hash,
          JSON.stringify(projNewState.rows[0].state),
        ]
      )
    ).rejects.toThrow(/fk_project_revisions_parent_same_project|foreign key constraint/i);

    await expect(
      db.query(
        `insert into public.project_revisions (
           id, project_id, owner_id, revision_number, revision_kind, status, label, snapshot_project_name,
           parent_revision_id, restored_from_revision_id, base_project_version, base_state_hash,
           snapshot_schema_version, snapshot_state, snapshot_hash, approved_at
         ) values (
           'rev_cross_restore', $1, $2, 100, 'restore', 'approved', 'Bad Restore', 'Atomic Project',
           null, $3, 7, $4, 1, $5::jsonb, $4, now()
         );`,
        [
          projNewId,
          USER_A_ID,
          bobRev.rows[0].id,
          projNewState.rows[0].state_hash,
          JSON.stringify(projNewState.rows[0].state),
        ]
      )
    ).rejects.toThrow(/INVALID_RESTORE_SOURCE|fk_project_revisions_restore_same_project|foreign key constraint/i);

    // 8. RPC EXECUTE privileges & anti-forgery argument counts
    const rpcPrivs = await db.query<{
      proname: string;
      pronargs: number;
      prosecdef: boolean;
      proconfig: string[] | null;
      pub_exec: boolean;
      anon_exec: boolean;
      auth_exec: boolean;
      service_exec: boolean;
    }>(`
      select
        p.proname,
        p.pronargs,
        p.prosecdef,
        p.proconfig,
        has_function_privilege('public', p.oid, 'EXECUTE') as pub_exec,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
        has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in (
          'create_cloud_project_with_initial_revision',
          'create_manual_revision_checkpoint',
          'create_project_revision_draft',
          'approve_project_revision',
          'discard_project_revision',
          'restore_project_revision'
        )
      order by p.proname;
    `);
    expect(rpcPrivs.rows).toHaveLength(6);
    const nargsByName = Object.fromEntries(rpcPrivs.rows.map((r) => [r.proname, r.pronargs]));
    expect(nargsByName.approve_project_revision).toBe(3);
    expect(nargsByName.restore_project_revision).toBe(5);
    for (const row of rpcPrivs.rows) {
      expect(row.prosecdef).toBe(true);
      expect(row.proconfig).toEqual(['search_path=""']);
      expect(row.pub_exec).toBe(false);
      expect(row.anon_exec).toBe(false);
      expect(row.auth_exec).toBe(true);
      expect(row.service_exec).toBe(false);
    }

    // 9. Apply Migration 008: catch-up backfills proj-transition, enforces NOT NULL, revokes INSERT
    await db.exec(sql008);
    const transAfter008 = await db.query<{ current_revision_id: string | null }>(
      `select current_revision_id from public.projects where id = 'proj-transition';`
    );
    expect(transAfter008.rows[0].current_revision_id).toMatch(/^rev_/);
    const transRev = await db.query<{
      snapshot_project_name: string;
      snapshot_project_type: string;
      snapshot_snippet: string;
      snapshot_readiness_score: number;
      snapshot_readiness_classification: string;
      snapshot_unresolved_decisions: number;
      snapshot_total_decisions: number;
    }>(
      `select
         snapshot_project_name, snapshot_project_type, snapshot_snippet,
         snapshot_readiness_score, snapshot_readiness_classification,
         snapshot_unresolved_decisions, snapshot_total_decisions
       from public.project_revisions where project_id = 'proj-transition' and revision_number = 1;`
    );
    expect(transRev.rows[0]).toEqual({
      snapshot_project_name: "During 007",
      snapshot_project_type: "",
      snapshot_snippet: "",
      snapshot_readiness_score: 0,
      snapshot_readiness_classification: "Not Ready",
      snapshot_unresolved_decisions: 0,
      snapshot_total_decisions: 0,
    });

    const updCols = await db.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
       where table_schema = 'public' and table_name = 'projects'
         and grantee = 'authenticated' and privilege_type = 'UPDATE'
       order by column_name;`
    );
    expect(updCols.rows.map((r) => r.column_name)).not.toEqual(
      expect.arrayContaining([
        "id",
        "owner_id",
        "schema_version",
        "state_hash",
        "current_revision_id",
        "is_example",
        "created_at",
        "updated_at",
      ])
    );

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `insert into public.projects (id, owner_id, project_name, state) values ('proj-direct-fail', '${USER_A_ID}', 'Direct Fail', '{}'::jsonb);`
        );
      })
    ).rejects.toThrow(/permission denied/i);

    // 10. Parent project deletion cleanly cascades all chained revisions & circular deferred FK
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`delete from public.projects where id = '${projNewId}';`);
    });
    const survivingRevs = await db.query<{ c: number }>(
      `select count(*)::int as c from public.project_revisions where project_id = '${projNewId}';`
    );
    expect(survivingRevs.rows[0].c).toBe(0);

    // Idempotent re-execution of Migration 008 succeeds safely
    await db.exec(sql008);
  });

  it("enforces Phase 2 migration 009: normalized provenance composite FKs, RLS isolation, unverified accept block, triage immutability, RPC lockdown, and cascade cleanup", async () => {
    await db.exec(readFileSync(MIGRATION_004_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_005_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_006_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_007_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_008_PATH, "utf-8"));
    const sql009 = readFileSync(MIGRATION_009_PATH, "utf-8");
    await db.exec(sql009);
    // Idempotent re-application succeeds cleanly
    await db.exec(sql009);

    await db.exec(`
      insert into auth.users (id, email) values
        ('${USER_A_ID}', 'alice@example.com'),
        ('${USER_B_ID}', 'bob@example.com');
    `);

    let aliceProjId = "proj-fb-alice";
    let bobProjId = "proj-fb-bob";
    let aliceRevId = "";
    let aliceHash = "";
    const tokAlice = createHash("sha256").update("alice-token-secret").digest("hex");
    const tokBob = createHash("sha256").update("bob-token-secret").digest("hex");
    const snapHashAlice = "a".repeat(64);
    const snapHashBob = "b".repeat(64);

    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const created = await tx.query<{ res: { current_revision_id: string; state_hash: string } }>(
        `select public.create_cloud_project_with_initial_revision(
           $1, 'Alice Feedback Scope', 'SaaS', 'Build SaaS', 1, 70, 'Ready for Estimation', 0, 0, false,
           '{"analysis":{"project_type":"SaaS"}}'::jsonb
         ) as res;`,
        [aliceProjId]
      );
      aliceRevId = created.rows[0].res.current_revision_id;
      aliceHash = created.rows[0].res.state_hash;

      await tx.exec(`
        insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, expires_at)
        values ('crl_alice_1', '${aliceProjId}', '${USER_A_ID}', '${tokAlice}', 1, '${snapHashAlice}', '{"project_title":"Alice"}'::jsonb, now() + interval '7 days');
      `);
    });

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      await tx.query(
        `select public.create_cloud_project_with_initial_revision(
           $1, 'Bob Feedback Scope', 'Web', 'Build Web', 1, 70, 'Ready for Estimation', 0, 0, false,
           '{"analysis":{"project_type":"Web"}}'::jsonb
         );`,
        [bobProjId]
      );
      await tx.exec(`
        insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, expires_at)
        values ('crl_bob_1', '${bobProjId}', '${USER_B_ID}', '${tokBob}', 1, '${snapHashBob}', '{"project_title":"Bob"}'::jsonb, now() + interval '7 days');
      `);
    });

    await db.exec(`
      insert into public.client_review_responses (id, review_link_id, project_id, snapshot_hash, response_type, client_display_name, comment)
      values
        ('crr_a_1', 'crl_alice_1', '${aliceProjId}', '${snapHashAlice}', 'request_changes', 'Client A', 'Please add PDF export and support two-factor authentication.'),
        ('crr_b_1', 'crl_bob_1', '${bobProjId}', '${snapHashBob}', 'comment', 'Client B', 'Bob wants SSO login.');
    `);

    // 1. Table privileges: anon & service_role have zero privileges; authenticated has ONLY SELECT (no direct INSERT/UPDATE/DELETE)
    for (const tbl of [
      "feedback_analysis_batches",
      "feedback_analysis_batch_responses",
      "feedback_proposals",
    ]) {
      const privs = await db.query<{
        anon_any: boolean;
        service_any: boolean;
        auth_sel: boolean;
        auth_ins: boolean;
        auth_upd: boolean;
        auth_del: boolean;
      }>(`
        select
          has_table_privilege('anon', 'public.${tbl}', 'SELECT') as anon_any,
          has_table_privilege('service_role', 'public.${tbl}', 'SELECT') as service_any,
          has_table_privilege('authenticated', 'public.${tbl}', 'SELECT') as auth_sel,
          has_table_privilege('authenticated', 'public.${tbl}', 'INSERT') as auth_ins,
          has_table_privilege('authenticated', 'public.${tbl}', 'UPDATE') as auth_upd,
          has_table_privilege('authenticated', 'public.${tbl}', 'DELETE') as auth_del;
      `);
      expect(privs.rows[0]).toEqual({
        anon_any: false,
        service_any: false,
        auth_sel: true,
        auth_ins: false,
        auth_upd: false,
        auth_del: false,
      });
    }

    // 2. RPC privileges: ONLY authenticated has EXECUTE; PUBLIC, anon, service_role have NONE; both SECURITY DEFINER + empty search_path
    const rpcPrivs = await db.query<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      pub_exec: boolean;
      anon_exec: boolean;
      auth_exec: boolean;
      service_exec: boolean;
    }>(`
      select
        p.proname,
        p.prosecdef,
        p.proconfig,
        has_function_privilege('public', p.oid, 'EXECUTE') as pub_exec,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
        has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('create_feedback_analysis_batch', 'triage_feedback_proposal')
      order by p.proname;
    `);
    expect(rpcPrivs.rows).toHaveLength(2);
    for (const r of rpcPrivs.rows) {
      expect(r.prosecdef).toBe(true);
      expect(r.proconfig).toEqual(['search_path=""']);
      expect(r.pub_exec).toBe(false);
      expect(r.anon_exec).toBe(false);
      expect(r.auth_exec).toBe(true);
      expect(r.service_exec).toBe(false);
    }

    // 3. Cross-project response provenance rejection (Alice cannot analyse Bob's response; zero partial batch persisted)
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.create_feedback_analysis_batch($1, $2, 1, $3, 'gemini-3.5-flash-lite', '{}'::jsonb, array['crr_a_1','crr_b_1']::text[], '[]'::jsonb);`,
          [aliceProjId, aliceRevId, aliceHash]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_FORBIDDEN/i);

    const noPartialBatch = await db.query<{ c: number }>(
      `select count(*)::int as c from public.feedback_analysis_batches where project_id = '${aliceProjId}';`
    );
    expect(noPartialBatch.rows[0].c).toBe(0);

    // 4. Stale version / state_hash conflict raises BRIEFREADY_STALE_DRAFT without partial persistence
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.create_feedback_analysis_batch($1, $2, 99, $3, 'gemini-3.5-flash-lite', '{}'::jsonb, array['crr_a_1']::text[], '[]'::jsonb);`,
          [aliceProjId, aliceRevId, aliceHash]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_STALE_DRAFT/i);

    // 5. Atomic batch creation with verified & unverified proposals + defense-in-depth SQL quote check
    let batchId = "";
    let verifiedPropId = "";
    let unverifiedPropId = "";
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const createdBatch = await tx.query<{
        res: {
          batch: { id: string; status: string };
          proposals: Array<{ id: string; quote_verified: boolean; verification_failure_reason: string }>;
        };
      }>(
        `select public.create_feedback_analysis_batch(
           $1, $2, 1, $3, 'gemini-3.5-flash-lite', '{"total_tokens":42}'::jsonb,
           array['crr_a_1']::text[],
           $4::jsonb
         ) as res;`,
        [
          aliceProjId,
          aliceRevId,
          aliceHash,
          JSON.stringify([
            {
              source_response_id: "crr_a_1",
              verbatim_quote: "add PDF export",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "add_requirement",
              target_entity_id: null,
              proposed_title: "Support PDF export",
              proposed_description: "Export scope brief to PDF.",
              rationale: "Requested by client.",
              impact_summary: "Adds export option.",
            },
            {
              source_response_id: "crr_a_1",
              verbatim_quote: "fabricated quote not in response",
              quote_verified: true, // Forged flag must be overridden to false in SQL!
              verification_failure_reason: "",
              proposal_type: "add_deliverable",
              target_entity_id: null,
              proposed_title: "Fake quote proposal",
              proposed_description: "Should fail SQL quote check.",
              rationale: "Fabricated.",
              impact_summary: "Must not be acceptable.",
            },
          ]),
        ]
      );
      batchId = createdBatch.rows[0].res.batch.id;
      expect(createdBatch.rows[0].res.proposals).toHaveLength(2);
      expect(createdBatch.rows[0].res.proposals[0].quote_verified).toBe(true);
      expect(createdBatch.rows[0].res.proposals[1].quote_verified).toBe(false);
      expect(createdBatch.rows[0].res.proposals[1].verification_failure_reason).toMatch(/not found verbatim/i);
      verifiedPropId = createdBatch.rows[0].res.proposals[0].id;
      unverifiedPropId = createdBatch.rows[0].res.proposals[1].id;
    });

    // 6. Composite FK prevents proposals referencing a response NOT included in their batch
    await expect(
      db.exec(`
        insert into public.feedback_proposals (
          id, project_id, owner_id, batch_id, source_response_id, source_review_link_id, source_snapshot_hash,
          verbatim_quote, quote_verified, proposal_type, proposed_title
        ) values (
          'fprop_bad_fk', '${aliceProjId}', '${USER_A_ID}', '${batchId}', 'crr_b_1', 'crl_bob_1', '${snapHashBob}',
          'Bob wants SSO login.', true, 'add_requirement', 'Cross-project spoof'
        );
      `)
    ).rejects.toThrow(/fp_batch_response_provenance|foreign key constraint/i);

    // 7. Unverified proposal CANNOT be accepted or edited (blocked both by RPC and CHECK constraint)
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.triage_feedback_proposal($1, $2, 'accepted');`,
          [aliceProjId, unverifiedPropId]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_INVALID_STATE|Unverified feedback proposals/i);

    await expect(
      db.exec(
        `update public.feedback_proposals set owner_status = 'accepted' where id = '${unverifiedPropId}';`
      )
    ).rejects.toThrow(/BRIEFREADY_INVALID_STATE|fp_verified_before_accept/i);

    // 8. Bob cannot read or triage Alice's proposals or batches; Alice can accept/edit cleanly; provenance stays immutable
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      const bobRead = await tx.query(
        `select id from public.feedback_proposals where project_id = '${aliceProjId}';`
      );
      expect(bobRead.rows).toHaveLength(0);
    });

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.triage_feedback_proposal($1, $2, 'accepted');`,
          [aliceProjId, verifiedPropId]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_FORBIDDEN/i);

    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const triaged = await tx.query<{
        res: { owner_status: string; owner_edited_title: string | null };
      }>(
        `select public.triage_feedback_proposal($1, $2, 'edited', 'Export Brief as PDF', 'Generate downloadable PDF export.', 'Confirmed with client', 'DEC-001') as res;`,
        [aliceProjId, verifiedPropId]
      );
      expect(triaged.rows[0].res.owner_status).toBe("edited");
      expect(triaged.rows[0].res.owner_edited_title).toBe("Export Brief as PDF");
    });

    // Immutability trigger blocks modifying source provenance / verbatim_quote / proposed_title even from privileged UPDATE
    await expect(
      db.exec(
        `update public.feedback_proposals set verbatim_quote = 'Tampered quote' where id = '${verifiedPropId}';`
      )
    ).rejects.toThrow(/PROPOSAL_PROVENANCE_IMMUTABLE/i);

    // 9. Parent project deletion cascades cleanly across batches, junction rows, proposals, and revisions
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`delete from public.projects where id = '${aliceProjId}';`);
    });
    const afterCascade = await db.query<{ b: number; br: number; p: number }>(
      `select
         (select count(*)::int from public.feedback_analysis_batches where project_id = '${aliceProjId}') as b,
         (select count(*)::int from public.feedback_analysis_batch_responses where project_id = '${aliceProjId}') as br,
         (select count(*)::int from public.feedback_proposals where project_id = '${aliceProjId}') as p;`
    );
    expect(afterCascade.rows[0]).toEqual({ b: 0, br: 0, p: 0 });
  });

  it("enforces Phase 3 migration 010: lineage composite FKs, eligible-only linking, duplicate approved-proposal block, discard re-use, rollback, and RLS", async () => {
    await db.exec(readFileSync(MIGRATION_004_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_005_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_006_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_007_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_008_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_009_PATH, "utf-8"));
    const sql010 = readFileSync(MIGRATION_010_PATH, "utf-8");
    await db.exec(sql010);
    // Idempotent re-execution succeeds cleanly
    await db.exec(sql010);

    await db.exec(`
      insert into auth.users (id, email) values
        ('${USER_A_ID}', 'alice@example.com'),
        ('${USER_B_ID}', 'bob@example.com');
    `);

    const aliceProjId = "proj-p3-alice";
    const bobProjId = "proj-p3-bob";
    let aliceRevId = "";
    let aliceHash = "";
    const tokAlice = createHash("sha256").update("p3-alice-tok").digest("hex");
    const tokBob = createHash("sha256").update("p3-bob-tok").digest("hex");
    const snapHashAlice = "c".repeat(64);
    const snapHashBob = "d".repeat(64);

    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const created = await tx.query<{ res: { current_revision_id: string; state_hash: string } }>(
        `select public.create_cloud_project_with_initial_revision(
           $1, 'Alice P3 Scope', 'SaaS', 'Build SaaS', 1, 70, 'Ready for Estimation', 0, 0, false,
           '{"analysis":{"project_type":"SaaS"}}'::jsonb
         ) as res;`,
        [aliceProjId]
      );
      aliceRevId = created.rows[0].res.current_revision_id;
      aliceHash = created.rows[0].res.state_hash;
      await tx.exec(`
        insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, expires_at)
        values ('crl_p3_a1', '${aliceProjId}', '${USER_A_ID}', '${tokAlice}', 1, '${snapHashAlice}', '{"project_title":"Alice"}'::jsonb, now() + interval '7 days');
      `);
    });

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      await tx.query(
        `select public.create_cloud_project_with_initial_revision(
           $1, 'Bob P3 Scope', 'Web', 'Build Web', 1, 70, 'Ready for Estimation', 0, 0, false,
           '{"analysis":{"project_type":"Web"}}'::jsonb
         );`,
        [bobProjId]
      );
      await tx.exec(`
        insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, expires_at)
        values ('crl_p3_b1', '${bobProjId}', '${USER_B_ID}', '${tokBob}', 1, '${snapHashBob}', '{"project_title":"Bob"}'::jsonb, now() + interval '7 days');
      `);
    });

    await db.exec(`
      insert into public.client_review_responses (id, review_link_id, project_id, snapshot_hash, response_type, client_display_name, comment, target_item_type)
      values
        ('crr_p3_a1', 'crl_p3_a1', '${aliceProjId}', '${snapHashAlice}', 'request_changes', 'Carol', 'Please add SSO login and export CSV reports.', 'overall'),
        ('crr_p3_b1', 'crl_p3_b1', '${bobProjId}', '${snapHashBob}', 'comment', 'Dan', 'Need dark mode.', 'overall');
    `);

    let batchAliceId = "";
    let batchBobId = "";
    let propAcceptedId = "";
    let propPendingId = "";
    let propRejectedId = "";
    let propUnverifiedId = "";
    let propBobId = "";

    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const bRes = await tx.query<{
        res: { batch: { id: string }; proposals: Array<{ id: string; proposed_title: string }> };
      }>(
        `select public.create_feedback_analysis_batch(
           $1, $2, 1, $3, 'gemini-3.5-flash-lite', '{}'::jsonb,
           array['crr_p3_a1']::text[],
           '[
             {"source_response_id":"crr_p3_a1","verbatim_quote":"add SSO login","quote_verified":true,"proposal_type":"add_requirement","proposed_title":"Add SSO Login","proposed_description":"Support SSO."},
             {"source_response_id":"crr_p3_a1","verbatim_quote":"export CSV reports","quote_verified":true,"proposal_type":"add_deliverable","proposed_title":"CSV Export","proposed_description":"Export CSV."},
             {"source_response_id":"crr_p3_a1","verbatim_quote":"add SSO login","quote_verified":true,"proposal_type":"modify_constraint","proposed_title":"Rejected Constraint","proposed_description":"Reject test."},
             {"source_response_id":"crr_p3_a1","verbatim_quote":"invented quote","quote_verified":false,"proposal_type":"add_requirement","proposed_title":"Unverified Req","proposed_description":"Bad quote."}
           ]'::jsonb
         ) as res;`,
        [aliceProjId, aliceRevId, aliceHash]
      );
      batchAliceId = bRes.rows[0].res.batch.id;
      propAcceptedId = bRes.rows[0].res.proposals[0].id;
      propPendingId = bRes.rows[0].res.proposals[1].id;
      propRejectedId = bRes.rows[0].res.proposals[2].id;
      propUnverifiedId = bRes.rows[0].res.proposals[3].id;

      await tx.query(`select public.triage_feedback_proposal($1, $2, 'accepted');`, [
        aliceProjId,
        propAcceptedId,
      ]);
      await tx.query(`select public.triage_feedback_proposal($1, $2, 'rejected');`, [
        aliceProjId,
        propRejectedId,
      ]);
    });

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      const bobProj = await tx.query<{ current_revision_id: string; state_hash: string }>(
        `select current_revision_id, state_hash from public.projects where id = '${bobProjId}';`
      );
      const bRes = await tx.query<{
        res: { batch: { id: string }; proposals: Array<{ id: string }> };
      }>(
        `select public.create_feedback_analysis_batch(
           $1, $2, 1, $3, 'gemini-3.5-flash-lite', '{}'::jsonb,
           array['crr_p3_b1']::text[],
           '[{"source_response_id":"crr_p3_b1","verbatim_quote":"dark mode","quote_verified":true,"proposal_type":"add_requirement","proposed_title":"Dark Mode","proposed_description":"Dark theme."}]'::jsonb
         ) as res;`,
        [bobProjId, bobProj.rows[0].current_revision_id, bobProj.rows[0].state_hash]
      );
      batchBobId = bRes.rows[0].res.batch.id;
      propBobId = bRes.rows[0].res.proposals[0].id;
      await tx.query(`select public.triage_feedback_proposal($1, $2, 'accepted');`, [
        bobProjId,
        propBobId,
      ]);
    });

    // 1. Direct privileges: anon & service_role have NONE; authenticated has ONLY SELECT
    const prflPrivs = await db.query<{ grantee: string; privilege_type: string }>(`
      select grantee, privilege_type
      from information_schema.table_privileges
      where table_schema = 'public'
        and table_name = 'project_revision_feedback_links'
        and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
      order by grantee, privilege_type;
    `);
    expect(prflPrivs.rows.filter((r) => r.grantee === "anon")).toEqual([]);
    expect(prflPrivs.rows.filter((r) => r.grantee === "service_role")).toEqual([]);
    expect(
      prflPrivs.rows.filter((r) => r.grantee === "authenticated").map((r) => r.privilege_type)
    ).toEqual(["SELECT"]);

    // 2. Direct table INSERT/DELETE by authenticated denied
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.exec(
          `insert into public.project_revision_feedback_links (revision_id, project_id, owner_id, batch_id, proposal_id, source_response_id)
           values ('${aliceRevId}', '${aliceProjId}', '${USER_A_ID}', '${batchAliceId}', '${propAcceptedId}', 'crr_p3_a1');`
        );
      })
    ).rejects.toThrow(/permission denied/i);

    const draftStateJson = '{"analysis":{"project_type":"SaaS","requirements":[{"id":"REQ-001","title":"Add SSO Login","status":"CONFIRMED"}]}}';

    // 3. Pending, rejected, unverified, and cross-batch/cross-tenant proposals cannot be linked (atomic rollback)
    for (const badPropId of [propPendingId, propRejectedId, propUnverifiedId, propBobId]) {
      await expect(
        db.transaction(async (tx) => {
          await tx.exec(
            `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
          );
          await tx.query(
            `select public.create_feedback_revision_draft(
               $1, $2, $3::text[], 1, $4, 1, $5::jsonb, 'Draft Bad', false, 'Alice P3 Scope', 'SaaS', 'Build SaaS', 75, 'Ready for Estimation', 0, 0
             );`,
            [aliceProjId, batchAliceId, [badPropId], aliceHash, draftStateJson]
          );
        })
      ).rejects.toThrow(/BRIEFREADY_INVALID_STATE/i);
    }

    // Bob cannot create draft on Alice's project
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.create_feedback_revision_draft(
             $1, $2, $3::text[], 1, $4, 1, $5::jsonb, 'Bob Hijack', false
           );`,
          [aliceProjId, batchAliceId, [propAcceptedId], aliceHash, draftStateJson]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_FORBIDDEN/i);

    // Zero partial revisions created after failed calls
    const revCountAfterFailures = await db.query<{ c: number }>(
      `select count(*)::int as c from public.project_revisions where project_id = '${aliceProjId}';`
    );
    expect(revCountAfterFailures.rows[0].c).toBe(1);

    // 4. Stale hash rollback leaves zero draft & zero lineage rows
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.create_feedback_revision_draft(
             $1, $2, $3::text[], 1, '${"0".repeat(64)}', 1, $4::jsonb, 'Stale Draft', false,
             'Alice P3 Scope', 'SaaS', 'Build SaaS', 75, 'Ready for Estimation', 0, 0
           );`,
          [aliceProjId, batchAliceId, [propAcceptedId], draftStateJson]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_STALE_DRAFT/i);

    // 5. Alice creates draft #2 from verified accepted proposal, discards it, then regenerates #3 & approves #3
    let draft2Id = "";
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const d2 = await tx.query<{ res: { revision: { id: string; revision_kind: string; status: string } } }>(
        `select public.create_feedback_revision_draft(
           $1, $2, $3::text[], 1, $4, 1, $5::jsonb, 'Feedback Draft 2', false,
           'Alice P3 Scope', 'SaaS', 'Build SaaS', 78, 'Ready for Estimation', 0, 0
         ) as res;`,
        [aliceProjId, batchAliceId, [propAcceptedId], aliceHash, draftStateJson]
      );
      expect(d2.rows[0].res.revision.revision_kind).toBe("feedback_rerun");
      expect(d2.rows[0].res.revision.status).toBe("draft");
      draft2Id = d2.rows[0].res.revision.id;
      await tx.query(`select public.discard_project_revision($1, $2);`, [aliceProjId, draft2Id]);
    });

    // After discard, link_status is 'discarded' so Alice can explicitly regenerate & approve Draft #3
    let draft3Id = "";
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const d3 = await tx.query<{ res: { revision: { id: string } } }>(
        `select public.create_feedback_revision_draft(
           $1, $2, $3::text[], 1, $4, 1, $5::jsonb, 'Feedback Draft 3', false,
           'Alice P3 Scope', 'SaaS', 'Build SaaS', 80, 'Ready for Estimation', 0, 0
         ) as res;`,
        [aliceProjId, batchAliceId, [propAcceptedId], aliceHash, draftStateJson]
      );
      draft3Id = d3.rows[0].res.revision.id;
      await tx.query(`select public.approve_project_revision($1, $2, 1);`, [aliceProjId, draft3Id]);
    });

    // Bob cannot see Alice's lineage rows under RLS
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      const bobVisibleLinks = await tx.query(
        `select * from public.project_revision_feedback_links where project_id = '${aliceProjId}';`
      );
      expect(bobVisibleLinks.rows).toEqual([]);
    });

    // 6. Already incorporated proposal cannot be applied again to another draft/approved revision or retriaged!
    const latestProj = await db.query<{ version: number; state_hash: string }>(
      `select version, state_hash from public.projects where id = '${aliceProjId}';`
    );
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.create_feedback_revision_draft(
             $1, $2, $3::text[], $4, $5, 1, $6::jsonb, 'Duplicate Reuse', false,
             'Alice P3 Scope', 'SaaS', 'Build SaaS', 80, 'Ready for Estimation', 0, 0
           );`,
          [
            aliceProjId,
            batchAliceId,
            [propAcceptedId],
            latestProj.rows[0].version,
            latestProj.rows[0].state_hash,
            draftStateJson,
          ]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_INVALID_STATE/i);

    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(`select public.triage_feedback_proposal($1, $2, 'rejected');`, [
          aliceProjId,
          propAcceptedId,
        ]);
      })
    ).rejects.toThrow(/BRIEFREADY_INVALID_STATE/i);

    // 7. Parent delete cascades cleanly across project_revision_feedback_links too
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`delete from public.projects where id = '${aliceProjId}';`);
    });
    const survivingLinks = await db.query<{ c: number }>(
      `select count(*)::int as c from public.project_revision_feedback_links where project_id = '${aliceProjId}';`
    );
    expect(survivingLinks.rows[0].c).toBe(0);
  });

  it("enforces Phase 4 migration 011: locked baseline snapshot capture, hash validation, review_metadata immutability, legacy compatibility, and rollback", async () => {
    await db.exec(readFileSync(MIGRATION_004_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_005_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_006_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_007_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_008_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_009_PATH, "utf-8"));
    await db.exec(readFileSync(MIGRATION_010_PATH, "utf-8"));

    await db.exec(`
      insert into auth.users (id, email) values
        ('${USER_A_ID}', 'alice@example.com'),
        ('${USER_B_ID}', 'bob@example.com');
    `);

    const projId = "proj-p4-alice";
    let rev1Id = "";
    const tokAlice = createHash("sha256").update("p4-alice-tok").digest("hex");
    const reviewSnapHash = "e".repeat(64);
    let legacyFeedbackRevId = "";

    // Create initial project + pre-011 legacy feedback_rerun row BEFORE applying 011
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const created = await tx.query<{ res: { current_revision_id: string; state_hash: string } }>(
        `select public.create_cloud_project_with_initial_revision(
           $1, 'Phase4 Scope', 'SaaS', 'Initial spec', 1, 72, 'Ready for Estimation', 0, 1, false,
           '{"version":1,"analysis":{"project_type":"SaaS","requirements":[{"id":"REQ-001","title":"Initial Auth"}]}}'::jsonb
         ) as res;`,
        [projId]
      );
      rev1Id = created.rows[0].res.current_revision_id;
      const legacyDraft = await tx.query<{ res: { id: string } }>(
        `select public.create_project_revision_draft(
           $1, 1, $2, 1,
           '{"version":1,"analysis":{"project_type":"SaaS","requirements":[{"id":"REQ-001","title":"Legacy Draft"}]}}'::jsonb,
           'Legacy Pre-011 Draft', 'feedback_rerun', false
         ) as res;`,
        [projId, created.rows[0].res.state_hash]
      );
      legacyFeedbackRevId = legacyDraft.rows[0].res.id;
      await tx.query(`select public.discard_project_revision($1, $2);`, [
        projId,
        legacyFeedbackRevId,
      ]);
    });

    // Apply Migration 011 twice -> idempotent + preserves pre-011 legacy row cleanly with null baseline
    const sql011 = readFileSync(MIGRATION_011_PATH, "utf-8");
    await db.exec(sql011);
    await db.exec(sql011);

    const legacyCheck = await db.query<{
      base_snapshot_state: unknown;
      base_project_metadata: unknown;
      review_metadata: unknown;
    }>(
      `select base_snapshot_state, base_project_metadata, review_metadata
       from public.project_revisions where id = $1;`,
      [legacyFeedbackRevId]
    );
    expect(legacyCheck.rows[0].base_snapshot_state).toBeNull();
    expect(legacyCheck.rows[0].base_project_metadata).toBeNull();
    expect(legacyCheck.rows[0].review_metadata).toEqual({});

    // Alice makes manual autosave edits (v1 -> v2) WITHOUT creating a checkpoint!
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.exec(`
        update public.projects set
          version = 2,
          project_name = 'Phase4 Scope Manual v2',
          readiness_score = 78,
          readiness_classification = 'Ready for Estimation',
          state = '{"version":1,"projectTitle":"Phase4 Scope Manual v2","analysis":{"project_type":"SaaS","requirements":[{"id":"REQ-001","title":"Initial Auth + MFA (Manual)"}]}}'::jsonb
        where id = '${projId}' and version = 1;
      `);
      await tx.exec(`
        insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, expires_at)
        values ('crl_p4_1', '${projId}', '${USER_A_ID}', '${tokAlice}', 1, '${reviewSnapHash}', '{"project_title":"Phase4 Scope"}'::jsonb, now() + interval '7 days');
      `);
    });

    const v2Proj = await db.query<{ state_hash: string; state: Record<string, unknown> }>(
      `select state_hash, state from public.projects where id = '${projId}';`
    );
    const v2Hash = v2Proj.rows[0].state_hash;

    // Submit review + analyze + triage accepted & rejected
    const subResp = await db.query<{ res: { response: { id: string } } }>(
      `select public.submit_public_client_review($1, 'request_changes', 'Jordan', 'Add SSO SAML and dark mode please.', 'overall', null, 'p4-sub-1') as res;`,
      [tokAlice]
    );
    const respId = subResp.rows[0].res.response.id;

    let batchId = "";
    let propAccId = "";
    let propSkipId = "";
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const bRes = await tx.query<{
        res: { batch: { id: string }; proposals: Array<{ id: string }> };
      }>(
        `select public.create_feedback_analysis_batch(
           $1, $2, 2, $3, 'gemini-3.5-flash-lite', '{}'::jsonb, $4::text[],
           $5::jsonb
         ) as res;`,
        [
          projId,
          rev1Id,
          v2Hash,
          [respId],
          JSON.stringify([
            {
              source_response_id: respId,
              source_review_link_id: "crl_p4_1",
              source_snapshot_hash: reviewSnapHash,
              verbatim_quote: "Add SSO SAML",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "add_requirement",
              target_entity_id: null,
              proposed_title: "Add SSO SAML",
              proposed_description: "Enterprise SAML login",
              rationale: "Requested",
              impact_summary: "Medium",
            },
            {
              source_response_id: respId,
              source_review_link_id: "crl_p4_1",
              source_snapshot_hash: reviewSnapHash,
              verbatim_quote: "dark mode please.",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "add_requirement",
              target_entity_id: null,
              proposed_title: "Add Dark Mode",
              proposed_description: "UI theme",
              rationale: "Requested",
              impact_summary: "Low",
            },
          ]),
        ]
      );
      batchId = bRes.rows[0].res.batch.id;
      propAccId = bRes.rows[0].res.proposals[0].id;
      propSkipId = bRes.rows[0].res.proposals[1].id;
      await tx.query(`select public.triage_feedback_proposal($1, $2, 'accepted');`, [
        projId,
        propAccId,
      ]);
      await tx.query(`select public.triage_feedback_proposal($1, $2, 'accepted');`, [
        projId,
        propSkipId,
      ]);
    });

    const draftStateObj = {
      version: 1,
      projectTitle: "Phase4 Scope Manual v2",
      analysis: {
        project_type: "SaaS",
        requirements: [
          { id: "REQ-001", title: "Initial Auth + MFA (Manual)" },
          { id: "REQ-002", title: "Add SSO SAML" },
        ],
      },
    };
    const draftStateStr = JSON.stringify(draftStateObj);

    // Tampered review_metadata.applied_proposal_ids claiming skipped/extra proposal MUST abort cleanly
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.create_feedback_revision_draft(
             $1, $2, $3::text[], 2, $4, 1, $5::jsonb, 'Mismatched Meta', false,
             'Phase4 Scope Manual v2', 'SaaS', 'Initial spec', 84, 'Ready for Estimation', 0, 1,
             $6::jsonb
           );`,
          [
            projId,
            batchId,
            [propAccId],
            v2Hash,
            draftStateStr,
            JSON.stringify({
              batch_id: batchId,
              applied_proposal_ids: [propAccId, propSkipId],
            }),
          ]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_INVALID_STATE/i);

    // New feedback_rerun insert lacking base_snapshot_state MUST be blocked by immutability trigger
    const fakeRevHash = await db.query<{ h: string }>(
      `select public.compute_project_state_hash(1, $1::jsonb) as h;`,
      [draftStateStr]
    );
    await expect(
      db.query(
        `insert into public.project_revisions (
           id, project_id, owner_id, revision_number, revision_kind, status, label, snapshot_project_name,
           parent_revision_id, base_project_version, base_state_hash, snapshot_schema_version, snapshot_state, snapshot_hash
         ) values (
           'rev_no_baseline', $1, $2, 99, 'feedback_rerun', 'draft', 'No Base', 'Phase4 Scope Manual v2',
           $3, 2, $4, 1, $5::jsonb, $6
         );`,
        [projId, USER_A_ID, rev1Id, v2Hash, draftStateStr, fakeRevHash.rows[0].h]
      )
    ).rejects.toThrow(/REVISION_BASELINE_REQUIRED/i);

    // Valid draft captures EXACT locked v2 manual-edit state (NOT Rev1) & persists review_metadata
    const validReviewMeta = {
      batch_id: batchId,
      revision_summary: "Added REQ-002 SSO SAML.",
      applied_proposal_ids: [propAccId],
      skipped_proposals: [
        {
          proposal_id: propSkipId,
          code: "NO_APPLIED_DELTA",
          reason: "No net change emitted.",
        },
      ],
      skipped_operations: [],
      reapproval_decision_ids: [],
      deliverable_changes: [],
      warnings: [],
      source_snapshot_warnings: [],
      stale_batch_rebase_used: false,
    };

    let draftRevId = "";
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const createdDraft = await tx.query<{
        res: {
          revision: {
            id: string;
            base_snapshot_schema_version: number;
            base_snapshot_state: Record<string, unknown>;
            base_project_metadata: Record<string, unknown>;
            review_metadata: Record<string, unknown>;
          };
        };
      }>(
        `select public.create_feedback_revision_draft(
           $1, $2, $3::text[], 2, $4, 1, $5::jsonb, 'Feedback Draft v4', false,
           'Phase4 Scope Manual v2', 'SaaS', 'Initial spec', 84, 'Ready for Estimation', 0, 1,
           $6::jsonb
         ) as res;`,
        [
          projId,
          batchId,
          [propAccId],
          v2Hash,
          draftStateStr,
          JSON.stringify(validReviewMeta),
        ]
      );
      const rev = createdDraft.rows[0].res.revision;
      draftRevId = rev.id;
      expect(rev.base_snapshot_schema_version).toBe(1);
      expect(rev.base_snapshot_state).toEqual(v2Proj.rows[0].state);
      expect(rev.base_project_metadata).toMatchObject({
        project_name: "Phase4 Scope Manual v2",
        version: 2,
        state_hash: v2Hash,
        current_revision_id: rev1Id,
        readiness_score: 78,
      });
      expect(rev.review_metadata).toMatchObject({
        batch_id: batchId,
        revision_summary: "Added REQ-002 SSO SAML.",
        applied_proposal_ids: [propAccId],
      });
    });

    // Attempting to mutate base_snapshot_state or review_metadata even during draft->approved fails
    await expect(
      db.query(
        `update public.project_revisions
         set status = 'approved',
             approved_at = now(),
             review_metadata = '{"tampered":true}'::jsonb
         where id = $1;`,
        [draftRevId]
      )
    ).rejects.toThrow(/REVISION_SNAPSHOT_IMMUTABLE/i);

    await expect(
      db.query(
        `update public.project_revisions
         set status = 'approved',
             approved_at = now(),
             base_snapshot_state = '{"tampered":true}'::jsonb
         where id = $1;`,
        [draftRevId]
      )
    ).rejects.toThrow(/REVISION_SNAPSHOT_IMMUTABLE/i);

    // Approve draft (projects.state changes to v3 draftStateObj), then verify exact v2 baseline + review_metadata remain intact & immutable!
    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.query(`select public.approve_project_revision($1, $2, 2);`, [
        projId,
        draftRevId,
      ]);
    });

    const postApproveRev = await db.query<{
      status: string;
      base_state_hash: string;
      base_snapshot_state: Record<string, unknown>;
      base_project_metadata: Record<string, unknown>;
      review_metadata: Record<string, unknown>;
    }>(
      `select status, base_state_hash, base_snapshot_state, base_project_metadata, review_metadata
       from public.project_revisions where id = $1;`,
      [draftRevId]
    );
    expect(postApproveRev.rows[0].status).toBe("approved");
    expect(postApproveRev.rows[0].base_state_hash).toBe(v2Hash);
    expect(postApproveRev.rows[0].base_snapshot_state).toEqual(v2Proj.rows[0].state);
    expect(postApproveRev.rows[0].base_project_metadata).toMatchObject({
      project_name: "Phase4 Scope Manual v2",
      version: 2,
    });
    expect(postApproveRev.rows[0].review_metadata).toMatchObject({
      revision_summary: "Added REQ-002 SSO SAML.",
    });

    // Verify public/anon/service_role lack EXECUTE on updated 16-arg & 17-arg RPCs
    const privCheck = await db.query<{ fn: string; role: string }>(
      `select p.proname as fn, r.rolname as role
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       cross join pg_roles r
       where n.nspname = 'public'
         and p.proname in ('create_project_revision_draft', 'create_feedback_revision_draft')
         and r.rolname in ('anon', 'service_role')
         and has_function_privilege(r.oid, p.oid, 'EXECUTE');`
    );
    expect(privCheck.rows).toEqual([]);

    // Bob cannot see Alice's draft baseline or review_metadata under RLS
    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_B_ID}', true); set local role authenticated;`
      );
      const bobRows = await tx.query(
        `select base_snapshot_state, review_metadata from public.project_revisions where id = $1;`,
        [draftRevId]
      );
      expect(bobRows.rows).toEqual([]);
    });
  });

  it("enforces least-privilege service_role capability probe (012), rejects anon/authenticated, detects overloads/missing tables, and validates audit invariants", async () => {
    const sql001 = readFileSync(MIGRATION_PATH, "utf8");
    const sql002 = readFileSync(MIGRATION_002_PATH, "utf8");
    const sql003 = readFileSync(MIGRATION_003_PATH, "utf8");
    const sql004 = readFileSync(MIGRATION_004_PATH, "utf8");
    const sql005 = readFileSync(MIGRATION_005_PATH, "utf8");
    const sql006 = readFileSync(MIGRATION_006_PATH, "utf8");
    const sql007 = readFileSync(MIGRATION_007_PATH, "utf8");
    const sql008 = readFileSync(MIGRATION_008_PATH, "utf8");
    const sql009 = readFileSync(MIGRATION_009_PATH, "utf8");
    const sql010 = readFileSync(MIGRATION_010_PATH, "utf8");
    const sql011 = readFileSync(MIGRATION_011_PATH, "utf8");
    const sql012 = readFileSync(MIGRATION_012_PATH, "utf8");

    // 1. On partial schema (001-008 + 012 only), probe returns false for missing Phase 2-4 stages
    await db.exec(sql001);
    await db.exec(sql002);
    await db.exec(sql003);
    await db.exec(sql004);
    await db.exec(sql005);
    await db.exec(sql006);
    await db.exec(sql007);
    await db.exec(sql008);
    await db.exec(sql012);

    await db.transaction(async (tx) => {
      await tx.exec(`set local role service_role;`);
      const partialRes = await tx.query<{ caps: Record<string, unknown> }>(
        `select public.get_briefready_schema_capabilities() as caps;`
      );
      expect(partialRes.rows[0].caps).toMatchObject({
        capability_version: 1,
        migration_007_revisions: true,
        migration_008_project_invariants: true,
        migration_009_feedback_tables: false,
        migration_010_feedback_lineage: false,
        migration_011_draft_baselines: false,
        feedback_analysis_ready: false,
        feedback_draft_ready: false,
        all_capabilities_ready: false,
      });
    });

    // 2. Complete migrations 009-012 -> full capability readiness
    await db.exec(sql009);
    await db.exec(sql010);
    await db.exec(sql011);
    await db.exec(sql012);

    // anon & authenticated must be denied EXECUTE on get_briefready_schema_capabilities
    for (const roleName of ["anon", "authenticated"]) {
      await expect(
        db.transaction(async (tx) => {
          await tx.exec(`set local role ${roleName};`);
          await tx.query(`select public.get_briefready_schema_capabilities();`);
        })
      ).rejects.toThrow(/permission denied/i);
    }

    await db.transaction(async (tx) => {
      await tx.exec(`set local role service_role;`);
      const readyRes = await tx.query<{ caps: Record<string, unknown> }>(
        `select public.get_briefready_schema_capabilities() as caps;`
      );
      expect(readyRes.rows[0].caps).toMatchObject({
        capability_version: 1,
        migration_007_revisions: true,
        migration_008_project_invariants: true,
        migration_009_feedback_tables: true,
        migration_010_feedback_lineage: true,
        migration_011_draft_baselines: true,
        rpcs_single_canonical_overload: true,
        grants_and_rls_enforced: true,
        revisions_ready: true,
        revision_compare_ready: true,
        feedback_analysis_ready: true,
        feedback_draft_ready: true,
        all_capabilities_ready: true,
      });
    });

    // Create a project cleanly via atomic RPC and verify zero invariant violations
    const sampleState = {
      version: 1,
      projectTitle: "Preflight Check Portal",
      analysis: {
        analysis_id: "proj-preflight-1",
        mode: "live_gemini",
        model_used: "gemini-3.5-flash-lite",
        project_type: "Web Portal",
        original_request: "Build preflight test portal.",
        project_summary: "Summary.",
        counts: {
          confirmed_requirements: 1,
          unclear_requirements: 0,
          missing_decisions: 0,
          potential_contradictions: 0,
        },
        requirements: [],
        missing_decisions: [],
        vague_terms: [],
        contradictions: [],
        dependencies: [],
        clarification_questions: [],
        deliverables_checklist: [],
        generated_brief: {
          project_overview: "Overview",
          project_objectives: ["Deliver portal"],
          confirmed_requirements: [],
          confirmed_deliverables: [],
          functional_features: [],
          constraints_and_deadlines: [],
          responsibilities: [],
          outstanding_decisions: [],
          draft_acceptance_criteria_suggestions: [],
          optional_ai_suggestions: [],
          traceability_notes: [],
        },
        analysis_warnings: [],
        disclosure: "Disclosure",
      },
      clarificationResponses: {},
      decisionLedger: [],
      editableBrief: null,
      checklist: [],
      updatedAt: "2026-12-13T10:00:00Z",
    };

    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      await tx.query(
        `select public.create_cloud_project_with_initial_revision(
          $1, $2, $3, $4, 1, 70, 'Ready for Estimation', 0, 0, false, $5::jsonb
        );`,
        [
          "proj-preflight-1",
          "Preflight Check Portal",
          "Web Portal",
          "Build preflight test portal.",
          JSON.stringify(sampleState),
        ]
      );
    });

    // Read-only invariant audit query checks
    const auditRow = await db.query<{
      bad_overloads: number;
      invalid_ptrs: number;
      dup_drafts: number;
      bad_hashes: number;
    }>(`
      select
        (
          select count(*)::int from (
            select p.proname from pg_catalog.pg_proc p
            where p.pronamespace = 'public'::pg_catalog.regnamespace
              and p.proname in ('approve_project_revision','restore_project_revision','create_project_revision_draft','create_feedback_revision_draft')
            group by p.proname having count(*) <> 1
          ) x
        ) as bad_overloads,
        (
          select count(*)::int from public.projects p
          where p.current_revision_id is null
             or not exists (
               select 1 from public.project_revisions r
               where r.id = p.current_revision_id and r.project_id = p.id and r.status = 'approved'
             )
        ) as invalid_ptrs,
        (
          select count(*)::int from (
            select r.project_id from public.project_revisions r
            where r.status = 'draft' group by r.project_id having count(*) > 1
          ) y
        ) as dup_drafts,
        (
          select count(*)::int from public.project_revisions r
          where r.snapshot_hash is distinct from public.compute_project_state_hash(r.snapshot_schema_version, r.snapshot_state)
        ) as bad_hashes;
    `);
    expect(auditRow.rows[0]).toEqual({
      bad_overloads: 0,
      invalid_ptrs: 0,
      dup_drafts: 0,
      bad_hashes: 0,
    });

    // 3. Inject an obsolete overload -> probe MUST immediately detect RPC_OVERLOAD_CONFLICT (false)
    await db.exec(
      `create function public.create_feedback_revision_draft(p_legacy text) returns jsonb language sql as $$ select '{}'::jsonb $$;`
    );
    await db.transaction(async (tx) => {
      await tx.exec(`set local role service_role;`);
      const badOverloadRes = await tx.query<{ caps: Record<string, unknown> }>(
        `select public.get_briefready_schema_capabilities() as caps;`
      );
      expect(badOverloadRes.rows[0].caps).toMatchObject({
        rpcs_single_canonical_overload: false,
        feedback_draft_ready: false,
        all_capabilities_ready: false,
      });
    });
  });

  it("enforces migration 013: preserves owner_edited_title, owner_edited_description, owner_confirmation_note, and linked_decision_id on accept/reject while keeping quote/provenance/approved-lock safeguards", async () => {
    await db.exec(readFileSync(MIGRATION_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_002_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_003_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_004_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_005_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_006_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_007_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_008_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_009_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_010_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_011_PATH, "utf8"));
    await db.exec(readFileSync(MIGRATION_012_PATH, "utf8"));
    const sql013 = readFileSync(MIGRATION_013_PATH, "utf8");
    await db.exec(sql013);
    // Idempotent re-execution succeeds cleanly
    await db.exec(sql013);

    // Capability probe remains all green with single canonical triage_feedback_proposal overload
    await db.transaction(async (tx) => {
      await tx.exec(`set local role service_role;`);
      const capsRes = await tx.query<{ caps: Record<string, unknown> }>(
        `select public.get_briefready_schema_capabilities() as caps;`
      );
      expect(capsRes.rows[0].caps).toMatchObject({
        rpcs_single_canonical_overload: true,
        feedback_analysis_ready: true,
        feedback_draft_ready: true,
        all_capabilities_ready: true,
      });
    });

    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );

    const projId = "proj-mig-013";
    const tokAlice = createHash("sha256").update("mig-013-tok").digest("hex");
    const snapHash = "e".repeat(64);
    let revId = "";
    let stateHash = "";
    let verifiedEditedPropId = "";
    let verifiedPlainPropId = "";
    let unverifiedPropId = "";

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const created = await tx.query<{ res: { current_revision_id: string; state_hash: string } }>(
        `select public.create_cloud_project_with_initial_revision(
           $1, 'Migration 013 Scope', 'SaaS', 'Build SaaS', 1, 70, 'Ready for Estimation', 0, 0, false,
           '{"analysis":{"project_type":"SaaS"}}'::jsonb
         ) as res;`,
        [projId]
      );
      revId = created.rows[0].res.current_revision_id;
      stateHash = created.rows[0].res.state_hash;
      await tx.exec(`
        insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, expires_at)
        values ('crl_013_1', '${projId}', '${USER_A_ID}', '${tokAlice}', 1, '${snapHash}', '{"project_title":"M013"}'::jsonb, now() + interval '7 days');
      `);
    });

    await db.transaction(async (tx) => {
      await tx.exec(`set local role service_role;`);
      await tx.query(
        `select public.submit_public_client_review($1, 'request_changes', 'Client', 'Use Razorpay for online payments and add audit logs.', 'overall', null, 'idem_013_1');`,
        [tokAlice]
      );
    });

    const respRow = await db.query<{ id: string }>(
      `select id from public.client_review_responses where project_id = $1;`,
      [projId]
    );
    const respId = respRow.rows[0].id;

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const batchRes = await tx.query<{
        res: { proposals: Array<{ id: string; quote_verified: boolean }> };
      }>(
        `select public.create_feedback_analysis_batch($1, $2, 1, $3, 'gemini-3.5-flash-lite', '{}'::jsonb, $4::text[], $5::jsonb) as res;`,
        [
          projId,
          revId,
          stateHash,
          [respId],
          JSON.stringify([
            {
              source_response_id: respId,
              verbatim_quote: "Use Razorpay for online payments",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "modify_requirement",
              target_entity_id: "REQ-001",
              proposed_title: "Integrate Razorpay",
              proposed_description: "Integrate Razorpay as the specific payment gateway for online payments.",
              rationale: "Payment gateway requested.",
              impact_summary: "Updates payments.",
            },
            {
              source_response_id: respId,
              verbatim_quote: "add audit logs",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "add_requirement",
              target_entity_id: null,
              proposed_title: "Add audit logs",
              proposed_description: "Track audit log events.",
              rationale: "Compliance.",
              impact_summary: "Adds audit trail.",
            },
            {
              source_response_id: respId,
              verbatim_quote: "nonexistent quote",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "add_requirement",
              target_entity_id: null,
              proposed_title: "Unverified",
              proposed_description: "Must stay blocked.",
              rationale: "None.",
              impact_summary: "None.",
            },
          ]),
        ]
      );
      verifiedEditedPropId = batchRes.rows[0].res.proposals[0].id;
      verifiedPlainPropId = batchRes.rows[0].res.proposals[1].id;
      unverifiedPropId = batchRes.rows[0].res.proposals[2].id;
    });

    const editedDesc =
      "The client prefers Razorpay for online payments. Treat this as a stated preference, not a final gateway selection. Confirm the gateway selection and merchant account onboarding before implementation.";

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      // 1. Edit & save
      const edited = await tx.query<{
        res: {
          owner_status: string;
          owner_edited_title: string | null;
          owner_edited_description: string | null;
          owner_confirmation_note: string;
          linked_decision_id: string | null;
        };
      }>(
        `select public.triage_feedback_proposal($1, $2, 'edited', 'Clarify Razorpay preference', $3, 'Stakeholder note', 'DEC-001') as res;`,
        [projId, verifiedEditedPropId, editedDesc]
      );
      expect(edited.rows[0].res).toMatchObject({
        owner_status: "edited",
        owner_edited_title: "Clarify Razorpay preference",
        owner_edited_description: editedDesc,
        owner_confirmation_note: "Stakeholder note",
        linked_decision_id: "DEC-001",
      });

      // 2. Accept via default args -> preserves all edited fields, note, and decision ID!
      const accepted = await tx.query<{
        res: {
          owner_status: string;
          owner_edited_title: string | null;
          owner_edited_description: string | null;
          owner_confirmation_note: string;
          linked_decision_id: string | null;
          proposed_description: string;
        };
      }>(
        `select public.triage_feedback_proposal($1, $2, 'accepted') as res;`,
        [projId, verifiedEditedPropId]
      );
      expect(accepted.rows[0].res).toMatchObject({
        owner_status: "accepted",
        owner_edited_title: "Clarify Razorpay preference",
        owner_edited_description: editedDesc,
        owner_confirmation_note: "Stakeholder note",
        linked_decision_id: "DEC-001",
        proposed_description:
          "Integrate Razorpay as the specific payment gateway for online payments.",
      });

      // 3. Reject after editing -> status becomes rejected while preserving edits & note
      const rejected = await tx.query<{
        res: {
          owner_status: string;
          owner_edited_title: string | null;
          owner_edited_description: string | null;
          owner_confirmation_note: string;
          linked_decision_id: string | null;
        };
      }>(
        `select public.triage_feedback_proposal($1, $2, 'rejected') as res;`,
        [projId, verifiedEditedPropId]
      );
      expect(rejected.rows[0].res).toMatchObject({
        owner_status: "rejected",
        owner_edited_title: "Clarify Razorpay preference",
        owner_edited_description: editedDesc,
        owner_confirmation_note: "Stakeholder note",
        linked_decision_id: "DEC-001",
      });

      // 4. Re-accept preserves edits again
      const reaccepted = await tx.query<{
        res: {
          owner_status: string;
          owner_edited_title: string | null;
          owner_edited_description: string | null;
        };
      }>(
        `select public.triage_feedback_proposal($1, $2, 'accepted', null, null, '', null) as res;`,
        [projId, verifiedEditedPropId]
      );
      expect(reaccepted.rows[0].res).toMatchObject({
        owner_status: "accepted",
        owner_edited_title: "Clarify Razorpay preference",
        owner_edited_description: editedDesc,
      });

      // 5. Accept without editing keeps owner_edited_* as null
      const plainAccepted = await tx.query<{
        res: {
          owner_status: string;
          owner_edited_title: string | null;
          owner_edited_description: string | null;
        };
      }>(
        `select public.triage_feedback_proposal($1, $2, 'accepted') as res;`,
        [projId, verifiedPlainPropId]
      );
      expect(plainAccepted.rows[0].res).toMatchObject({
        owner_status: "accepted",
        owner_edited_title: null,
        owner_edited_description: null,
      });
    });

    // 6. Unverified proposal still cannot be accepted or edited
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(
          `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
        );
        await tx.query(
          `select public.triage_feedback_proposal($1, $2, 'accepted');`,
          [projId, unverifiedPropId]
        );
      })
    ).rejects.toThrow(/BRIEFREADY_INVALID_STATE|Unverified feedback proposals/i);

    // 7. Provenance immutability trigger remains enforced
    await expect(
      db.exec(
        `update public.feedback_proposals set proposed_description = 'Tampered' where id = '${verifiedEditedPropId}';`
      )
    ).rejects.toThrow(/PROPOSAL_PROVENANCE_IMMUTABLE/i);
  });

  it("verifies PostgreSQL JSONB round-trip baseline hashing and Draft Revision #2 integrity without rewriting immutable history", async () => {
    for (const migPath of [
      MIGRATION_PATH,
      MIGRATION_002_PATH,
      MIGRATION_003_PATH,
      MIGRATION_004_PATH,
      MIGRATION_005_PATH,
      MIGRATION_006_PATH,
      MIGRATION_007_PATH,
      MIGRATION_008_PATH,
      MIGRATION_009_PATH,
      MIGRATION_010_PATH,
      MIGRATION_011_PATH,
      MIGRATION_012_PATH,
      MIGRATION_013_PATH,
    ]) {
      await db.exec(readFileSync(migPath, "utf8"));
    }
    const projId = "proj-physio-baseline-pg";
    const initialState = {
      version: 1,
      projectTitle: "Physiotherapy Clinic — Website",
      updatedAt: "2026-12-14T10:00:00.000Z",
      analysis: {
        analysis_id: projId,
        mode: "live_gemini",
        model_used: "gemini-3.5-flash-lite",
        project_type: "website",
        original_request: "Build a Physiotherapy Clinic Website with booking, Razorpay, and urgent launch.",
        summary: "Clinic web portal.",
        requirements: [
          {
            id: "REQ-004",
            title: "Online Appointment Booking",
            description: "Patients can book clinic appointments online.",
            category: "functional",
            status: "CONFIRMED",
            evidence_quote: "booking",
            confidence_reason: "Explicit",
            priority: "HIGH",
            provenance: [],
          },
          {
            id: "REQ-005",
            title: "Online Payments",
            description: "Online payment integration.",
            category: "technical",
            status: "UNCLEAR",
            evidence_quote: "Razorpay",
            confidence_reason: "Pending gateway confirmation",
            priority: "HIGH",
            provenance: [],
          },
          {
            id: "REQ-006",
            title: "Urgent Launch",
            description: "Urgent launch without firm date.",
            category: "deadline",
            status: "UNCLEAR",
            evidence_quote: "urgent launch",
            confidence_reason: "Missing date",
            priority: "MEDIUM",
            provenance: [],
          },
        ],
        vague_terms: [],
        missing_decisions: [],
        contradictions: [],
        dependencies: [],
        deliverables_checklist: [],
        draft_acceptance_criteria: [],
        ai_suggestions: [],
        readiness: {
          overall_score: 72,
          classification: "Ready for Estimation",
          summary: "Mostly scoped.",
          dimensions: [{ name: "Scope Clarity", weight: 0.25, score: 80, summary: "Good" }],
          unresolved_decisions_count: 1,
        },
        generated_brief: {
          project_overview: "Manual Owner Overview: Boutique physiotherapy clinic web portal.",
          confirmed_scope: ["Online Appointment Booking"],
          open_questions_for_client: [],
          deliverables: [],
          assumptions_and_risks: [],
          out_of_scope_notes: [],
          recommended_next_steps: [],
          client_responsibilities: [],
        },
        warnings: [],
      },
      checklist: [
        {
          id: "DEL-001",
          title: "Online Appointment Booking",
          confirmed: true,
          completed: true,
          estimated_hours: 12.5,
          source_requirement_id: "REQ-004",
        },
        {
          id: "DEL-006",
          title: "Required Core Pages",
          confirmed: false,
          completed: false,
          estimated_hours: 10,
          source_requirement_id: null,
        },
      ],
      decisionLedger: [
        {
          id: "DEC-001",
          title: "Clinic Booking Policy",
          status: "Confirmed",
          clientResponse: "24h cancellation window",
          notes: null,
        },
        {
          id: "DEC-004",
          title: "Content Responsibility",
          status: "Unresolved",
          clientResponse: "",
        },
      ],
      editedBriefFields: { project_overview: true },
    };

    await db.exec(
      `insert into auth.users (id, email) values ('${USER_A_ID}', 'alice@example.com') on conflict (id) do nothing;`
    );
    const tokHash = createHash("sha256").update("physio-pg-tok").digest("hex");
    const snapHash = "d".repeat(64);
    let rev1Id = "";
    let baseHash = "";
    let rev2Id = "";
    let propIds: string[] = [];

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const created = await tx.query<{
        res: { id: string; current_revision_id: string; state_hash: string };
      }>(
        `select public.create_cloud_project_with_initial_revision($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb) as res;`,
        [
          projId,
          "Physiotherapy Clinic Website",
          "website",
          "Clinic web portal",
          1,
          72,
          "Ready for Estimation",
          1,
          2,
          false,
          JSON.stringify(initialState),
        ]
      );
      rev1Id = created.rows[0].res.current_revision_id;
      baseHash = created.rows[0].res.state_hash;
      expect(baseHash).toMatch(/^[0-9a-f]{64}$/);

      await tx.exec(`
        insert into public.client_review_links (id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, expires_at)
        values ('crl_physio_pg', '${projId}', '${USER_A_ID}', '${tokHash}', 1, '${snapHash}', '{"project_title":"Physiotherapy Clinic Website"}'::jsonb, now() + interval '7 days');
      `);
    });

    await db.transaction(async (tx) => {
      await tx.exec(`set local role service_role;`);
      await tx.query(
        `select public.submit_public_client_review($1, 'request_changes', 'Dr. Meera', 'Patient slot viewing, appointment selection, Razorpay preference, Home About Services Appointment Booking Contact pages, clinic logo and photos.', 'overall', null, 'sub_physio_pg');`,
        [tokHash]
      );
    });

    const respRow = await db.query<{ id: string }>(
      `select id from public.client_review_responses where project_id = $1 limit 1;`,
      [projId]
    );
    const respId = respRow.rows[0].id;

    await db.transaction(async (tx) => {
      await tx.exec(
        `select set_config('request.jwt.claim.sub', '${USER_A_ID}', true); set local role authenticated;`
      );
      const batch = await tx.query<{ res: { batch: { id: string }; proposals: Array<{ id: string }> } }>(
        `select public.create_feedback_analysis_batch($1, $2, 1, $3, 'gemini-3.5-flash-lite', '{}'::jsonb, $4::text[], $5::jsonb) as res;`,
        [
          projId,
          rev1Id,
          baseHash,
          [respId],
          JSON.stringify([
            {
              source_response_id: respId,
              verbatim_quote: "Patient slot viewing, appointment selection",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "modify_requirement",
              target_entity_id: "REQ-004",
              proposed_title: "Online Appointment Booking",
              proposed_description: "Patient slot viewing and appointment selection.",
              rationale: "REQ-004",
              impact_summary: "REQ-004",
            },
            {
              source_response_id: respId,
              verbatim_quote: "Razorpay preference",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "modify_requirement",
              target_entity_id: "REQ-005",
              proposed_title: "Online Payments (Razorpay Preference)",
              proposed_description: "Client prefers Razorpay, pending confirmation.",
              rationale: "REQ-005",
              impact_summary: "REQ-005",
            },
            {
              source_response_id: respId,
              verbatim_quote: "Home About Services Appointment Booking Contact pages",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "add_deliverable",
              target_entity_id: "DEL-006",
              proposed_title: "Required Core Pages: Home, About, Services, Appointment Booking, and Contact",
              proposed_description: "Five required website pages.",
              rationale: "DEL-006",
              impact_summary: "DEL-006",
            },
            {
              source_response_id: respId,
              verbatim_quote: "clinic logo and photos",
              quote_verified: true,
              verification_failure_reason: "",
              proposal_type: "clarify_decision",
              target_entity_id: "DEC-004",
              proposed_title: "Content Responsibility",
              proposed_description: "Clinic supplies logo and photos.",
              rationale: "DEC-004",
              impact_summary: "DEC-004",
            },
          ]),
        ]
      );
      propIds = batch.rows[0].res.proposals.map((p) => p.id);
      for (const pid of propIds) {
        await tx.query(`select public.triage_feedback_proposal($1, $2, 'accepted');`, [projId, pid]);
      }
      const draftState = structuredClone(initialState);
      draftState.checklist[1].title =
        "Required Core Pages: Home, About, Services, Appointment Booking, and Contact";
      const draftRes = await tx.query<{ res: { revision: { id: string } } }>(
        `select public.create_feedback_revision_draft($1, $2, $3::text[], 1, $4, 1, $5::jsonb, 'Draft #2', false, 'Physiotherapy Clinic Website', 'website', 'Clinic', 84, 'Ready for Estimation', 1, 2, $6::jsonb) as res;`,
        [
          projId,
          batch.rows[0].res.batch.id,
          propIds,
          baseHash,
          JSON.stringify(draftState),
          JSON.stringify({
            applied_proposal_ids: propIds,
            revision_summary: "Applied all 4 proposals.",
          }),
        ]
      );
      rev2Id = draftRes.rows[0].res.revision.id;
    });

    // Verify stored Draft Revision #2 JSONB round-tripping and hash consistency in PostgreSQL
    const revCheck = await db.query<{
      status: string;
      base_state_hash: string;
      base_snapshot_state: Record<string, unknown>;
      recomputed_hash: string;
    }>(
      `select status,
              base_state_hash,
              base_snapshot_state,
              public.compute_project_state_hash(base_snapshot_schema_version, base_snapshot_state) as recomputed_hash
       from public.project_revisions
       where id = $1;`,
      [rev2Id]
    );
    expect(revCheck.rows[0].status).toBe("draft");
    expect(revCheck.rows[0].base_state_hash).toBe(baseHash);
    expect(revCheck.rows[0].recomputed_hash).toBe(baseHash);

    // Re-serializing JSONB retrieved from Postgres back through JSON.stringify produces identical hash
    const roundtripHash = await db.query<{ h: string }>(
      `select public.compute_project_state_hash(1, $1::jsonb) as h;`,
      [JSON.stringify(revCheck.rows[0].base_snapshot_state)]
    );
    expect(roundtripHash.rows[0].h).toBe(baseHash);

    // Tampering any field breaks hash verification
    const tampered = structuredClone(revCheck.rows[0].base_snapshot_state);
    (tampered as { projectTitle: string }).projectTitle = "Tampered Title";
    const tamperedHash = await db.query<{ h: string }>(
      `select public.compute_project_state_hash(1, $1::jsonb) as h;`,
      [JSON.stringify(tampered)]
    );
    expect(tamperedHash.rows[0].h).not.toBe(baseHash);
  });

  it("PRE_MIGRATION_READONLY_AUDIT_SQL runs on 001-006 schema without 007-013 objects and flags 007 backfill defects", async () => {
    for (const migPath of [
      MIGRATION_004_PATH,
      MIGRATION_005_PATH,
      MIGRATION_006_PATH,
    ]) {
      await db.exec(readFileSync(migPath, "utf8"));
    }
    await db.query(`insert into auth.users (id, email) values ($1, 'owner@example.com');`, [
      USER_A_ID,
    ]);

    const preflightServicePath = path.resolve(
      __dirname,
      "../../backend/app/services/deployment_preflight.py"
    );
    const serviceSrc = readFileSync(preflightServicePath, "utf8");
    const preMatch = serviceSrc.match(/PRE_MIGRATION_READONLY_AUDIT_SQL = """([\s\S]*?)"""\.strip\(\)/);
    const postMatch = serviceSrc.match(/HOSTED_READONLY_AUDIT_SQL = """([\s\S]*?)"""\.strip\(\)/);
    expect(preMatch?.[1]).toBeTruthy();
    expect(postMatch?.[1]).toBeTruthy();

    const preAuditSql = preMatch![1].trim();
    const postAuditSql = postMatch![1].trim();

    // Post-migration audit must fail against 001-006 because 007-013 objects do not exist yet.
    await expect(db.query(postAuditSql)).rejects.toThrow();

    // Seed one clean 001-006 project and one review link/response pair.
    const cleanState = {
      projectTitle: "Clean Baseline",
      analysis: { project_type: "Web App", scope: { summary: "Clean", in_scope: ["Auth"], out_of_scope: [] } },
      checklist: [],
      decisionLedger: [
        { id: "DEC-001", topic: "Hosting", summary: "AWS", status: "Unresolved" },
        { id: "DEC-002", topic: "Auth", summary: "Email", status: "Confirmed" },
      ],
    };
    const cleanLinkHash = "a".repeat(64);
    await db.query(
      `insert into public.projects (
         id, owner_id, project_name, project_type, snippet,
         schema_version, version, readiness_score, readiness_classification,
         unresolved_decisions, total_decisions, is_example, state
       ) values ($1, $2, 'Clean Baseline', 'Web App', 'Clean', 1, 1, 72, 'Ready for Estimation', 1, 2, false, $3::jsonb);`,
      ["proj-clean-006", USER_A_ID, JSON.stringify(cleanState)]
    );
    await db.query(
      `insert into public.client_review_links (
         id, project_id, owner_id, token_hash, snapshot_version, snapshot_hash, snapshot_payload, status, expires_at
       ) values ('crl-clean', 'proj-clean-006', $1, $2, 1, $3, '{}'::jsonb, 'pending', now() + interval '7 days');`,
      [USER_A_ID, "b".repeat(64), cleanLinkHash]
    );
    await db.query(
      `insert into public.client_review_responses (
         id, review_link_id, project_id, snapshot_hash, response_type, client_display_name, comment, target_item_type
       ) values ('crr-clean', 'crl-clean', 'proj-clean-006', $1, 'comment', 'Client', 'Looks clear overall.', 'overall');`,
      [cleanLinkHash]
    );

    const runAuditReadOnly = async () => {
      await db.exec("begin transaction read only;");
      try {
        const res = await db.query<Record<string, unknown>>(preAuditSql);
        await db.exec("commit;");
        return res.rows[0];
      } catch (err) {
        await db.exec("rollback;");
        throw err;
      }
    };

    const cleanReport = await runAuditReadOnly();
    expect(cleanReport.sha256_builtin_available).toBe(true);
    expect(Number(cleanReport.baseline_rls_forced_table_count)).toBe(4);
    expect(Number(cleanReport.baseline_function_count)).toBe(4);
    expect(Number(cleanReport.bad_pre_migration_overload_count)).toBe(0);
    expect(Number(cleanReport.invalid_project_backfill_fields)).toBe(0);
    expect(Number(cleanReport.projects_exceeding_007_text_limits)).toBe(0);
    expect(Number(cleanReport.projects_failing_007_coherence_guard)).toBe(0);
    expect(Number(cleanReport.projects_needing_007_backfill_normalization)).toBe(0);
    expect(Number(cleanReport.invalid_pre_migration_hash_candidates)).toBe(0);
    expect(Number(cleanReport.orphaned_client_review_links)).toBe(0);
    expect(Number(cleanReport.mismatched_client_review_responses)).toBe(0);

    // Seed 007-breaking rows allowed under 001-006 (>200-char project_type/snippet + coherence mismatch + response hash drift).
    const over200Type = "T".repeat(205);
    await db.query(
      `insert into public.projects (
         id, owner_id, project_name, project_type, snippet,
         schema_version, version, readiness_score, readiness_classification,
         unresolved_decisions, total_decisions, is_example, state
       ) values ($1, $2, 'Long Type Row', $3, $4, 1, 1, 90, 'Needs Clarification', 1, 5, false, $5::jsonb);`,
      ["proj-bad-006", USER_A_ID, over200Type, "S".repeat(210), JSON.stringify(cleanState)]
    );
    await db.query(
      `insert into public.client_review_responses (
         id, review_link_id, project_id, snapshot_hash, response_type, client_display_name, comment, target_item_type
       ) values ('crr-mismatch', 'crl-clean', 'proj-clean-006', $1, 'comment', 'Client', 'Stale snapshot ref.', 'overall');`,
      ["c".repeat(64)]
    );

    const dirtyReport = await runAuditReadOnly();
    expect(Number(dirtyReport.projects_exceeding_007_text_limits)).toBe(1);
    expect(Number(dirtyReport.projects_failing_007_coherence_guard)).toBe(1);
    expect(Number(dirtyReport.projects_needing_007_backfill_normalization)).toBe(1);
    expect(Number(dirtyReport.mismatched_client_review_responses)).toBe(1);

    // Verify 007 fails while the >200-char row exists, then rollback and verify it succeeds once cleaned.
    await expect(db.exec(readFileSync(MIGRATION_007_PATH, "utf8"))).rejects.toThrow();
    await db.exec("rollback;");
    await db.query(`delete from public.projects where id = 'proj-bad-006';`);
    await db.query(`delete from public.client_review_responses where id = 'crr-mismatch';`);
    await db.exec(readFileSync(MIGRATION_007_PATH, "utf8"));
  });
});
