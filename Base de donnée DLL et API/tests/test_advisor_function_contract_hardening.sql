-- Run after 20261209184326_advisor_function_contract_hardening.sql.
-- Metadata + pure synthetic calls only; no application rows or identities.
BEGIN;
DO $test$
DECLARE
  sig text;
  fn regprocedure;
BEGIN
  FOREACH sig IN ARRAY ARRAY[
    'internal.test_org_id()', 'internal.test_corpus_id(text,integer)',
    'internal.test_corpus_name(text,integer)', 'internal.test_actor_name(text,integer)',
    'api.actor_portal_floor_modules()', 'api.list_is_archived(boolean,timestamp with time zone)'
  ] LOOP
    fn := sig::regprocedure;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=fn AND NOT prosecdef
                   AND proconfig @> ARRAY['search_path=pg_catalog']) THEN
      RAISE EXCEPTION 'Missing fixed invoker path: %', sig;
    END IF;
  END LOOP;
  FOREACH sig IN ARRAY ARRAY[
    'api.check_org_branding_org_type()', 'api.check_org_smtp_org_type()',
    'api.log_crm_interaction_status_event()', 'api.trg_object_deletion_log_is_test()',
    'api.trg_object_org_link_is_test()', 'api.trg_org_config_is_test()',
    'public.fiche_submission_after_review()', 'public.save_object_version()'
  ] LOOP
    fn := sig::regprocedure;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=fn AND prosecdef AND prorettype='trigger'::regtype)
       OR has_function_privilege('anon',fn,'EXECUTE')
       OR has_function_privilege('authenticated',fn,'EXECUTE')
       OR NOT has_function_privilege('service_role',fn,'EXECUTE') THEN
      RAISE EXCEPTION 'Trigger client ACL or signature regression: %', sig;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgfoid=fn AND NOT tgisinternal) THEN
      RAISE EXCEPTION 'Missing existing trigger attachment: %', sig;
    END IF;
  END LOOP;
END;
$test$;

-- A hostile caller path must not alter deterministic fixture helpers.
SET LOCAL search_path = pg_temp;
DO $test$
BEGIN
  IF internal.test_org_id() <> 'ORGTST0000000001'
     OR internal.test_corpus_id('HOT',1) <> 'HOTTST0000000001'
     OR internal.test_corpus_name('HOT',1) <> 'Hotel des Trois-Bassins'
     OR internal.test_actor_name('HOT',1) <> 'Quentin Technau'
     OR api.actor_portal_floor_modules() IS DISTINCT FROM
        ARRAY['legal','provider-follow-up','publication','sync-identifiers','distribution','provider','relationships','places']::text[]
     OR api.list_is_archived(false,now()-interval '22 days') IS DISTINCT FROM true
     OR api.list_is_archived(true,now()-interval '22 days') IS DISTINCT FROM false
     OR api.list_is_archived(false,now()-interval '20 days') IS DISTINCT FROM false
     OR api.list_is_archived(false,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Pure helper behavior changed';
  END IF;
END;
$test$;
ROLLBACK;
