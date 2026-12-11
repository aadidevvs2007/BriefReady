import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { PGlite } from "@electric-sql/pglite";

const MIGRATION_PATH = path.resolve(
  __dirname,
  "../../supabase/migrations/001_init_profiles_and_projects.sql"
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
  await db.exec(migrationSql);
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
    await expect(db.exec(migrationSql)).resolves.toBeDefined();
  });
});
