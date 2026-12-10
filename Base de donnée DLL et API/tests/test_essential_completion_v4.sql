-- Disposable synthetic R1 evidence and cutover checks. Every mutation rolls back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);

CREATE TEMP TABLE v4_witness(id text PRIMARY KEY,object_type public.object_type,kind text);
INSERT INTO v4_witness
SELECT left(t::text,3)||'RUN999999V401',t,'complete'
FROM unnest(enum_range(NULL::public.object_type)) t WHERE t<>'ORG';
INSERT INTO v4_witness VALUES
 ('PNARUN999999V402','PNA','contact_unknown'),('PNARUN999999V403','PNA','contact_na'),
 ('PNARUN999999V404','PNA','contact_private'),('PNARUN999999V405','PNA','media_private'),
 ('PNARUN999999V406','PNA','media_unpublished'),('PNARUN999999V407','PNA','media_expired'),
 ('PNARUN999999V408','PNA','media_null_visibility'),('PNARUN999999V409','PNA','media_org_attribution'),
 ('PNARUN999999V410','PNA','description_translation'),('PNARUN999999V411','PNA','description_split_languages'),
 ('PNARUN999999V412','PNA','description_private'),('PNARUN999999V413','PNA','identity_category'),
 ('PNARUN999999V414','PNA','media_document'),('PNARUN999999V415','PNA','test_realm'),
 ('HOTRUN999999V402','HOT','capacity_zero'),('HOTRUN999999V403','HOT','capacity_expired'),
 ('HOTRUN999999V404','HOT','capacity_future'),('HOTRUN999999V405','HOT','room_shell'),
 ('HOTRUN999999V406','HOT','room_quantified'),('HOTRUN999999V407','HOT','room_incomplete'),
 ('HPARUN999999V402','HPA','pitches'),('HPARUN999999V403','HPA','units_shell'),
 ('FMARUN999999V402','FMA','event_empty'),('FMARUN999999V403','FMA','event_occurrence'),
 ('FMARUN999999V404','FMA','event_infinite'),('ITIRUN999999V402','ITI','itinerary_empty');

INSERT INTO public.object(id,object_type,name,status)
VALUES('ORGRUN999999V499','ORG','Qzessentialv4 synthetic organization','published');
INSERT INTO public.org_config(org_object_id,access_scope,is_test_org)
VALUES('ORGRUN999999V499','own_objects_only',true);
INSERT INTO public.object(id,object_type,name,status)
SELECT id,object_type,'Qzessentialv4 '||kind||' '||object_type::text,
 CASE WHEN kind IN ('complete','test_realm') THEN 'published' ELSE 'draft' END::public.object_status FROM v4_witness;
INSERT INTO public.object_org_link(object_id,org_object_id,role_id,is_primary)
SELECT 'PNARUN999999V415','ORGRUN999999V499',id,true FROM public.ref_org_role WHERE code='publisher';
INSERT INTO public.object_location(object_id,city,postcode,code_insee,latitude,longitude,is_main_location)
SELECT id,'Entre-Deux','97414','97403',-21.246,55.467,true FROM v4_witness;
INSERT INTO public.object_taxonomy(object_id,domain,ref_code_id)
SELECT w.id,r.domain,r.id FROM v4_witness w CROSS JOIN LATERAL(
 SELECT domain,id FROM public.ref_code WHERE domain='taxonomy_'||lower(w.object_type::text)
 AND is_active AND is_assignable ORDER BY code LIMIT 1) r WHERE kind<>'identity_category';
INSERT INTO public.contact_channel(object_id,kind_id,value,is_public)
SELECT w.id,k.id,'0262000000',w.kind<>'contact_private' FROM v4_witness w
JOIN public.ref_code_contact_kind k ON k.code='phone' WHERE kind NOT IN ('contact_unknown','contact_na');
INSERT INTO internal.object_visitor_information(object_id,no_public_contact)
VALUES('PNARUN999999V403',true);
INSERT INTO public.object_description(object_id,description,description_chapo,visibility,description_i18n,description_chapo_i18n)
SELECT id,CASE WHEN kind IN ('description_translation','description_split_languages') THEN NULL ELSE 'Synthetic visitor description.' END,
 CASE WHEN kind IN ('description_translation','description_split_languages') THEN NULL ELSE 'Synthetic visitor introduction.' END,
 CASE WHEN kind='description_private' THEN 'private' ELSE 'public' END,
 CASE WHEN kind IN ('description_translation','description_split_languages') THEN '{"en":"Visitor description"}'::jsonb END,
 CASE WHEN kind='description_translation' THEN '{"en":"Visitor introduction"}'::jsonb
      WHEN kind='description_split_languages' THEN '{"de":"Besucher"}'::jsonb END FROM v4_witness;
