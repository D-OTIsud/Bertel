-- Final additive dashboard scope/headline contract, after the Explorer facades.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $dashboard$
DECLARE result jsonb; headline jsonb; legacy_headline jsonb; row jsonb; expected numeric;
  filters jsonb; types public.object_type[]:=ARRAY['PNA','HOT','ITI','FMA']::public.object_type[];
  statuses public.object_status[]:=ARRAY['published','draft']::public.object_status[];
BEGIN
 FOREACH filters IN ARRAY ARRAY['{}'::jsonb,
   '{"completion_model":"v4","missing_essentials_buckets":["many","few"]}'::jsonb,
   '{"completion_model":"v4","missing_essentials_any":["public_media","contact"]}'::jsonb,
   '{"missing_essentials_any":["tags"]}'::jsonb] LOOP
   result:=api.get_dashboard_completeness_v4(types,statuses,filters,NULL,NULL,1000);
   ASSERT result->>'model_version'='visitor-completion-v4';
   FOR row IN SELECT * FROM jsonb_array_elements(result->'rows') LOOP
     SELECT round(avg(CASE WHEN cardinality(e.missing_essentials)=0 THEN 100
       ELSE least(99,round(100.0*e.essential_earned/e.essential_applicable_count)::int) END)) INTO expected
     FROM internal.v_object_essentials_v4 e JOIN internal.get_filtered_object_ids_for_completion(filters,types,statuses,NULL) pool
       ON pool.object_id=e.object_id WHERE e.object_type::text=row->>'type';
     ASSERT (row->>'avg_score')::numeric IS NOT DISTINCT FROM expected;
   END LOOP;
   headline:=api.get_dashboard_scorecards_v4(types,statuses,filters,NULL,NULL);
   SELECT round(sum((r->>'avg_score')::numeric*(r->>'total')::numeric)
      /nullif(sum((r->>'total')::numeric),0),1) INTO expected FROM jsonb_array_elements(result->'rows') r;
   ASSERT (headline->>'avg_completeness')::numeric IS NOT DISTINCT FROM expected,
     'Headline and type rows must use the same v4 model and scope';
 END LOOP;
 headline:=api.get_dashboard_scorecards_v4(types,statuses,'{}',NULL,NULL);
 legacy_headline:=api.get_dashboard_scorecards(types,statuses,'{}',NULL,NULL);
 ASSERT headline-'avg_completeness' IS NOT DISTINCT FROM legacy_headline-'avg_completeness',
   'All unrelated headline metrics keep their deployed formulas';
 ASSERT NOT has_function_privilege('anon','api.get_dashboard_completeness_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)','EXECUTE');
 ASSERT has_function_privilege('authenticated','api.get_dashboard_completeness_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)','EXECUTE');
END $dashboard$;

-- Exercise real authenticated RLS/ACL behavior rather than postgres with a JWT.
INSERT INTO public.object(id,object_type,name,status) VALUES
 ('HOTRUN999999DV41','HOT','Qzdashboardvfour public video','published'),
 ('HOTRUN999999DV42','HOT','Qzdashboardvfour unpublished video','published');
INSERT INTO public.object_location(object_id,city,postcode,code_insee,is_main_location,latitude,longitude)
SELECT id,'Entre-Deux','97414','97403',true,-21.25,55.47 FROM public.object WHERE id IN ('HOTRUN999999DV41','HOTRUN999999DV42');
INSERT INTO public.media(object_id,media_type_id,url,is_published,visibility)
SELECT o.id,t.id,'https://example.invalid/dashboard-v4/'||o.id,o.id='HOTRUN999999DV41','public'
FROM public.object o JOIN public.ref_code_media_type t ON t.code='video' WHERE o.id IN ('HOTRUN999999DV41','HOTRUN999999DV42');
INSERT INTO auth.users(id,email) VALUES('00000000-0000-4000-a000-00000000bc41','v4-dashboard-editor@example.invalid');
INSERT INTO public.app_user_profile(id,role) VALUES('00000000-0000-4000-a000-00000000bc41','super_admin')
ON CONFLICT(id) DO UPDATE SET role=EXCLUDED.role;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-00000000bc41"}',true);
SET LOCAL ROLE authenticated;
DO $authenticated_scope$
DECLARE filters jsonb:='{"completion_model":"v4","missing_essentials_any":["public_media"]}';
 types public.object_type[]:=ARRAY['HOT']::public.object_type[];
 statuses public.object_status[]:=ARRAY['published','draft']::public.object_status[];
 expected integer; expected_cities integer; result jsonb; actual integer;
BEGIN
 ASSERT api.current_user_can_edit_objects() IS TRUE;
 SELECT count(*) INTO expected FROM api.get_filtered_object_ids_v4(filters,types,statuses,NULL);
 ASSERT expected>0;
 ASSERT EXISTS(SELECT 1 FROM api.get_filtered_object_ids_v4(filters,types,statuses,NULL) WHERE object_id='HOTRUN999999DV42'),
   'The authenticated editor sees the public fiche whose video is unpublished';
 ASSERT NOT EXISTS(SELECT 1 FROM api.get_filtered_object_ids_v4(filters,types,statuses,NULL) WHERE object_id='HOTRUN999999DV41'),
   'The public video satisfies the v4 media criterion';
 result:=api.get_dashboard_type_breakdown_v4(types,statuses,filters,NULL,NULL);
 ASSERT (result->>'total')::integer=expected,'V4 type breakdown must use the same filtered object set';
 result:=api.get_dashboard_actualisation_v4(types,statuses,filters,NULL,NULL,90);
 SELECT coalesce(sum((row->>'total')::integer),0) INTO actual FROM jsonb_array_elements(result->'rows') row;
 ASSERT actual=expected,'V4 actualisation must use the same filtered object set';
 result:=api.get_dashboard_distinction_overview_v4(types,statuses,filters,NULL,NULL);
 ASSERT (result->>'total_scoped')::integer=expected,'V4 distinctions must use the same filtered object set';
 SELECT count(DISTINCT pool.object_id) INTO expected_cities FROM api.get_filtered_object_ids_v4(filters,types,statuses,NULL) pool
 JOIN public.object_location loc ON loc.object_id=pool.object_id AND loc.is_main_location IS TRUE
 WHERE loc.city IS NOT NULL AND loc.city<>'';
 result:=api.get_dashboard_city_distribution_v4(types,statuses,filters,NULL,NULL,100000);
 SELECT coalesce(sum((row->>'count')::integer),0) INTO actual FROM jsonb_array_elements(result->'rows') row;
 ASSERT actual=expected_cities,'V4 city distribution preserves its existing located-object subset';
 ASSERT api.get_dashboard_type_breakdown_v4(types,statuses,'{}',NULL,NULL)->>'total'
   =api.get_dashboard_type_breakdown(types,statuses,'{}',NULL,NULL)->>'total','No-filter legacy scope is preserved';
 ASSERT api.get_dashboard_distinction_overview_v4(types,statuses,'{}',NULL,NULL)
   =api.get_dashboard_distinction_overview(types,statuses,'{}',NULL,NULL),'Unfiltered distinctions retain their exact deployed response';
 ASSERT has_function_privilege('authenticated','api.get_dashboard_actualisation_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','api.get_dashboard_actualisation_v4(public.object_type[],public.object_status[],jsonb,date,date,integer)','EXECUTE');
END $authenticated_scope$;
RESET ROLE;
ROLLBACK;
