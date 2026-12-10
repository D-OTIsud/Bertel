-- Verify the editor's exact zero-photo search independently of the
-- eight-essential completeness score. Synthetic data is discarded at the end.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);

INSERT INTO public.object(id,object_type,name,status,is_test) VALUES
  ('HOTRUN999999ZP01','HOT','Qzzeroimages empty','published',false),
  ('HOTRUN999999ZP02','HOT','Qzzeroimages nonphoto media','published',false),
  ('HOTRUN999999ZP03','HOT','Qzzeroimages one photo','published',false),
  ('HOTRUN999999ZP04','HOT','Qzzeroimages four photos without contact','published',false),
  ('HOTRUN999999ZP05','HOT','Qzzeroimages unpublished photo','published',false),
  ('HOTRUN999999ZP06','HOT','Qzzeroimages empty album with complete text','published',false);
INSERT INTO public.object_location(object_id,city,postcode,code_insee,is_main_location,latitude,longitude)
SELECT id,'Entre-Deux','97414','97403',true,-21.25,55.47
FROM public.object WHERE id BETWEEN 'HOTRUN999999ZP01' AND 'HOTRUN999999ZP06';
-- Except for 01, each record has all the non-photo essentials. 04 lacks contact.
INSERT INTO public.object_taxonomy(object_id,domain,ref_code_id)
SELECT o.id,'taxonomy_hot',r.id FROM public.object o CROSS JOIN public.ref_code r
WHERE o.id BETWEEN 'HOTRUN999999ZP02' AND 'HOTRUN999999ZP06'
  AND r.domain='taxonomy_hot' AND r.code='hotel' AND r.is_active AND r.is_assignable;
INSERT INTO public.object_capacity(object_id,metric_id,value_integer)
SELECT o.id,m.id,4 FROM public.object o CROSS JOIN public.ref_capacity_metric m
WHERE o.id BETWEEN 'HOTRUN999999ZP02' AND 'HOTRUN999999ZP06' AND m.code='max_capacity';
INSERT INTO public.object_description(object_id,description,description_chapo)
SELECT id,'Synthetic hotel description','Synthetic introduction' FROM public.object
WHERE id BETWEEN 'HOTRUN999999ZP02' AND 'HOTRUN999999ZP06';
INSERT INTO public.contact_channel(object_id,kind_id,value,is_public)
SELECT o.id,c.id,'0262000000',true FROM public.object o CROSS JOIN public.ref_code_contact_kind c
WHERE o.id BETWEEN 'HOTRUN999999ZP02' AND 'HOTRUN999999ZP06'
  AND o.id<>'HOTRUN999999ZP04' AND c.code='phone';
INSERT INTO public.tag_link(target_table,target_pk,tag_id)
SELECT 'object',o.id,t.id FROM public.object o CROSS JOIN (SELECT id FROM public.ref_tag ORDER BY id LIMIT 1) t
WHERE o.id BETWEEN 'HOTRUN999999ZP02' AND 'HOTRUN999999ZP06';
INSERT INTO public.media(object_id,media_type_id,url,title,position,is_main,is_published,visibility)
SELECT m.object_id,t.id,'https://example.invalid/zero-photos/'||m.object_id||'/'||m.pos,
       'Synthetic media',m.pos,m.pos=1,m.published,'public'
FROM (VALUES
  ('HOTRUN999999ZP02','video',1,true),('HOTRUN999999ZP02','brochure_pdf',2,true),
  ('HOTRUN999999ZP02','logo',3,true),('HOTRUN999999ZP02','plan',4,true),
  ('HOTRUN999999ZP03','photo',1,true),
  ('HOTRUN999999ZP04','photo',1,true),('HOTRUN999999ZP04','photo',2,true),
  ('HOTRUN999999ZP04','photo',3,true),('HOTRUN999999ZP04','photo',4,true),
  ('HOTRUN999999ZP05','photo',1,false)
) AS m(object_id,code,pos,published) JOIN public.ref_code_media_type t ON t.code=m.code;