INSERT INTO public.media(object_id,media_type_id,url,is_published,visibility,rights_expires_at,org_object_id)
SELECT w.id,t.id,'https://example.invalid/essential-v4/'||w.id,
 w.kind<>'media_unpublished',CASE WHEN w.kind='media_private' THEN 'private'
   WHEN w.kind='media_null_visibility' THEN NULL ELSE 'public' END,
 CASE WHEN w.kind='media_expired' THEN (now() AT TIME ZONE 'Indian/Reunion')::date-1 END,
 CASE WHEN w.kind='media_org_attribution' THEN 'ORGRUN999999V499' END
FROM v4_witness w JOIN public.ref_code_media_type t ON t.code=CASE WHEN w.kind='media_document' THEN 'brochure_pdf' ELSE 'video' END;
INSERT INTO public.object_capacity(object_id,metric_id,value_integer,effective_from,effective_to)
SELECT w.id,m.id,CASE WHEN kind='capacity_zero' THEN 0 ELSE 4 END,
 CASE WHEN kind='capacity_future' THEN (now() AT TIME ZONE 'Indian/Reunion')::date+1 END,
 CASE WHEN kind='capacity_expired' THEN (now() AT TIME ZONE 'Indian/Reunion')::date-1 END
FROM v4_witness w JOIN public.ref_capacity_metric m ON m.code=CASE WHEN kind='pitches' THEN 'pitches' ELSE 'max_capacity' END
WHERE (kind='complete' AND object_type IN ('HOT','HLO','RVA','HPA','CAMP'))
 OR kind IN ('capacity_zero','capacity_expired','capacity_future','pitches');
INSERT INTO public.object_room_type(object_id,code,name,total_rooms,capacity_total,is_published)
SELECT id,'synthetic-unit','Synthetic unit',1,CASE WHEN kind IN ('room_quantified','room_incomplete') THEN 2 END,true
FROM v4_witness WHERE kind IN ('room_shell','room_quantified','room_incomplete','units_shell');
INSERT INTO public.object_room_type(object_id,code,name,total_rooms,capacity_total,is_published)
VALUES('HOTRUN999999V407','incomplete-unit','Incomplete synthetic unit',1,NULL,true);
INSERT INTO public.object_fma(object_id,event_start_date)
SELECT id,CASE WHEN kind='complete' THEN (now() AT TIME ZONE 'Indian/Reunion')::date
 WHEN kind='event_infinite' THEN 'infinity'::date END FROM v4_witness WHERE object_type='FMA';
INSERT INTO public.object_fma_occurrence(object_id,start_at,end_at)
VALUES('FMARUN999999V403','2026-12-10 08:00:00+04','2026-12-10 09:00:00+04');
INSERT INTO public.object_iti(object_id,geom)
SELECT id,CASE WHEN kind='complete' THEN extensions.st_geogfromtext('SRID=4326;LINESTRING(55.46 -21.24,55.47 -21.25)') END
FROM v4_witness WHERE object_type='ITI';

