-- Advisor snapshot 2026-12-09: six mutable paths and eight trigger-only
-- SECURITY DEFINER functions with inherited/public client EXECUTE.
-- Preserve every ordinary public RPC and RLS helper contract.
BEGIN;

-- These six SECURITY INVOKER helpers use only literals and pg_catalog builtins.
-- ALTER preserves bodies, identities, volatility, ownership and ACLs.
ALTER FUNCTION internal.test_org_id() SET search_path = pg_catalog;
ALTER FUNCTION internal.test_corpus_id(text, integer) SET search_path = pg_catalog;
ALTER FUNCTION internal.test_corpus_name(text, integer) SET search_path = pg_catalog;
ALTER FUNCTION internal.test_actor_name(text, integer) SET search_path = pg_catalog;
ALTER FUNCTION api.actor_portal_floor_modules() SET search_path = pg_catalog;
ALTER FUNCTION api.list_is_archived(boolean, timestamptz) SET search_path = pg_catalog;

-- PostgreSQL rejects direct invocation of RETURNS trigger functions. Existing
-- triggers do not need the caller's EXECUTE privilege at firing time. Preserve
-- service_role and owner access; revoke inherited PUBLIC as well as explicit roles.
REVOKE EXECUTE ON FUNCTION api.check_org_branding_org_type() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION api.check_org_smtp_org_type() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION api.log_crm_interaction_status_event() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION api.trg_object_deletion_log_is_test() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION api.trg_object_org_link_is_test() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION api.trg_org_config_is_test() FROM PUBLIC, anon, authenticated;
-- The six API functions previously had NULL ACL: service_role inherited EXECUTE
-- from PUBLIC. Preserve that effective access explicitly in this transaction.
GRANT EXECUTE ON FUNCTION api.check_org_branding_org_type() TO service_role;
GRANT EXECUTE ON FUNCTION api.check_org_smtp_org_type() TO service_role;
GRANT EXECUTE ON FUNCTION api.log_crm_interaction_status_event() TO service_role;
GRANT EXECUTE ON FUNCTION api.trg_object_deletion_log_is_test() TO service_role;
GRANT EXECUTE ON FUNCTION api.trg_object_org_link_is_test() TO service_role;
GRANT EXECUTE ON FUNCTION api.trg_org_config_is_test() TO service_role;

REVOKE EXECUTE ON FUNCTION public.fiche_submission_after_review() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.save_object_version() FROM PUBLIC, anon, authenticated;

COMMIT;
