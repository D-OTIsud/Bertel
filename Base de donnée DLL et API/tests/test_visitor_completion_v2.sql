-- V2 shared essentials, Explorer membership and historical model separation.
-- Real RPCs and nonempty fixtures; all synthetic state rolls back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);

INSERT INTO public.object(id,object_type,name,status,is_test) VALUES
 ('PNARUN999999VC01','PNA','Qzvisitor unknown access','published',false),
 ('PNARUN999999VC02','PNA','Qzvisitor unrestricted','published',false),
 ('PNARUN999999VC03','PNA','Qzvisitor closed','published',false),
 ('PNARUN999999VC04','PNA','Qzvisitor missing main pin','draft',false),
 ('PNARUN999999VC05','PNA','Qzvisitor video only','published',false),
 ('PCURUN999999VC01','PCU','Qzvisitor no mediation','published',false),
 ('PCURUN999999VC02','PCU','Qzvisitor independent amenity','published',false),
 ('PCURUN999999VC03','PCU','Qzvisitor conflicting offer','published',false),
 ('PCURUN999999VC04','PCU','Qzvisitor accessibility only','published',false);
INSERT INTO public.object_location(object_id,city,postcode,code_insee,is_main_location,latitude,longitude)
SELECT id,'Entre-Deux','97414','97403',true,
 CASE WHEN id='PNARUN999999VC04' THEN NULL ELSE -21.25 END,
 CASE WHEN id='PNARUN999999VC04' THEN NULL ELSE 55.47 END
FROM public.object WHERE name LIKE 'Qzvisitor%';
INSERT INTO public.object_taxonomy(object_id,domain,ref_code_id)
SELECT o.id,t.domain,t.id FROM public.object o
CROSS JOIN LATERAL (
 SELECT r.domain,r.id FROM public.ref_code r
 WHERE r.domain='taxonomy_'||lower(o.object_type::text) AND r.is_active AND r.is_assignable
 ORDER BY r.code LIMIT 1
) t WHERE o.name LIKE 'Qzvisitor%';
INSERT INTO public.object_description(object_id,description,description_chapo)
SELECT id,'Documented synthetic visitor information','Synthetic introduction'
FROM public.object WHERE name LIKE 'Qzvisitor%';
INSERT INTO public.contact_channel(object_id,kind_id,value,is_public)
SELECT o.id,k.id,'0262000000',true FROM public.object o
JOIN public.ref_code_contact_kind k ON k.code='phone' WHERE o.name LIKE 'Qzvisitor%';
INSERT INTO public.tag_link(target_table,target_pk,tag_id)
SELECT 'object',o.id,t.id FROM public.object o
CROSS JOIN (SELECT id FROM public.ref_tag ORDER BY id LIMIT 1) t
WHERE o.name LIKE 'Qzvisitor%';
INSERT INTO public.media(object_id,media_type_id,url,title,position,is_main,is_published,visibility)
SELECT o.id,t.id,'https://example.invalid/visitor-v2/'||o.id||'/'||n,
 'Synthetic visitor media',n,n=1,true,'public'
FROM public.object o CROSS JOIN generate_series(1,4) n
JOIN public.ref_code_media_type t
 ON t.code=CASE WHEN o.id='PNARUN999999VC05' THEN 'video' ELSE 'photo' END
WHERE o.name LIKE 'Qzvisitor%';
INSERT INTO internal.object_visitor_information(object_id,pna_access,visit_no_offer)
SELECT id,CASE WHEN object_type='PNA' AND id<>'PNARUN999999VC01' THEN
 CASE WHEN id='PNARUN999999VC03' THEN 'closed_to_public' ELSE 'unrestricted' END END,
 CASE WHEN object_type='PCU' AND id<>'PCURUN999999VC04' THEN true END
FROM public.object WHERE name LIKE 'Qzvisitor%';
INSERT INTO public.object_amenity(object_id,amenity_id)
SELECT 'PCURUN999999VC02',a.id FROM public.ref_amenity a
JOIN public.ref_code_amenity_family f ON f.id=a.family_id
WHERE f.code NOT IN ('accessibility','visit_mediation') AND a.scope IN ('object','both')
ORDER BY a.code LIMIT 1;
INSERT INTO public.object_amenity(object_id,amenity_id)
SELECT 'PCURUN999999VC03',id FROM public.ref_amenity WHERE code='visite_guidee';
INSERT INTO public.object_amenity(object_id,amenity_id)
SELECT 'PCURUN999999VC04',a.id FROM public.ref_amenity a
JOIN public.ref_code_amenity_family f ON f.id=a.family_id WHERE f.code='accessibility'
ORDER BY a.code LIMIT 1;