DO $evidence$
DECLARE w record; e record;
BEGIN
 ASSERT (SELECT count(*) FROM v4_witness WHERE kind='complete')=18;
 ASSERT (SELECT count(*) FROM public.object WHERE id IN (SELECT id FROM v4_witness))=(SELECT count(*) FROM v4_witness);
 ASSERT api.get_visitor_completion_model()->>'model_version'='visitor-completion-v3';
 ASSERT api.get_visitor_completion_model()->>'as_of'=((now() AT TIME ZONE 'Indian/Reunion')::date)::text;
 ASSERT NOT EXISTS(SELECT 1 FROM internal.visitor_completion_activation_v4);
 ASSERT NOT internal.visitor_completion_has_text_v4(E'\t\n\r');
 ASSERT NOT internal.visitor_completion_has_text_v4(U&'\00A0\FEFF');
 ASSERT internal.visitor_completion_has_text_v4(E'\t texte \n');
 ASSERT internal.visitor_completion_media_url_v4(E'\tHTTPS://cdn.example:65535/image.jpg\n');
 ASSERT NOT internal.visitor_completion_media_url_v4('javascript:alert(1)');
 ASSERT NOT internal.visitor_completion_media_url_v4('https://cdn.example:65536/image.jpg');
 ASSERT NOT internal.visitor_completion_media_url_v4('https://user:password@cdn.example/image.jpg');
 ASSERT NOT internal.visitor_completion_media_url_v4(E'https://cdn.example/image\n.jpg');
 ASSERT NOT internal.visitor_completion_media_url_v4(E'https://cdn.example/\\image.jpg');
 FOR w IN SELECT * FROM v4_witness LOOP
   SELECT * INTO STRICT e FROM internal.v_object_essentials_v4 WHERE object_id=w.id;
   ASSERT e.model_version='visitor-completion-v4';
   IF w.kind IN ('complete','test_realm','contact_na','media_null_visibility','media_org_attribution','description_translation','room_quantified','pitches','event_occurrence') THEN
     ASSERT e.missing_essentials='{}'::text[],format('%s unexpectedly missing %s',w.kind,e.missing_essentials);
     ASSERT e.essential_earned=e.essential_applicable_count;
   ELSIF w.kind IN ('contact_unknown','contact_private') THEN ASSERT e.missing_essentials=ARRAY['contact'];
   ELSIF w.kind IN ('media_private','media_unpublished','media_expired','media_document') THEN ASSERT e.missing_essentials=ARRAY['public_media'];
   ELSIF w.kind IN ('description_split_languages','description_private') THEN ASSERT e.missing_essentials=ARRAY['description'];
   ELSIF w.kind='identity_category' THEN ASSERT e.missing_essentials=ARRAY['identity'];
   ELSIF w.kind IN ('capacity_zero','capacity_expired','capacity_future','room_shell','room_incomplete','units_shell') THEN ASSERT e.missing_essentials=ARRAY['capacity'];
   ELSIF w.kind IN ('event_empty','event_infinite') THEN ASSERT e.missing_essentials=ARRAY['event_date'];
   ELSIF w.kind='itinerary_empty' THEN ASSERT e.missing_essentials=ARRAY['itinerary'];
   ELSE RAISE EXCEPTION 'Unhandled fixture %',w.kind;
   END IF;
 END LOOP;
 ASSERT (SELECT essential_applicable_count FROM internal.v_object_essentials_v4 WHERE object_id='PNARUN999999V403')=4;
 ASSERT (SELECT essential_applicable_count FROM internal.v_object_essentials_v4 WHERE object_id='RESRUN999999V401')=5;
 ASSERT (SELECT essential_applicable_count FROM internal.v_object_essentials_v4 WHERE object_id='HOTRUN999999V401')=6;
 ASSERT NOT EXISTS(SELECT 1 FROM internal.v_object_essentials_v4 WHERE object_type='ORG');
 ASSERT (SELECT definition_sha256 FROM routine_guard.current_fingerprint('api.get_dashboard_completeness(public.object_type[],public.object_status[],jsonb,date,date,integer)'))
  ='d7dc4443357e696a0fbc33de843b25cc25be9e5012df0cb8e9d4c5357d4abb00','Legacy live dashboard is unchanged';
 ASSERT NOT has_function_privilege('authenticated','internal.activate_visitor_completion_v4(text,text)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','internal.activate_visitor_completion_v4(text,text)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','api.get_visitor_completion_model()','EXECUTE');
END $evidence$;

-- Later actual public contact is retained, reinstates and earns its criterion.
INSERT INTO public.contact_channel(object_id,kind_id,value,is_public)
SELECT 'PNARUN999999V403',id,'0262000001',true FROM public.ref_code_contact_kind WHERE code='phone';
DO $$ BEGIN
 ASSERT (SELECT a_contact AND e_contact AND cardinality(missing_essentials)=0
   AND essential_applicable_count=5 FROM internal.v_object_essentials_v4 WHERE object_id='PNARUN999999V403');
END $$;

-- Before activation the legacy writer still uses its own unchanged formulas.
SELECT api.capture_metric_snapshots((now() AT TIME ZONE 'Indian/Reunion')::date);
CREATE TEMP TABLE v4_archive_before AS SELECT * FROM public.metric_snapshot WHERE metric_key IN(
 'completeness_avg','completeness_complete_pct','completeness_v2_avg','completeness_v2_complete_pct','completeness_v3_avg','completeness_v3_complete_pct');
