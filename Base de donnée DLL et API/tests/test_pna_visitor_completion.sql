-- Run immediately after the before-fixture and guarded PNA migration, same session.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ BEGIN
 ASSERT to_regclass('pg_temp.pna_completion_witness') IS NOT NULL,
  'Run fixtures/pna_completion_before.sql in this session before the migration';
 ASSERT EXISTS(SELECT 1 FROM pna_completion_other_before);
 ASSERT NOT EXISTS (
  SELECT 1 FROM pna_completion_other_before b
  JOIN internal.v_object_essentials e ON e.object_id=b.object_id
  CROSS JOIN LATERAL jsonb_each(b.old_columns) old
  WHERE to_jsonb(e)->old.key IS DISTINCT FROM old.value
 ),'Every pre-existing essential fact, target, earned weight and missing code is unchanged for non-PNA witnesses';
 ASSERT NOT EXISTS (
  (SELECT * FROM pna_completion_missing_before EXCEPT
   SELECT * FROM api.object_missing_essentials(ARRAY(
    SELECT id FROM pna_completion_witness WHERE case_name='other_type' ORDER BY id)))
  UNION ALL
  (SELECT * FROM api.object_missing_essentials(ARRAY(
    SELECT id FROM pna_completion_witness WHERE case_name='other_type' ORDER BY id))
   EXCEPT SELECT * FROM pna_completion_missing_before)
 ),'Non-PNA card missing identities are unchanged';
 ASSERT (SELECT rows FROM pna_completion_dashboard_before) IS NOT DISTINCT FROM (
  SELECT jsonb_object_agg(r->>'type',r-'below_80') FROM jsonb_array_elements(api.get_dashboard_completeness(
   ARRAY(SELECT object_type FROM pna_completion_witness WHERE case_name='other_type'),
   ARRAY['published','draft','hidden','archived']::public.object_status[],'{}',NULL,NULL,0)->'rows') r
 ),'Non-PNA dashboard aggregates are unchanged';
 ASSERT (SELECT count(*) FROM internal.v_object_essentials e JOIN pna_completion_witness w ON w.id=e.object_id
  WHERE w.object_type='PNA' AND e.photo_target=1 AND e.model_version='visitor-completion-v3')=7;
 ASSERT (SELECT n_photos FROM internal.v_object_essentials WHERE object_id='PNARUN999999NC01')=1;
 ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='PNARUN999999NC01')=ARRAY['contact'],
  'An unanswered contact absence stays missing despite a separate web presence';
 ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='PNARUN999999NC02')='{}'::text[],
  'One PNA photo and a real public contact satisfy their actual criteria';
 ASSERT (SELECT count(*) FROM pg_event_trigger WHERE evtname LIKE 'bertel_routine_guard_%' AND evtenabled IN ('O','A'))=3;
 ASSERT NOT has_function_privilege('authenticated','internal.object_has_public_contact(text)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','internal.object_has_public_contact(text)','EXECUTE');
END $$;

INSERT INTO auth.users(id,email)
VALUES ('00000000-0000-4000-a000-00000000bc31','pna-completion-admin@example.invalid');
INSERT INTO public.app_user_profile(id,role)
VALUES ('00000000-0000-4000-a000-00000000bc31','super_admin')
ON CONFLICT(id) DO UPDATE SET role=EXCLUDED.role;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
 '{"sub":"00000000-0000-4000-a000-00000000bc31","role":"authenticated","aal":"aal2"}',true);
