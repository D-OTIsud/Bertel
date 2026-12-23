-- Fresh CI database only. Every row below is synthetic and rolled back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = public, pg_catalog;
SET LOCAL plpgsql.check_asserts = on;
DO $test$
DECLARE
  u uuid := '23cc0000-0000-4000-a000-000000000001';
  src uuid;
  copy_id uuid;
  first_items jsonb := '[["HOTCHK0000000001",null,null]]';
  changed jsonb := '[["HOTCHK0000000001","visite",null],["HOTCHK0000000002",null,null]]';
  payload jsonb := '[{"object_id":"HOTCHK0000000001","position":0,"note_fr":"visite"},{"object_id":"HOTCHK0000000002","position":1}]';
  detail jsonb;
BEGIN
  ASSERT NOT has_function_privilege('anon','api.set_list_items_checked(uuid,jsonb,jsonb)','execute');
  ASSERT NOT has_function_privilege('anon','api.duplicate_list_checked(uuid,jsonb)','execute');
  PERFORM set_config('request.jwt.claims','{}',true);
  INSERT INTO object(id, object_type, name, status) VALUES
    ('ORGCHK0000000001','ORG','Organisation test des listes','published'),
    ('HOTCHK0000000001','HOT','Premier lieu','published'),
    ('HOTCHK0000000002','HOT','Deuxième lieu','published');
  INSERT INTO auth.users(id,email) VALUES(u,'checked-lists@example.test');
  INSERT INTO app_user_profile(id,role,display_name) VALUES(u,'tourism_agent','Test listes')
    ON CONFLICT(id) DO UPDATE SET role=excluded.role;
  INSERT INTO user_org_membership(user_id,org_object_id,is_active) VALUES(u,'ORGCHK0000000001',true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  src := api.create_list('static','Liste test',ARRAY['HOTCHK0000000001'],NULL,NULL);
  PERFORM api.update_list(src, '{"name":"Nouveau titre"}');
  detail := api.set_list_items_checked(src, payload, first_items)::jsonb;
  ASSERT jsonb_array_length(detail->'items') = 2 AND detail#>>'{items,0,note_fr}' = 'visite';
  BEGIN
    PERFORM api.set_list_items_checked(src, '[]', first_items);
    RAISE EXCEPTION 'A stale replacement succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'LIST_ITEMS_CONFLICT' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM api.set_list_items_checked(src,'[{"object_id":"HOTCHK0000000999","position":0}]',changed);
    RAISE EXCEPTION 'A partial save succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'LIST_ITEMS_INCOMPLETE' THEN RAISE; END IF;
  END;
  ASSERT jsonb_array_length(api.get_list(src)::jsonb->'items') = 2;
  BEGIN
    PERFORM api.duplicate_list_checked(src, first_items);
    RAISE EXCEPTION 'A stale duplicate succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'LIST_ITEMS_CONFLICT' THEN RAISE; END IF;
  END;
  copy_id := api.duplicate_list_checked(src, changed);
  ASSERT copy_id <> src AND jsonb_array_length(api.get_list(copy_id)::jsonb->'items') = 2;
  ASSERT jsonb_array_length(api.set_list_items_checked(src,'[]',changed)::jsonb->'items') = 0;
  RESET ROLE;
  ASSERT (SELECT count(*) FROM object_list WHERE created_by=u) = 2;
END;
$test$;
ROLLBACK;