CREATE TEMP TABLE v4_archive_hash AS SELECT internal.visitor_completion_archive_sha256_v4() AS sha256;
DO $activation$
DECLARE result jsonb; reviewed text;
BEGIN
 reviewed:=(SELECT sha256 FROM v4_archive_hash);
 BEGIN
   PERFORM internal.activate_visitor_completion_v4(repeat('0',64),'synthetic-essential-v4');
   RAISE EXCEPTION 'Activation accepted an unreviewed archive hash';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 ASSERT NOT EXISTS(SELECT 1 FROM internal.visitor_completion_activation_v4);
 INSERT INTO public.metric_snapshot(snapshot_date,scope,scope_key,metric_key,value,denominator,is_test)
 VALUES('1900-01-01','global','synthetic-v4-drift','completeness_v2_avg',0,1,false);
 BEGIN
   PERFORM internal.activate_visitor_completion_v4(reviewed,'synthetic-essential-v4');
   RAISE EXCEPTION 'Activation failed to detect a changed archive';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 DELETE FROM public.metric_snapshot WHERE snapshot_date='1900-01-01' AND scope_key='synthetic-v4-drift';
 result:=internal.activate_visitor_completion_v4(reviewed,'synthetic-essential-v4');
 ASSERT result->>'model_version'='visitor-completion-v4';
 ASSERT internal.visitor_completion_archive_sha256_v4()=reviewed;
 ASSERT (internal.activate_visitor_completion_v4(reviewed,'synthetic-essential-v4'))->>'model_version'='visitor-completion-v4';
 BEGIN
   PERFORM internal.activate_visitor_completion_v4(reviewed,'different-synthetic-release');
   RAISE EXCEPTION 'Activation receipt was overwritten';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $activation$;
SELECT api.capture_metric_snapshots((now() AT TIME ZONE 'Indian/Reunion')::date);
SELECT api.capture_metric_snapshots('1900-01-02');
DO $history$
DECLARE realm boolean; expected numeric; actual numeric; series jsonb;
BEGIN
 ASSERT internal.visitor_completion_archive_sha256_v4()=(SELECT sha256 FROM v4_archive_hash);
 ASSERT NOT EXISTS((SELECT * FROM v4_archive_before EXCEPT SELECT * FROM public.metric_snapshot)
  UNION ALL (SELECT * FROM public.metric_snapshot WHERE metric_key IN(
   'completeness_avg','completeness_complete_pct','completeness_v2_avg','completeness_v2_complete_pct','completeness_v3_avg','completeness_v3_complete_pct')
   EXCEPT SELECT * FROM v4_archive_before));
 ASSERT NOT EXISTS(SELECT 1 FROM public.metric_snapshot WHERE snapshot_date='1900-01-02' AND metric_key LIKE 'completeness%');
 ASSERT EXISTS(SELECT 1 FROM public.metric_snapshot WHERE snapshot_date='1900-01-02' AND metric_key='corpus_count');
 FOREACH realm IN ARRAY ARRAY[false,true] LOOP
   SELECT round(sum(type_score*n)/nullif(sum(n),0),1) INTO expected FROM (
     SELECT e.object_type,count(*)::numeric n,round(avg(CASE WHEN cardinality(e.missing_essentials)=0 THEN 100
       ELSE least(99,round(100.0*e.essential_earned/e.essential_applicable_count)::int) END)) type_score
     FROM internal.v_object_essentials_v4 e JOIN public.object o ON o.id=e.object_id
     WHERE o.status='published' AND o.is_test=realm GROUP BY e.object_type) types;
   SELECT value INTO actual FROM public.metric_snapshot WHERE snapshot_date=(now() AT TIME ZONE 'Indian/Reunion')::date
    AND is_test=realm AND scope='global' AND metric_key='completeness_v4_avg';
   ASSERT actual IS NOT DISTINCT FROM expected,'v4 capture preserves realm and type-weighted averaging';
   ASSERT (SELECT count(*) FROM public.metric_snapshot WHERE snapshot_date=(now() AT TIME ZONE 'Indian/Reunion')::date
     AND is_test=realm AND scope='type' AND scope_key='PNA' AND metric_key='completeness_v4_complete_pct')=1;
 END LOOP;
 series:=api.get_metric_snapshot_series_with_bounds('completeness_v4_avg','global','',
   (now() AT TIME ZONE 'Indian/Reunion')::date,(now() AT TIME ZONE 'Indian/Reunion')::date,'day');
 ASSERT jsonb_array_length(series->'points')=1;
 ASSERT (SELECT count(*) FROM pg_event_trigger WHERE evtname IN(
   'bertel_routine_guard_start','bertel_routine_guard_end','bertel_routine_guard_drop') AND evtenabled IN ('O','A'))=3;
END $history$;
ROLLBACK;
