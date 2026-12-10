-- Versioned Explorer membership, pagination, markers and card labels.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);

INSERT INTO public.object(id,object_type,name,status,is_test) VALUES
  ('HOTRUN999999EV41','HOT','Qzesvfour published photo','published',false),
  ('HOTRUN999999EV42','HOT','Qzesvfour unpublished photo','published',false),
  ('HOTRUN999999EV43','HOT','Qzesvfour published video','published',false);

INSERT INTO public.object_location(object_id,city,postcode,code_insee,is_main_location,latitude,longitude)
SELECT id,'Entre-Deux','97414','97403',true,-21.25,55.47
FROM public.object WHERE id BETWEEN 'HOTRUN999999EV41' AND 'HOTRUN999999EV43';
INSERT INTO public.object_taxonomy(object_id,domain,ref_code_id)
SELECT o.id,'taxonomy_hot',r.id FROM public.object o CROSS JOIN public.ref_code r
WHERE o.id BETWEEN 'HOTRUN999999EV41' AND 'HOTRUN999999EV43'
  AND r.domain='taxonomy_hot' AND r.code='hotel' AND r.is_active AND r.is_assignable;
INSERT INTO public.object_capacity(object_id,metric_id,value_integer)
SELECT o.id,m.id,4 FROM public.object o CROSS JOIN public.ref_capacity_metric m
WHERE o.id BETWEEN 'HOTRUN999999EV41' AND 'HOTRUN999999EV43' AND m.code='max_capacity';
INSERT INTO public.object_description(object_id,description,description_chapo)
SELECT id,'Synthetic hotel description','Synthetic introduction' FROM public.object
WHERE id BETWEEN 'HOTRUN999999EV41' AND 'HOTRUN999999EV43';
INSERT INTO public.contact_channel(object_id,kind_id,value,is_public)
SELECT o.id,c.id,'0262000000',true FROM public.object o CROSS JOIN public.ref_code_contact_kind c
WHERE o.id BETWEEN 'HOTRUN999999EV41' AND 'HOTRUN999999EV43' AND c.code='phone';
INSERT INTO public.media(object_id,media_type_id,url,title,position,is_main,is_published,visibility)
SELECT m.object_id,t.id,'https://example.invalid/essential-v4/'||m.object_id,
       'Synthetic media',1,true,m.published,'public'
FROM (VALUES
  ('HOTRUN999999EV41','photo',true),('HOTRUN999999EV42','photo',false),('HOTRUN999999EV43','video',true)
) AS m(object_id,code,published) JOIN public.ref_code_media_type t ON t.code=m.code;

DO $editor$
DECLARE
  types constant public.object_type[] := ARRAY['HOT']::public.object_type[];
  statuses constant public.object_status[] := ARRAY['published','draft']::public.object_status[];
  all_ids constant text[] := ARRAY['HOTRUN999999EV41','HOTRUN999999EV42','HOTRUN999999EV43'];
  media_filter constant jsonb := '{"completion_model":"v4","missing_essentials_any":["public_media"]}';
  ids text[];
  cards jsonb;
  markers jsonb;
