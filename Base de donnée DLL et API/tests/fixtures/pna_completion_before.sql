-- Disposable-only committed witnesses spanning the v2 -> PNA v3 migration.
-- Run in the SAME psql session as the migration and test_pna_visitor_completion.sql.
-- The final test removes these exact synthetic IDs; no real fixture is selected.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='internal'
  AND table_name='object_visitor_information' AND column_name='no_public_contact'),
  'PNA differential fixture must run before the v3 migration';
END $$;
CREATE TEMP TABLE pna_completion_witness(id text PRIMARY KEY,object_type public.object_type,case_name text);
INSERT INTO pna_completion_witness VALUES
 ('PNARUN999999NC01','PNA','unknown'),
 ('PNARUN999999NC02','PNA','public'),
 ('PNARUN999999NC03','PNA','private'),
 ('PNARUN999999NC05','PNA','no_channel'),
 ('PNARUN999999NC06','PNA','later_public'),
 ('PNARUN999999NC07','PNA','no_photo'),
 ('PNARUN999999NC08','PNA','test_realm');
INSERT INTO pna_completion_witness
SELECT left(type::text,3)||'RUN999999NC99',type,'other_type'
FROM unnest(enum_range(NULL::public.object_type)) type WHERE type NOT IN ('ORG','PNA');
INSERT INTO public.object(id,object_type,name,status)
VALUES ('ORGRUN999999NC99','ORG','Qzpnacontact synthetic test organization','published');
INSERT INTO public.org_config(org_object_id,access_scope,is_test_org)
VALUES ('ORGRUN999999NC99','own_objects_only',true);
INSERT INTO public.object(id,object_type,name,status)
SELECT id,object_type,'Qzpnacontact '||case_name||' '||object_type::text,'published' FROM pna_completion_witness;
INSERT INTO public.object_org_link(object_id,org_object_id,role_id,is_primary)
SELECT 'PNARUN999999NC08','ORGRUN999999NC99',id,true FROM public.ref_org_role WHERE code='publisher';
INSERT INTO public.object_location(object_id,city,postcode,code_insee,latitude,longitude,is_main_location)
SELECT id,'Entre-Deux','97414','97403',-21.246,55.467,true FROM pna_completion_witness;
INSERT INTO public.object_taxonomy(object_id,domain,ref_code_id)
SELECT w.id,r.domain,r.id FROM pna_completion_witness w
CROSS JOIN LATERAL (
 SELECT domain,id FROM public.ref_code WHERE domain='taxonomy_'||lower(w.object_type::text)
  AND is_active AND is_assignable ORDER BY code LIMIT 1
) r;
INSERT INTO public.object_description(object_id,description,description_chapo)
SELECT id,'Synthetic description documenting the visitor information.','Synthetic introduction.'
FROM pna_completion_witness;
INSERT INTO public.tag_link(target_table,target_pk,tag_id)
SELECT 'object',w.id,t.id FROM pna_completion_witness w
CROSS JOIN (SELECT id FROM public.ref_tag ORDER BY id LIMIT 1) t;
INSERT INTO public.media(object_id,media_type_id,url,title,is_main,is_published,visibility)
SELECT w.id,t.id,'https://example.invalid/pna-completion/'||w.id||'.jpg','Synthetic photo',true,true,'public'
FROM pna_completion_witness w JOIN public.ref_code_media_type t ON t.code='photo'
WHERE w.case_name<>'no_photo';
INSERT INTO internal.object_visitor_information(object_id,pna_access)
SELECT id,'unrestricted' FROM pna_completion_witness WHERE object_type='PNA';
INSERT INTO public.contact_channel(object_id,kind_id,value,is_public)
SELECT w.id,k.id,'0262000000',
 CASE WHEN w.case_name='private' THEN false ELSE true END
FROM pna_completion_witness w JOIN public.ref_code_contact_kind k ON k.code='phone'
WHERE w.case_name IN ('public','private') OR w.case_name='other_type';
-- A social/distribution presence is deliberately separate from a contact_channel.
INSERT INTO public.object_web_channel(object_id,kind_id,kind_domain,value,is_public)
SELECT 'PNARUN999999NC01',id,domain,'https://example.invalid/pna-social',true
FROM public.ref_code WHERE domain='social_network' AND is_active AND is_assignable ORDER BY code LIMIT 1;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM pna_completion_witness WHERE case_name='other_type')>=10;
 ASSERT (SELECT count(*) FROM public.object WHERE id IN (SELECT id FROM pna_completion_witness))
  =(SELECT count(*) FROM pna_completion_witness);
 ASSERT (SELECT is_test FROM public.object WHERE id='PNARUN999999NC08') IS TRUE;
 ASSERT (SELECT photo_target FROM internal.v_object_essentials WHERE object_id='PNARUN999999NC01')=4;
END $$;
-- Preserve only stable visitor-metric columns. New view columns may be appended.
CREATE TEMP TABLE pna_completion_other_before AS
SELECT e.object_id,to_jsonb(e)-'model_version' AS old_columns
FROM internal.v_object_essentials e JOIN pna_completion_witness w ON w.id=e.object_id
WHERE w.case_name='other_type';
CREATE TEMP TABLE pna_completion_missing_before AS
SELECT * FROM api.object_missing_essentials(ARRAY(
 SELECT id FROM pna_completion_witness WHERE case_name='other_type' ORDER BY id));
CREATE TEMP TABLE pna_completion_dashboard_before AS
SELECT jsonb_object_agg(r->>'type',r-'below_80') AS rows
FROM jsonb_array_elements(api.get_dashboard_completeness(
 ARRAY(SELECT object_type FROM pna_completion_witness WHERE case_name='other_type'),
 ARRAY['published','draft','hidden','archived']::public.object_status[],'{}',NULL,NULL,0)->'rows') r;
REFRESH MATERIALIZED VIEW internal.mv_filtered_objects;
CREATE TEMP TABLE pna_completion_original_day AS
SELECT * FROM public.metric_snapshot WHERE snapshot_date='2025-03-03';
SELECT api.capture_metric_snapshots('2025-03-03');
CREATE TEMP TABLE pna_completion_history_before AS
SELECT * FROM public.metric_snapshot
WHERE metric_key IN ('completeness_avg','completeness_complete_pct')
 OR (metric_key IN ('completeness_v2_avg','completeness_v2_complete_pct')
     AND (scope='global' OR (scope='type' AND scope_key='PNA')));
CREATE TEMP TABLE pna_completion_other_metrics_before AS
SELECT scope_key,metric_key,value,denominator,is_test FROM public.metric_snapshot
WHERE snapshot_date='2025-03-03' AND scope='type' AND scope_key<>'PNA'
 AND metric_key IN ('completeness_v2_avg','completeness_v2_complete_pct');
COMMIT;
