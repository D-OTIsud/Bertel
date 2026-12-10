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
ROLLBACK;