DO $answers$
DECLARE info jsonb; id text;
BEGIN
 info:=api.get_object_visitor_information('PNARUN999999NC01');
 ASSERT info->'no_public_contact'='null'::jsonb AND info->'has_public_contact'='false'::jsonb
  AND info->'public_contact_conflict'='false'::jsonb;
 FOREACH id IN ARRAY ARRAY['PNARUN999999NC03','PNARUN999999NC05','PNARUN999999NC06','PNARUN999999NC07'] LOOP
  info:=api.save_object_visitor_information(id,'{"no_public_contact":null}','{"no_public_contact":true}');
  ASSERT info->'no_public_contact'='true'::jsonb AND info->'has_public_contact'='false'::jsonb
   AND info->'public_contact_conflict'='false'::jsonb;
 END LOOP;
 info:=api.save_object_visitor_information('PNARUN999999NC03',
  '{"no_public_contact":null}','{"no_public_contact":true}');
 ASSERT info->'no_public_contact'='true'::jsonb,'An identical retry remains idempotent';
 BEGIN
  PERFORM api.save_object_visitor_information('PNARUN999999NC03',
   '{"no_public_contact":null}','{"no_public_contact":null}');
  RAISE EXCEPTION 'Stale CAS unexpectedly cleared a newer declaration';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 info:=api.save_object_visitor_information('PNARUN999999NC03',
  '{"no_public_contact":true}','{"no_public_contact":null}');
 ASSERT info->'no_public_contact'='null'::jsonb;
 PERFORM api.save_object_visitor_information('PNARUN999999NC03',
  '{"no_public_contact":null}','{"no_public_contact":true}');
 BEGIN
  PERFORM api.save_object_visitor_information('PNARUN999999NC02',
   '{"no_public_contact":null}','{"no_public_contact":true}');
  RAISE EXCEPTION 'An existing actual public contact accepted a contradictory declaration';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM api.save_object_visitor_information('HOTRUN999999NC99',
   '{"no_public_contact":null}','{"no_public_contact":true}');
  RAISE EXCEPTION 'A non-PNA accepted a no-public-contact declaration';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM api.save_object_visitor_information('PNARUN999999NC01',
   '{"no_public_contact":null}','{"no_public_contact":false}');
  RAISE EXCEPTION 'False is not a supported explicit absence answer';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 info:=api.save_object_visitor_information('PNARUN999999NC03',
  '{"pna_access":"unrestricted"}','{"pna_access":"restricted"}');
 ASSERT info->'no_public_contact'='true'::jsonb AND info->>'pna_access'='restricted',
  'A disjoint answer patch preserves the existing contact declaration';
END $answers$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $scores$
DECLARE id text; e record;
BEGIN
 FOREACH id IN ARRAY ARRAY['PNARUN999999NC03','PNARUN999999NC05'] LOOP
  SELECT * INTO STRICT e FROM internal.v_object_essentials WHERE object_id=id;
  ASSERT e.essential_applicable_count=7 AND e.essential_earned=7
   AND e.missing_essentials='{}'::text[],
   'Private channels and absent channels do not prevent an explicit PNA exclusion';
 END LOOP;
 ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='PNARUN999999NC07')=ARRAY['photos'];
 ASSERT (SELECT count(*) FROM public.contact_channel WHERE object_id IN ('PNARUN999999NC03','PNARUN999999NC05'))=1,
  'Existing contacts were retained';
END $scores$;
-- A separate later writer retains actual visitor data and reinstates the criterion.
INSERT INTO public.contact_channel(object_id,kind_id,value,is_public)
SELECT 'PNARUN999999NC06',id,'0262000001',true FROM public.ref_code_contact_kind WHERE code='phone';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
 '{"sub":"00000000-0000-4000-a000-00000000bc31","role":"authenticated","aal":"aal2"}',true);
DO $$ DECLARE info jsonb; BEGIN
 info:=api.get_object_visitor_information('PNARUN999999NC06');
 ASSERT info->'no_public_contact'='true'::jsonb AND info->'has_public_contact'='true'::jsonb
  AND info->'public_contact_conflict'='true'::jsonb;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $surface$
DECLARE ids text[]; e record; result jsonb;
BEGIN
 SELECT * INTO STRICT e FROM internal.v_object_essentials WHERE object_id='PNARUN999999NC06';
 ASSERT e.essential_applicable_count=8 AND e.essential_earned=8
  AND e.missing_essentials='{}'::text[],'Actual public data wins; a conflicting answer cannot hide or discount it';
 SELECT array_agg(object_id ORDER BY object_id) INTO ids
 FROM api.get_filtered_object_ids('{"missing_essentials_any":["contact"]}',
  ARRAY['PNA']::public.object_type[],ARRAY['published','draft']::public.object_status[],'Qzpnacontact');
 ASSERT ids=ARRAY['PNARUN999999NC01'],
  format('Explorer contact filter must omit confirmed exclusions and real contacts; got %s',ids);
 SELECT array_agg(object_id ORDER BY object_id) INTO ids
 FROM api.object_missing_essentials(ARRAY(
  SELECT id FROM pna_completion_witness WHERE object_type='PNA' AND case_name<>'test_realm'))
 WHERE 'contact'=ANY(missing);
 ASSERT ids=ARRAY['PNARUN999999NC01'],'Card decoration and Explorer filter use the same contact identity';
 result:=api.get_dashboard_completeness(ARRAY['PNA']::public.object_type[],
  ARRAY['published','draft']::public.object_status[],'{}',NULL,NULL,1000);
 ASSERT result->>'model_version'='visitor-completion-v3';