BEGIN
  ASSERT api.current_user_can_edit_objects() IS TRUE;
  SELECT array_agg(object_id ORDER BY object_id) INTO ids
  FROM internal.get_filtered_object_ids_for_completion('{"missing_essentials_any":["tags"]}',types,statuses,'Qzesvfour');
  ASSERT ids IS NOT DISTINCT FROM all_ids, 'A saved legacy tags filter must keep working';
  SELECT array_agg(object_id ORDER BY object_id) INTO ids
  FROM internal.get_filtered_object_ids_for_completion('{"completion_model":"v4","missing_essentials_buckets":["complete"]}',types,statuses,'Qzesvfour');
  ASSERT ids IS NOT DISTINCT FROM ARRAY['HOTRUN999999EV41','HOTRUN999999EV43'],
    'No tags and one public photo or video can be complete in v4';
  SELECT array_agg(object_id ORDER BY object_id) INTO ids
  FROM internal.get_filtered_object_ids_for_completion('{"completion_model":"v4","missing_essentials_any":["photos"]}',types,statuses,'Qzesvfour');
  ASSERT ids IS NOT DISTINCT FROM ARRAY['HOTRUN999999EV43'],
    'The Photos filter still means zero attached photos, not a missing public medium';

  cards:=api.list_object_resources_filtered_page_v4(NULL,ARRAY['fr'],100,media_filter,types,statuses,
    'Qzesvfour','none',NULL,NULL,'card')::jsonb;
  SELECT array_agg(d->>'id' ORDER BY d->>'id') INTO ids FROM jsonb_array_elements(cards->'data') d;
  ASSERT ids IS NOT DISTINCT FROM ARRAY['HOTRUN999999EV42'] AND (cards->'meta'->>'total')::integer=1,
    'V4 card results and total use the same public media criterion';
  ASSERT cards->'data'->0->'missing_essentials' = '["public_media"]'::jsonb;
  ASSERT (SELECT missing FROM api.object_missing_essentials_v4(all_ids) WHERE object_id='HOTRUN999999EV42')
    = ARRAY['public_media'], 'Selected cards use the same v4 criteria';
  markers:=api.list_object_markers_v4(types,statuses,media_filter,'Qzesvfour')::jsonb;
  SELECT array_agg(d->>'id' ORDER BY d->>'id') INTO ids FROM jsonb_array_elements(markers) d;
  ASSERT ids IS NOT DISTINCT FROM ARRAY['HOTRUN999999EV42'], 'Markers use the same v4 results as cards';
END
$editor$;

INSERT INTO auth.users(id,email) VALUES ('fc010000-0000-4000-8000-000000000098', 'v4-explorer-editor@example.invalid');
INSERT INTO public.app_user_profile(id,role) VALUES ('fc010000-0000-4000-8000-000000000098', 'super_admin')
ON CONFLICT(id) DO UPDATE SET role=EXCLUDED.role;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fc010000-0000-4000-8000-000000000098"}',true);
SET LOCAL ROLE authenticated;
DO $authenticated_editor$
DECLARE
  types constant public.object_type[] := ARRAY['HOT']::public.object_type[];
  statuses constant public.object_status[] := ARRAY['published','draft']::public.object_status[];
  cards jsonb;
BEGIN
  ASSERT api.current_user_can_edit_objects() IS TRUE;
  cards:=api.list_object_resources_filtered_page_v4(NULL,ARRAY['fr'],100,
    '{"completion_model":"v4","missing_essentials_any":["public_media"]}',types,statuses,
    'Qzesvfour','none',NULL,NULL,'card')::jsonb;
  ASSERT (cards->'meta'->>'total')::integer=1 AND cards->'data'->0->>'id'='HOTRUN999999EV42',
    'A real authenticated editor can read a filtered page without access to the private view';
  cards:=api.list_object_resources_filtered_page_v4(NULL,ARRAY['fr'],100,'{}',types,statuses,
    'Qzesvfour','none',NULL,NULL,'card')::jsonb;
  ASSERT (cards->'meta'->>'total')::integer=3, 'Unfiltered authenticated pages keep all visible results';
END
$authenticated_editor$;
RESET ROLE;

SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fc010000-0000-4000-8000-000000000099"}',true);
SET LOCAL ROLE authenticated;
DO $reader$
DECLARE cards jsonb;
BEGIN
  ASSERT api.current_user_can_edit_objects() IS FALSE;
  ASSERT NOT EXISTS (SELECT 1 FROM api.object_missing_essentials_v4(ARRAY['HOTRUN999999EV41','HOTRUN999999EV42'])),
    'The v4 endpoint must keep editorial information restricted';
  ASSERT jsonb_array_length(api.list_object_markers_v4(
    ARRAY['HOT']::public.object_type[],ARRAY['published','draft']::public.object_status[],
    '{"completion_model":"v4","missing_essentials_any":["public_media"]}','Qzesvfour')::jsonb) = 3,
    'V4 editorial filters are inactive for readers';
  cards:=api.list_object_resources_filtered_page_v4(NULL,ARRAY['fr'],100,
    '{"completion_model":"v4","missing_essentials_any":["public_media"]}',ARRAY['HOT']::public.object_type[],
    ARRAY['published','draft']::public.object_status[],'Qzesvfour','none',NULL,NULL,'card')::jsonb;
  ASSERT (cards->'meta'->>'total')::integer=3 AND NOT (cards->'data'->0 ? 'missing_essentials'),
    'A read-only caller sees published cards without editorial data or membership filtering';
END
$reader$;
RESET ROLE;
ROLLBACK;
