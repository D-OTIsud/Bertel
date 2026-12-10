-- Contract test: real workspace permissions and canonical tables, disposable witnesses.
\set ON_ERROR_STOP on
BEGIN;
\ir fixtures/object_current_rights.sql
SELECT pg_temp.setup_current_rights_fixture();

INSERT INTO public.object (id, object_type, name, status) VALUES
  ('PNARUN999999VI01', 'PNA', 'Synthetic site for visitor information', 'draft'),
  ('ACTRUN999999VI01', 'ACT', 'Synthetic third-party guided visit', 'draft');
INSERT INTO public.object_org_link (object_id, org_object_id, role_id, is_primary)
SELECT item.object_id, item.org_id, role.id, true
FROM (VALUES
  ('PNARUN999999VI01', 'ORGRUN999999AR01'),
  ('ACTRUN999999VI01', 'ORGRUN999999AR02')
) AS item(object_id, org_id)
CROSS JOIN public.ref_org_role AS role WHERE role.code = 'publisher';
INSERT INTO public.object_location (object_id, city, postcode, code_insee, latitude, longitude, is_main_location)
VALUES
  ('PNARUN999999VI01', 'Entre-Deux', '97414', '97403', -21.246, 55.467, true),
  ('ACTRUN999999VI01', 'Entre-Deux', '97414', '97403', -21.246, 55.467, true);
UPDATE public.object SET status = 'published' WHERE id = 'ACTRUN999999VI01';
INSERT INTO public.object_relation (source_object_id, target_object_id, relation_type_id)
SELECT 'ACTRUN999999VI01', 'PNARUN999999VI01', id FROM public.ref_object_relation_type WHERE code = 'based_at_site';
INSERT INTO public.object_amenity (object_id, amenity_id)
SELECT 'ACTRUN999999VI01', id FROM public.ref_amenity WHERE code = 'visite_guidee';

DO $test$
BEGIN
  ASSERT NOT has_table_privilege('authenticated', 'internal.object_visitor_information', 'SELECT');
  ASSERT NOT has_table_privilege('service_role', 'internal.object_visitor_information', 'INSERT');
  ASSERT NOT has_function_privilege('anon', 'api.get_object_visitor_information(text)', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'api.get_pna_site_access(text)', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'internal.object_visitor_info_qualifiers(text)', 'EXECUTE');
END;
$test$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-00000000ae11","role":"authenticated","aal":"aal2"}', true);
DO $test$
DECLARE
  v_info jsonb;
BEGIN
  ASSERT api.user_can_write_object_canonical('PNARUN999999VI01');
  v_info := api.get_object_visitor_information('PNARUN999999VI01');
  ASSERT v_info->'visit_no_offer' = 'null'::jsonb AND v_info->'pna_access' = 'null'::jsonb;
  ASSERT v_info->'linked_visit_warning' = 'true'::jsonb AND v_info->'own_visit_conflict' = 'false'::jsonb;

  v_info := api.save_object_visitor_information('PNARUN999999VI01',
    '{"visit_no_offer":null,"pna_access":null}', '{"visit_no_offer":true,"pna_access":"restricted"}');
  ASSERT v_info->'visit_no_offer' = 'true'::jsonb AND v_info->>'pna_access' = 'restricted';
  ASSERT api.get_pna_site_access('PNARUN999999VI01') = 'restricted';

  BEGIN
    PERFORM api.save_object_visitor_information('PNARUN999999VI01',
      '{"pna_access":null}', '{"pna_access":"unrestricted"}');
    RAISE EXCEPTION 'Stale expected field silently overwrote a saved answer';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  v_info := api.save_object_visitor_information('PNARUN999999VI01',
    '{"wheelchair_access":null}', '{"wheelchair_access":"unavailable"}');
  ASSERT v_info->>'pna_access' = 'restricted' AND v_info->>'wheelchair_access' = 'unavailable';
  v_info := api.save_object_visitor_information('PNARUN999999VI01',
    '{"wheelchair_access":null}', '{"wheelchair_access":"unavailable"}');
  ASSERT v_info->>'wheelchair_access' = 'unavailable', 'identical retry must be idempotent';

  BEGIN
    PERFORM api.save_object_visitor_information('HOTRUN999999AR01',
      '{"pna_access":null}', '{"pna_access":"restricted"}');
    RAISE EXCEPTION 'Non-natural-site access answer was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM api.save_object_visitor_information('PNARUN999999VI01',
      '{"pna_access":"restricted"}', '{"pna_access":"bogus"}');
    RAISE EXCEPTION 'An unsupported access answer was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$test$;

-- A separate visit writer can change the facts after the answer was saved.
-- The canonical read must expose this conflict and keep the visit itself.
INSERT INTO public.object_amenity (object_id, amenity_id)
SELECT 'PNARUN999999VI01', id FROM public.ref_amenity WHERE code = 'audioguide';
DO $test$
BEGIN
  ASSERT api.get_object_visitor_information('PNARUN999999VI01')->'own_visit_conflict' = 'true'::jsonb;
  PERFORM api.save_object_visitor_information('PNARUN999999VI01',
    '{"visit_no_offer":true}', '{"visit_no_offer":null}');
  BEGIN
    PERFORM api.save_object_visitor_information('PNARUN999999VI01',
      '{"visit_no_offer":null}', '{"visit_no_offer":true}');
    RAISE EXCEPTION 'A no-offer answer silently obscured an active offer';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT EXISTS (
    SELECT 1 FROM public.object_amenity AS oa JOIN public.ref_amenity AS a ON a.id = oa.amenity_id
    WHERE oa.object_id = 'PNARUN999999VI01' AND a.code = 'audioguide'
  );
END;
$test$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-00000000ae12","role":"authenticated","aal":"aal2"}', true);
DO $test$
BEGIN
  ASSERT api.get_pna_site_access('PNARUN999999VI01') IS NULL, 'unscoped viewer cannot read an unpublished site';
  BEGIN
    PERFORM api.get_object_visitor_information('PNARUN999999VI01');
    RAISE EXCEPTION 'Private answers leaked to an out-of-scope user';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM api.save_object_visitor_information('PNARUN999999VI01',
      '{"pna_access":"restricted"}', '{"pna_access":"unrestricted"}');
    RAISE EXCEPTION 'Out-of-scope user wrote visitor information';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;

RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.user_org_membership (user_id, org_object_id, is_active)
VALUES ('00000000-0000-4000-a000-00000000ae12', 'ORGRUN999999AR01', true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-00000000ae12","role":"authenticated","aal":"aal2"}', true);
DO $test$
BEGIN
  ASSERT api.can_read_object('PNARUN999999VI01') AND api.get_pna_site_access('PNARUN999999VI01') = 'restricted',
    'a read-only member can read the visitor-facing fact from their organization';
  BEGIN
    PERFORM api.get_object_visitor_information('PNARUN999999VI01');
    RAISE EXCEPTION 'Read-only object scope leaked private editor answers';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;

RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
DELETE FROM public.object WHERE id = 'PNARUN999999VI01';
DO $test$
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM internal.object_visitor_information WHERE object_id = 'PNARUN999999VI01');
  ASSERT EXISTS (
    SELECT 1 FROM audit.audit_log
    WHERE table_name = 'object_visitor_information'
      AND row_pk = '{"object_id":"PNARUN999999VI01"}'::jsonb
      AND operation = 'DELETE'
      AND before_data->>'pna_access' = 'restricted'
  ), 'canonical deletion must not cascade the editorial audit';
END;
$test$;
ROLLBACK;