END $surface$;

SELECT api.capture_metric_snapshots('2025-03-03');
SELECT api.capture_metric_snapshots('2025-03-03');
DO $history$
DECLARE key text; realm boolean; expected numeric; actual numeric; series jsonb;
BEGIN
 ASSERT NOT EXISTS (
  (SELECT * FROM pna_completion_history_before EXCEPT SELECT * FROM public.metric_snapshot)
  UNION ALL
  (SELECT * FROM public.metric_snapshot WHERE metric_key IN ('completeness_avg','completeness_complete_pct')
    OR (metric_key IN ('completeness_v2_avg','completeness_v2_complete_pct')
        AND (scope='global' OR (scope='type' AND scope_key='PNA')))
   EXCEPT SELECT * FROM pna_completion_history_before)
 ),'V1 and global/PNA v2 observations, IDs, capture times and denominators remain byte-for-byte unchanged';
 ASSERT NOT EXISTS(
  SELECT * FROM pna_completion_other_metrics_before EXCEPT
  SELECT scope_key,metric_key,value,denominator,is_test FROM public.metric_snapshot
   WHERE snapshot_date='2025-03-03' AND scope='type' AND scope_key<>'PNA'
    AND metric_key IN ('completeness_v2_avg','completeness_v2_complete_pct')
 ),'Non-PNA types continue the same v2 values and denominators';
 ASSERT NOT EXISTS(SELECT 1 FROM public.metric_snapshot WHERE snapshot_date='2025-03-03'
  AND scope='type' AND scope_key<>'PNA' AND metric_key LIKE 'completeness_v3_%');
 FOREACH realm IN ARRAY ARRAY[false,true] LOOP
  ASSERT EXISTS(SELECT 1 FROM public.metric_snapshot WHERE snapshot_date='2025-03-03'
   AND is_test=realm AND scope='type' AND scope_key='PNA' AND metric_key='completeness_v3_complete_pct');
  SELECT round(sum(type_score*n)/nullif(sum(n),0),1) INTO expected FROM (
   SELECT e.object_type,count(*)::numeric n,
    round(avg(CASE WHEN cardinality(e.missing_essentials)=0 THEN 100
     ELSE least(99,round(100.0*e.essential_earned/e.essential_applicable_count)::int) END)) type_score
   FROM internal.v_object_essentials e JOIN public.object o ON o.id=e.object_id
   WHERE o.status='published' AND o.is_test=realm GROUP BY e.object_type
  ) by_type;
  SELECT value INTO actual FROM public.metric_snapshot WHERE snapshot_date='2025-03-03'
   AND is_test=realm AND scope='global' AND metric_key='completeness_v3_avg';
  ASSERT actual IS NOT DISTINCT FROM expected,'Mixed global v3 score retains type-weighted rounding and realm isolation';
  ASSERT (SELECT count(*) FROM public.metric_snapshot WHERE snapshot_date='2025-03-03'
   AND is_test=realm AND scope='global' AND metric_key='completeness_v3_avg')=1,'Repeat capture is idempotent';
 END LOOP;
 series:=api.get_metric_snapshot_series_with_bounds('completeness_v3_avg','global','','2025-03-03','2025-03-03','day');
 ASSERT jsonb_array_length(series->'points')=1 AND series->>'first_snapshot_date'='2025-03-03';
 series:=api.get_metric_snapshot_series_with_bounds('completeness_v2_avg','global','','2025-03-03','2025-03-03','day');
 ASSERT (series->'points'->0->>'value')::numeric=(SELECT value FROM pna_completion_history_before
  WHERE snapshot_date='2025-03-03' AND is_test IS FALSE AND scope='global' AND metric_key='completeness_v2_avg'),
  'The v2 reader still returns its archived model, not a relabelled v3 value';
END $history$;
ROLLBACK;

-- Only the before-fixture crossed COMMIT. Remove its exact synthetic objects
-- and restore the old aggregate day so subsequent shared-stack probes start clean.
BEGIN;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DELETE FROM public.object WHERE id IN (SELECT id FROM pna_completion_witness);
DELETE FROM public.object WHERE id='ORGRUN999999NC99';
DELETE FROM public.metric_snapshot WHERE snapshot_date='2025-03-03';
INSERT INTO public.metric_snapshot SELECT * FROM pna_completion_original_day;
REFRESH MATERIALIZED VIEW internal.mv_filtered_objects;
COMMIT;
