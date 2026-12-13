-- BriefReady Round 3 Migration 003: Harden Client Review Permissions & Update RLS
-- Apply strictly AFTER 001_init_profiles_and_projects.sql and 002_client_review_links.sql.
-- Safe and idempotent on both fresh (001 -> 002 -> 003) and already-hardened live databases.

begin;

-- 1. Strengthen crl_update_own so both USING and WITH CHECK verify that the link's
--    project_id belongs to a public.projects row owned by the authenticated caller.
alter table public.client_review_links enable row level security;
alter table public.client_review_links force row level security;

drop policy if exists "crl_update_own" on public.client_review_links;
create policy "crl_update_own"
  on public.client_review_links
  for update
  to authenticated
  using (
    (select auth.uid()) = owner_id
    and exists (
      select 1
      from public.projects p
      where p.id = project_id
        and p.owner_id = (select auth.uid())
    )
  )
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1
      from public.projects p
      where p.id = project_id
        and p.owner_id = (select auth.uid())
    )
  );

-- 2. Replace table-wide UPDATE on public.client_review_responses with column-level
--    UPDATE strictly restricted to applied_to_ledger and applied_at.
--    Retain authenticated SELECT and zero direct privileges for PUBLIC, anon, or service_role.
alter table public.client_review_responses enable row level security;
alter table public.client_review_responses force row level security;

revoke all on table public.client_review_responses from public, anon, authenticated, service_role;
grant select on table public.client_review_responses to authenticated;
grant update (applied_to_ledger, applied_at) on table public.client_review_responses to authenticated;

commit;