DO $essentials$
DECLARE r record; result jsonb; actual text[];
BEGIN
 ASSERT (SELECT count(*) FROM internal.v_object_essentials WHERE object_id LIKE '%999999VC%')=9,
   'Fixtures must be visible and nonempty';
 ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='PNARUN999999VC01')=ARRAY['type_block'],
   'PNA needs an explicit access answer; arbitrary existing information cannot infer it';
 ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='PNARUN999999VC03')='{}'::text[],
   'Closed is a documented access answer, not missing information';
 ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='PNARUN999999VC04')=ARRAY['location'],
   'Commune without a main pin is not a complete location';
 ASSERT (SELECT n_photos FROM internal.v_object_essentials WHERE object_id='PNARUN999999VC05')=0,
   'Videos do not satisfy the attached-photo target';
 ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='PNARUN999999VC05')=ARRAY['photos'];
 SELECT * INTO STRICT r FROM internal.v_object_essentials WHERE object_id='PCURUN999999VC01';
 ASSERT r.a_typeblock IS FALSE AND r.essential_applicable_count=7 AND r.essential_earned=7
   AND cardinality(r.missing_essentials)=0,
   'Confirmed absence excludes only the mediation check, not a fictional filled field';
 SELECT * INTO STRICT r FROM internal.v_object_essentials WHERE object_id='PCURUN999999VC02';
 ASSERT r.a_typeblock IS TRUE AND r.e_typeblock IS TRUE,
   'An independent eligible amenity still satisfies its own expected information';
 ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='PCURUN999999VC03')=ARRAY['type_block'],
   'A new own visit offer makes the negative answer unresolved, even if the answer was saved first';
 ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='PCURUN999999VC04')=ARRAY['type_block'],
   'Accessibility amenities alone cannot satisfy visit information';
 result:=api.get_dashboard_completeness(ARRAY['PNA','PCU']::public.object_type[],
   ARRAY['published','draft']::public.object_status[],'{"search":"Qzvisitor"}',NULL,NULL,100);
 ASSERT result->>'model_version'='visitor-completion-v2';
 -- Search is supplied through the canonical filter engine; select the named fixtures
 -- below to verify membership independently of aggregate counts from the live corpus.
 SELECT array_agg(object_id ORDER BY object_id) INTO actual
 FROM api.get_filtered_object_ids('{"missing_essentials_any":["type_block"]}',
  ARRAY['PNA','PCU']::public.object_type[],ARRAY['published','draft']::public.object_status[],'Qzvisitor');
 ASSERT actual=ARRAY['PCURUN999999VC03','PCURUN999999VC04','PNARUN999999VC01'],
   format('Explorer missing type-block IDs disagree with v2 view: %s',actual);
 SELECT array_agg(object_id ORDER BY object_id) INTO actual
 FROM api.object_missing_essentials(ARRAY['PCURUN999999VC01','PCURUN999999VC03','PNARUN999999VC01'])
 WHERE 'type_block'=ANY(missing);
 ASSERT actual=ARRAY['PCURUN999999VC03','PNARUN999999VC01'],
   'Cards and filters use the same scoped missing identities';
END $essentials$;

-- A genuine historical observation must never be replaced by today's v2 math,
-- even when the scheduled writer is run for the same nominal day.
INSERT INTO public.metric_snapshot(snapshot_date,scope,scope_key,metric_key,value,denominator,is_test)
VALUES ('2025-02-02','global','','completeness_avg',12.3,17,false)
ON CONFLICT DO NOTHING;
CREATE TEMP TABLE visitor_v1_preimage AS
SELECT * FROM public.metric_snapshot WHERE metric_key IN ('completeness_avg','completeness_complete_pct');
SELECT api.capture_metric_snapshots('2025-02-02');
DO $history$
DECLARE expected numeric; captured numeric;
BEGIN
 ASSERT NOT EXISTS (
  (SELECT * FROM public.metric_snapshot WHERE metric_key IN ('completeness_avg','completeness_complete_pct')
   EXCEPT SELECT * FROM visitor_v1_preimage)
  UNION ALL
  (SELECT * FROM visitor_v1_preimage EXCEPT
   SELECT * FROM public.metric_snapshot WHERE metric_key IN ('completeness_avg','completeness_complete_pct'))
 ),'Every v1 value, timestamp and denominator must survive v2 capture unchanged';
 ASSERT EXISTS (SELECT 1 FROM public.metric_snapshot WHERE metric_key='completeness_v2_avg'
  AND snapshot_date='2025-02-02' AND is_test IS FALSE),'V2 capture has a separate metric identity';
 -- Capture reads published real/test objects directly, so compare against the
 -- same view and preserve the live KPI's existing type-then-global rounding.
 SELECT round(sum(type_score*n)/nullif(sum(n),0),1) INTO expected FROM (
  SELECT e.object_type,count(*)::numeric n,
   round(avg(CASE WHEN cardinality(e.missing_essentials)=0 THEN 100
    ELSE least(99,round(100.0*e.essential_earned/e.essential_applicable_count)::int) END)) type_score
  FROM internal.v_object_essentials e JOIN public.object o ON o.id=e.object_id
  WHERE o.status='published' AND o.is_test IS FALSE GROUP BY e.object_type
 ) by_type;
 SELECT value INTO captured FROM public.metric_snapshot WHERE snapshot_date='2025-02-02'
  AND is_test IS FALSE AND scope='global' AND metric_key='completeness_v2_avg';
 ASSERT captured IS NOT DISTINCT FROM expected,'History and live essential reducer agree';
 ASSERT NOT has_function_privilege('authenticated','internal.capture_dashboard_realm_snapshots(date,boolean)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','api.get_dashboard_completeness(object_type[],object_status[],jsonb,date,date,integer)','EXECUTE');
END $history$;
ROLLBACK;
