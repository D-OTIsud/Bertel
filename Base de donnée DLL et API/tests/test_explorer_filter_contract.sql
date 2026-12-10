-- End-of-manifest behavioral contract: later CREATE OR REPLACE statements must
-- preserve both Remplissage and the independent hotel-positioning predicate.
-- Synthetic witnesses, real RPCs, no production data, transaction always rolled back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Published witnesses are readable by the card renderer and by a plain reader.
-- Every call also requests draft: this deliberately bypasses the published MV,
-- which cannot contain uncommitted witnesses. This fixture needs no MV refresh.
INSERT INTO public.object(id, object_type, name, status, is_test) VALUES
  ('HOTRUN999999FC01','HOT','Qzfiltercontract complete positioned','published',false),
  ('HOTRUN999999FC02','HOT','Qzfiltercontract one photo positioned','published',false),
  ('HOTRUN999999FC03','HOT','Qzfiltercontract empty many','published',false),
  ('HOTRUN999999FC04','HOT','Qzfiltercontract complete unpositioned','published',false),
  ('HOTRUN999999FC05','HOT','Qzfiltercontract positioned without nature','published',false);

INSERT INTO public.object_location(object_id, city, postcode, code_insee,
  is_main_location, latitude, longitude)
SELECT id, 'Entre-Deux', '97414', '97403', true, -21.25, 55.47
FROM public.object WHERE id IN ('HOTRUN999999FC01','HOTRUN999999FC02',
  'HOTRUN999999FC03','HOTRUN999999FC04','HOTRUN999999FC05');

-- Use the shipped vocabulary without modifying its governed catalog. Object
-- assignments remain entirely synthetic and cannot depend on production data.
INSERT INTO public.object_taxonomy(object_id, domain, ref_code_id)
SELECT o.id, 'taxonomy_hot', r.id
FROM public.object o CROSS JOIN public.ref_code r
WHERE o.id IN ('HOTRUN999999FC01','HOTRUN999999FC02','HOTRUN999999FC03','HOTRUN999999FC04')
  AND r.domain='taxonomy_hot' AND r.code='hotel' AND r.is_active AND r.is_assignable;
INSERT INTO public.object_hotel_positioning(object_id, positioning_id)
SELECT o.id, r.id
FROM public.object o CROSS JOIN public.ref_code r
WHERE o.id IN ('HOTRUN999999FC01','HOTRUN999999FC02','HOTRUN999999FC05')
  AND r.domain='taxonomy_hot' AND r.code='boutique_hotel' AND r.is_active AND r.is_assignable;

-- Complete every non-photo essential except on FC03. FC05 also lacks nature.
INSERT INTO public.contact_channel(object_id, kind_id, value, is_public)
SELECT o.id, c.id, '0262000000', true
FROM public.object o CROSS JOIN public.ref_code_contact_kind c
WHERE o.id IN ('HOTRUN999999FC01','HOTRUN999999FC02','HOTRUN999999FC04','HOTRUN999999FC05')
  AND c.code='phone';
INSERT INTO public.object_description(object_id, description, description_chapo)
SELECT id, 'Synthetic filter contract description.', 'Synthetic filter contract introduction.'
FROM public.object WHERE id IN ('HOTRUN999999FC01','HOTRUN999999FC02','HOTRUN999999FC04','HOTRUN999999FC05');
INSERT INTO public.object_capacity(object_id, metric_id, value_integer)
SELECT o.id, m.id, 4
FROM public.object o CROSS JOIN public.ref_capacity_metric m
WHERE o.id IN ('HOTRUN999999FC01','HOTRUN999999FC02','HOTRUN999999FC04','HOTRUN999999FC05')
  AND m.code='max_capacity';
INSERT INTO public.tag_link(target_table, target_pk, tag_id)
SELECT 'object', o.id, t.id FROM public.object o
CROSS JOIN (SELECT id FROM public.ref_tag ORDER BY id LIMIT 1) t
WHERE o.id IN ('HOTRUN999999FC01','HOTRUN999999FC02','HOTRUN999999FC04','HOTRUN999999FC05');
INSERT INTO public.media(object_id, media_type_id, url, title, position, is_main, is_published, visibility)
SELECT o.id, mt.id, 'https://example.invalid/filter-contract/' || o.id || '/' || g || '.jpg',
  'Synthetic filter contract photo', g, g=1, true, 'public'
FROM public.object o CROSS JOIN public.ref_code_media_type mt
CROSS JOIN LATERAL generate_series(1, CASE WHEN o.id IN ('HOTRUN999999FC01','HOTRUN999999FC04') THEN 4 ELSE 1 END) g
WHERE o.id IN ('HOTRUN999999FC01','HOTRUN999999FC02','HOTRUN999999FC04','HOTRUN999999FC05')
  AND mt.code='photo';

DO $test$
DECLARE
  observed text[];
  payload jsonb;
  item jsonb;
  filters jsonb;
  hotel_types constant public.object_type[] := ARRAY['HOT']::public.object_type[];
  statuses constant public.object_status[] := ARRAY['published','draft']::public.object_status[];
