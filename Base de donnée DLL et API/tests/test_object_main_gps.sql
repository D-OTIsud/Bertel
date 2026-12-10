-- Run after 20261210080000_object_main_gps.sql on a disposable test database.
-- Exercise the deferred checks explicitly so a test ending in ROLLBACK cannot pass vacuously.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL plpgsql.check_asserts = on;
SELECT set_config('request.jwt.claims', '{}', true);

DO $test$
DECLARE
  v_object_id text := 'HOTRUNGPS0000001';
  v_legacy_id text := 'HOTRUNGPS0000002';
BEGIN
  ASSERT NOT has_function_privilege('authenticated', 'internal.guard_object_main_gps()', 'EXECUTE');
  ASSERT NOT has_table_privilege('authenticated', 'internal.object_legacy_missing_gps', 'SELECT');
  ASSERT NOT has_table_privilege('service_role', 'internal.object_legacy_missing_gps', 'INSERT');
  ASSERT NOT has_function_privilege('anon', 'api.get_object_editor_location_state(text)', 'EXECUTE');
  ASSERT has_function_privilege('authenticated', 'api.get_object_editor_location_state(text)', 'EXECUTE');

  INSERT INTO public.object(id, object_type, name, status)
  VALUES (v_object_id, 'HOT', 'GPS pin requirement fixture', 'draft');
  INSERT INTO public.object_location (object_id, is_main_location, city, postcode, code_insee, no_street_address)
  VALUES (v_object_id, true, 'Entre-Deux', '97414', '97403', true);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  ASSERT NOT internal.has_valid_object_main_gps(v_object_id), 'commune alone is an ordinary draft state';

  BEGIN
    UPDATE public.object SET status = 'published' WHERE id = v_object_id;
    SET CONSTRAINTS object_main_gps_on_publish IMMEDIATE;
    RAISE EXCEPTION 'GPS_TEST_FAIL: new publication accepted without a main pin';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM LIKE 'MAIN_LOCATION_GPS_REQUIRED:%';
  END;
  ASSERT (SELECT status FROM public.object WHERE id = v_object_id) = 'draft';

  UPDATE public.object_location SET latitude = 0, longitude = 0 WHERE object_id = v_object_id;
  ASSERT NOT internal.has_valid_object_main_gps(v_object_id), 'the placeholder pair does not locate a fiche';
  UPDATE public.object_location SET latitude = 0, longitude = 55.4 WHERE object_id = v_object_id;
  UPDATE public.object SET status = 'published' WHERE id = v_object_id;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  ASSERT internal.has_valid_object_main_gps(v_object_id);
  ASSERT EXISTS (
    SELECT 1 FROM public.object_location
    WHERE object_id = v_object_id AND no_street_address AND address1 IS NULL AND postcode = '97414'
  ), 'publishing with a commune and pin does not require inventing a street';

  BEGIN
    UPDATE public.object_location SET latitude = 0, longitude = 0 WHERE object_id = v_object_id;
    SET CONSTRAINTS object_main_gps_on_location_update IMMEDIATE;
    RAISE EXCEPTION 'GPS_TEST_FAIL: canonical location mutation removed the published pin';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM LIKE 'MAIN_LOCATION_GPS_REQUIRED:%';
  END;
  ASSERT internal.has_valid_object_main_gps(v_object_id);

  DELETE FROM public.object_location WHERE object_id = v_object_id;
  INSERT INTO public.object_location (object_id, is_main_location, city, postcode, code_insee, latitude, longitude)
  VALUES (v_object_id, true, 'Saint-Pierre', '97410', '97416', -21.3, 55.45);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  ASSERT internal.has_valid_object_main_gps(v_object_id), 'an atomic main pin replacement remains possible';

  BEGIN
    DELETE FROM public.object_location WHERE object_id = v_object_id;
    INSERT INTO public.object_location (object_id, is_main_location, city, postcode, code_insee)
    VALUES (v_object_id, true, 'Saint-Pierre', '97410', '97416');
    SET CONSTRAINTS object_main_gps_on_location_delete IMMEDIATE;
    RAISE EXCEPTION 'GPS_TEST_FAIL: replacement with a pinless location was accepted';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM LIKE 'MAIN_LOCATION_GPS_REQUIRED:%';
  END;

  -- Emulate the migration's historical evidence row without disabling a guard.
  INSERT INTO public.object(id, object_type, name, status)
  VALUES (v_legacy_id, 'HOT', 'Historical publication fixture with no GPS', 'archived');
  INSERT INTO public.object_location (object_id, is_main_location, city, postcode, code_insee)
  VALUES (v_legacy_id, true, 'Entre-Deux', '97414', '97403');
  INSERT INTO internal.object_legacy_missing_gps (object_id, evidence)
  VALUES (v_legacy_id, 'object_version');
  UPDATE public.object SET status = 'hidden' WHERE id = v_legacy_id;
  UPDATE public.object SET status = 'published' WHERE id = v_legacy_id;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  ASSERT NOT internal.has_valid_object_main_gps(v_legacy_id);
  ASSERT (SELECT status FROM public.object WHERE id = v_legacy_id) = 'published';

  UPDATE public.object_location SET latitude = -21.2, longitude = 55.4 WHERE object_id = v_legacy_id;
  BEGIN
    UPDATE public.object_location SET latitude = NULL, longitude = NULL WHERE object_id = v_legacy_id;
    SET CONSTRAINTS object_main_gps_on_location_update IMMEDIATE;
    RAISE EXCEPTION 'GPS_TEST_FAIL: legacy exception allowed removing newly documented GPS';
  EXCEPTION WHEN check_violation THEN
    ASSERT SQLERRM LIKE 'MAIN_LOCATION_GPS_REQUIRED:%';
  END;

  DELETE FROM public.object WHERE id IN (v_object_id, v_legacy_id);
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT NOT EXISTS (SELECT 1 FROM internal.object_legacy_missing_gps WHERE object_id = v_legacy_id);
  ASSERT NOT EXISTS (SELECT 1 FROM public.object_location WHERE object_id IN (v_object_id, v_legacy_id));
END
$test$;

ROLLBACK;
