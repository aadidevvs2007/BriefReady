-- BriefReady Round 3 Migration 004 (Transitional): Enable Server-Gateway RPC Access
-- Apply AFTER 001, 002, and 003 and BEFORE deploying the updated backend that uses SUPABASE_SECRET_KEY.
-- Safe and idempotent:
--   * Revokes any default PUBLIC EXECUTE on both public client-review RPCs.
--   * Grants EXECUTE on both exact RPC signatures to service_role (used via FastAPI SUPABASE_SECRET_KEY).
--   * Temporarily retains existing anon and authenticated EXECUTE grants so the currently deployed
--     backend remains operational during transition until Migration 005 locks them down.
--   * Grants ZERO direct table privileges to service_role and alters no RLS policies.

begin;

revoke all on function public.get_public_client_review(text) from public;
revoke all on function public.submit_public_client_review(text, text, text, text, text, text, text) from public;

grant execute on function public.get_public_client_review(text) to anon, authenticated, service_role;
grant execute on function public.submit_public_client_review(text, text, text, text, text, text, text) to anon, authenticated, service_role;

commit;