-- Including draft uses the live source so new transaction-local fixtures are visible.
CREATE FUNCTION pg_temp.zero_photo_matches(filters jsonb) RETURNS text[] LANGUAGE sql AS $$
  SELECT array_agg(object_id ORDER BY object_id) FROM api.get_filtered_object_ids(
    filters,ARRAY['HOT']::public.object_type[],ARRAY['published','draft']::public.object_status[],'Qzzeroimages')
$$;
DO $editor$
DECLARE
  zero_filter constant jsonb := '{"missing_essentials_any":["photos"]}';
  zero_ids constant text[] := ARRAY['HOTRUN999999ZP01','HOTRUN999999ZP02','HOTRUN999999ZP06'];
  hotel_types constant public.object_type[] := ARRAY['HOT']::public.object_type[];
  statuses constant public.object_status[] := ARRAY['published','draft']::public.object_status[];
  cards jsonb; markers jsonb; ids text[];
  is_v2 boolean := EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema='internal' AND table_name='v_object_essentials' AND column_name='model_version');
BEGIN
  ASSERT api.current_user_can_edit_objects() IS TRUE;
  ASSERT (SELECT count(*) FROM public.media WHERE object_id='HOTRUN999999ZP02')=4,
    'Non-photo witness requires four real media types';
  ids:=pg_temp.zero_photo_matches(zero_filter);
  ASSERT ids IS NOT DISTINCT FROM zero_ids,format('Exact zero-photo set expected %s, got %s',zero_ids,ids);
  ASSERT pg_temp.zero_photo_matches('{"missing_essentials_any":["photos","contact"]}')
    IS NOT DISTINCT FROM ARRAY['HOTRUN999999ZP01','HOTRUN999999ZP02','HOTRUN999999ZP04','HOTRUN999999ZP06'],
    'Selected missing fields combine with OR';
  ASSERT pg_temp.zero_photo_matches(zero_filter || '{"missing_essentials_buckets":["few"]}')
    IS NOT DISTINCT FROM CASE WHEN is_v2 THEN ARRAY['HOTRUN999999ZP02','HOTRUN999999ZP06']
      ELSE ARRAY['HOTRUN999999ZP06'] END, 'Zero photos must intersect with the separate few bucket';
  ASSERT pg_temp.zero_photo_matches(zero_filter || '{"missing_essentials_buckets":["many"]}')
    IS NOT DISTINCT FROM ARRAY['HOTRUN999999ZP01'], 'Zero photos must intersect with the separate many bucket';
  ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='HOTRUN999999ZP03') = ARRAY['photos'],
    'The one-photo record still falls below the completeness target';
  cards:=api.list_object_resources_filtered_page(NULL,ARRAY['fr'],100,zero_filter,hotel_types,statuses,
    'Qzzeroimages','none',NULL,NULL,'card')::jsonb;
  SELECT array_agg(d->>'id' ORDER BY d->>'id') INTO ids FROM jsonb_array_elements(cards->'data') d;
  ASSERT ids IS NOT DISTINCT FROM zero_ids AND (cards->'meta'->>'total')::integer=cardinality(zero_ids),
    'Card IDs and total must use the exact zero-photo set';
  markers:=api.list_object_markers(hotel_types,statuses,zero_filter,'Qzzeroimages')::jsonb;
  SELECT array_agg(d->>'id' ORDER BY d->>'id') INTO ids FROM jsonb_array_elements(markers) d;
  ASSERT ids IS NOT DISTINCT FROM zero_ids, 'Markers must use the same zero-photo set as cards';
END
$editor$;

SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fc010000-0000-4000-8000-000000000099"}',true);
SET LOCAL ROLE authenticated;
DO $reader$
BEGIN
  ASSERT api.current_user_can_edit_objects() IS FALSE;
  ASSERT pg_temp.zero_photo_matches('{"missing_essentials_any":["photos"]}')
    IS NOT DISTINCT FROM ARRAY['HOTRUN999999ZP01','HOTRUN999999ZP02','HOTRUN999999ZP03',
                               'HOTRUN999999ZP04','HOTRUN999999ZP05','HOTRUN999999ZP06'],
    'The editorial photo filter stays inactive for a reader';
END
$reader$;
RESET ROLE;
ROLLBACK;
