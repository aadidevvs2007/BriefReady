-- BriefReady Round 3 Migration 006: Restrict Direct Execution of Trigger Functions
-- Apply AFTER Migrations 001-005.
-- Safe and idempotent:
--   * Revokes unnecessary direct EXECUTE privileges from PUBLIC, anon, authenticated, and service_role
--     on internal trigger functions created in Migration 001:
--       - public.handle_new_user()
--       - public.set_updated_at()
--   * Preserves function ownership, function bodies, and attached table/auth trigger execution.

begin;

revoke all on function public.handle_new_user() from public, anon, authenticated, service_role;
revoke all on function public.set_updated_at() from public, anon, authenticated, service_role;

commit;