BEGIN
  ASSERT api.current_user_can_edit_objects() IS TRUE, 'editor harness must actually enable Remplissage';
  ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='HOTRUN999999FC01')='{}'::text[],
    'FC01 must be fully complete; missing catalog seeds must fail the fixture';
  ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='HOTRUN999999FC02')=ARRAY['photos'],
    'FC02 has a thumbnail but falls below the four-photo target';
  ASSERT (SELECT cardinality(missing_essentials) FROM internal.v_object_essentials WHERE object_id='HOTRUN999999FC03')>=3,
    'FC03 must exercise the many bucket';
  ASSERT (SELECT missing_essentials FROM internal.v_object_essentials WHERE object_id='HOTRUN999999FC05')=ARRAY['subcategory','photos'],
    'FC05 must lack only nature and photos';

  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids('{"missing_essentials_any":["photos"]}',hotel_types,statuses,'Qzfiltercontract');
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC02','HOTRUN999999FC03','HOTRUN999999FC05'],
    format('photo deficit must include one-photo records and exclude four-photo records, observed %s',observed);

  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids('{"missing_essentials_buckets":["complete"]}',hotel_types,statuses,'Qzfiltercontract');
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC01','HOTRUN999999FC04'],
    format('complete bucket must exclude incomplete records, observed %s',observed);

  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids('{"missing_essentials_buckets":["few"],"missing_essentials_any":["photos"]}',hotel_types,statuses,'Qzfiltercontract');
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC02','HOTRUN999999FC05'],
    format('photo deficit AND few must exclude the many record, observed %s',observed);

  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids('{"missing_essentials_buckets":["complete","many"]}',hotel_types,statuses,'Qzfiltercontract');
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC01','HOTRUN999999FC03','HOTRUN999999FC04'],
    format('noncontiguous bucket selection must remain an OR, observed %s',observed);

  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids('{"missing_essentials_buckets":["complete"],"missing_essentials_any":["photos"]}',hotel_types,statuses,'Qzfiltercontract');
  ASSERT observed IS NULL, 'complete AND photo deficit must have no matches';

  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids('{"missing_essentials_buckets":[],"missing_essentials_any":[]}',hotel_types,statuses,'Qzfiltercontract');
  ASSERT cardinality(observed)=5, 'empty arrays must mean no filter';

  filters := '{"accommodation_positionings_any":["boutique_hotel"]}';
  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids(filters,hotel_types,statuses,'Qzfiltercontract');
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC01','HOTRUN999999FC02','HOTRUN999999FC05'],
    format('positioning must exclude unpositioned hotels, observed %s',observed);

  filters := filters || '{"taxonomy_any":[{"domain":"taxonomy_hot","code":"hotel"}]}';
  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids(filters,hotel_types,statuses,'Qzfiltercontract');
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC01','HOTRUN999999FC02'],
    format('hotel nature AND positioning must exclude either missing axis, observed %s',observed);

  filters := filters || '{"missing_essentials_buckets":["few"],"missing_essentials_any":["photos"]}';
  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids(filters,hotel_types,statuses,'Qzfiltercontract');
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC02'],
    'all three restored filter keys must combine with taxonomy';

  payload := api.list_object_resources_filtered_page(NULL,ARRAY['fr'],50,filters,
    hotel_types,statuses,'Qzfiltercontract','none',NULL,NULL,'card')::jsonb;
  SELECT array_agg(d->>'id' ORDER BY d->>'id') INTO observed FROM jsonb_array_elements(payload->'data') d;
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC02'],
    format('card page must preserve the matching set, observed %s',observed);
  ASSERT (payload->'meta'->>'total')::integer=1, 'card total must count the filtered set';
  item := payload->'data'->0;
  ASSERT item->'missing_essentials'='["photos"]'::jsonb,
    'matching card must expose its real photo deficit';

  payload := api.list_object_markers(hotel_types,statuses,filters,'Qzfiltercontract')::jsonb;
  SELECT array_agg(d->>'id' ORDER BY d->>'id') INTO observed FROM jsonb_array_elements(payload) d;
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC02'],
    format('map must preserve the same matching set as cards, observed %s',observed);

  RAISE NOTICE 'Explorer final filter contract: editor predicates, photo target, cards and map OK';
END
$test$;

SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"fc010000-0000-4000-8000-000000000099"}',true);
SET LOCAL ROLE authenticated;
DO $reader$
DECLARE observed text[];
BEGIN
  ASSERT api.current_user_can_edit_objects() IS FALSE, 'reader harness must actually disable Remplissage';
  SELECT array_agg(object_id ORDER BY object_id) INTO observed
  FROM api.get_filtered_object_ids(
    '{"missing_essentials_buckets":["complete"],"missing_essentials_any":["photos"]}',
    ARRAY['HOT']::public.object_type[],ARRAY['published','draft']::public.object_status[],'Qzfiltercontract');
  ASSERT observed IS NOT DISTINCT FROM ARRAY['HOTRUN999999FC01','HOTRUN999999FC02','HOTRUN999999FC03','HOTRUN999999FC04','HOTRUN999999FC05'],
    format('a plain reader must ignore editor-only filter keys and retain readable records, observed %s',observed);
  ASSERT NOT EXISTS(SELECT 1 FROM api.object_missing_essentials(ARRAY['HOTRUN999999FC01','HOTRUN999999FC02'])),
    'a plain reader must not receive editorial missing essentials';
  RAISE NOTICE 'Explorer final filter contract: reader gate OK';
END
$reader$;
RESET ROLE;
ROLLBACK;
