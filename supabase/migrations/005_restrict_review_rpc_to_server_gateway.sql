-- BriefReady Round 3 Migration 005 (Final RPC Lockdown): Restrict Review RPCs to Server Gateway
-- Apply ONLY AFTER Migration 004 AND after the updated FastAPI backend (using SUPABASE_SECRET_KEY)
-- has been deployed and smoke-tested live.
-- Safe and idempotent:
--   * Revokes EXECUTE from PUBLIC, anon, and authenticated on both client-review RPC functions,
--     closing direct unauthenticated or client-JWT PostgREST RPC bypasses.
--   * Grants/retains EXECUTE exclusively for service_role (plus function owner/postgres privileges).
--   * Preserves SECURITY DEFINER, empty search_path, validation checks, FORCE RLS, and zero
--     direct table privileges for service_role.

begin;

revoke all on function public.get_public_client_review(text) from public, anon, authenticated;
revoke all on function public.submit_public_client_review(text, text, text, text, text, text, text) from public, anon, authenticated;

grant execute on function public.get_public_client_review(text) to service_role;
grant execute on function public.submit_public_client_review(text, text, text, text, text, text, text) to service_role;

commit;
